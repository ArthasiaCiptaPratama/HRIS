import type { PayslipImportIssueCode } from "@hris/shared";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { formatMoney, formatMonth } from "./format";
import { type FileRowPerson, rowKey } from "./import";
import type { ImportIssue, ImportResult } from "./schemas";

const th = "px-3 py-2 font-medium";

/** PAY-D38: judul kelompok per jenis; `OTHER` memakai pesannya sendiri (tanpa rincian dalam kurung). */
const CODE_TITLES: Partial<Record<PayslipImportIssueCode, string>> = {
  NIP_UNKNOWN: "NIP tidak ditemukan di HRIS",
  NOT_IN_PERIOD: "Tidak termasuk daftar periode",
  NOT_APPROVED: "Data karyawan belum disetujui",
  OTHER_COMPANY: "Terdaftar di PT lain",
  ENDED_BEFORE: "Sudah keluar sebelum periode",
  JOINED_AFTER: "Mulai bekerja setelah periode",
  ROUNDING: "Selisih pembulatan ke sen",
  ACCOUNT_LEADING_ZERO: "Angka 0 di depan nomor rekening hilang di HRIS",
  ACCOUNT_DIFFERENT: "Rekening berbeda dengan HRIS",
  ACCOUNT_MISSING: "Rekening belum ada di HRIS",
};
/** Peringatan rekening: diperbaiki di profil karyawan (data karyawan tidak ditulis dari file). */
const PROFILE_CODES = new Set<PayslipImportIssueCode>([
  "ACCOUNT_LEADING_ZERO",
  "ACCOUNT_DIFFERENT",
  "ACCOUNT_MISSING",
]);
const stripDetails = (message: string) => message.replace(/\s*\([^)]*\)/g, "").trim();

export interface PreviewPerson {
  key: string;
  /** Nama HRIS (dalam cakupan aktor) atau nama di file. */
  name: string | null;
  nameFromFile: boolean;
  employeeNumber: string | null;
  employeeId: string | null;
  /** "baris 12" / "Slip baris 12" (tabel massal punya dua sheet). */
  places: string[];
  /** Keterangan per baris; kosong bila sama untuk seluruh kelompok (ditulis sekali di `description`). */
  lines: string[];
}
export interface PreviewGroup {
  key: string;
  code: PayslipImportIssueCode;
  title: string;
  description: string | null;
  people: PreviewPerson[];
}

/**
 * PAY-D34 + PAY-D38: kelompok per jenis, satu baris per ORANG (bukan per baris Excel). Pesan yang sama untuk semua
 * orang di kelompok ditulis sekali sebagai keterangan kelompok.
 */
export function groupEntries(
  entries: ImportIssue[],
  people: Map<string, FileRowPerson> = new Map(),
): PreviewGroup[] {
  const groups = new Map<
    string,
    { code: PayslipImportIssueCode; title: string; items: ImportIssue[] }
  >();
  for (const entry of entries) {
    const title = CODE_TITLES[entry.code] ?? stripDetails(entry.message);
    const key = entry.code === "OTHER" ? `OTHER:${title}` : entry.code;
    const group = groups.get(key) ?? { code: entry.code, title, items: [] };
    group.items.push(entry);
    groups.set(key, group);
  }
  return [...groups].map(([key, group]) => {
    const messages = new Set(group.items.map((i) => i.message));
    // Kelompok OTHER berjudul pesannya sendiri: baris cukup menyebut kolomnya.
    const description =
      group.code !== "OTHER" && messages.size === 1 ? (group.items[0]?.message ?? null) : null;
    const byPerson = new Map<string, PreviewPerson>();
    for (const item of group.items) {
      const file = people.get(rowKey(item));
      const personKey = file?.employeeNumber ?? rowKey(item);
      const person = byPerson.get(personKey) ?? {
        key: personKey,
        name: item.fullName ?? file?.name ?? null,
        nameFromFile: !item.fullName && !!file?.name,
        employeeNumber: file?.employeeNumber ?? null,
        employeeId: item.employeeId,
        places: [],
        lines: [],
      };
      const place =
        item.sheet === "Laporan" ? `baris ${item.row}` : `${item.sheet} baris ${item.row}`;
      if (!person.places.includes(place)) person.places.push(place);
      const line = group.code === "OTHER" ? item.column : description ? null : item.message;
      if (line && !person.lines.includes(line)) person.lines.push(line);
      byPerson.set(personKey, person);
    }
    return {
      key,
      code: group.code,
      title: group.title,
      description,
      people: [...byPerson.values()],
    };
  });
}

function PersonRow({
  person,
  code,
  onOpenEmployee,
}: {
  person: PreviewPerson;
  code: PayslipImportIssueCode;
  onOpenEmployee?: (employeeId: string) => void;
}) {
  const profile = person.employeeId && PROFILE_CODES.has(code) && onOpenEmployee;
  return (
    <li className="grid gap-x-4 gap-y-1 px-3 py-2 sm:grid-cols-[minmax(0,16rem)_minmax(0,1fr)_auto] sm:items-baseline">
      <div className="min-w-0">
        <p className="break-words">
          <span className="font-medium">{person.name ?? "Tanpa nama"}</span>
          {person.nameFromFile ? (
            <span className="text-muted-foreground ml-1.5 text-xs">(nama di file)</span>
          ) : null}
        </p>
        <p className="text-muted-foreground text-xs tabular-nums">
          {person.employeeNumber ? (
            <span className="font-mono">{person.employeeNumber}</span>
          ) : null}
          {person.employeeNumber ? " · " : null}
          {person.places.join(", ")}
        </p>
      </div>
      <div className="min-w-0 space-y-0.5 break-words">
        {code === "OTHER" && person.lines.length ? (
          <p className="text-muted-foreground">Kolom {person.lines.join(", ")}</p>
        ) : (
          person.lines.map((line) => <p key={line}>{line}</p>)
        )}
      </div>
      {profile ? (
        <Button
          variant="link"
          size="sm"
          className="h-auto justify-self-start p-0 sm:justify-self-end"
          onClick={() => onOpenEmployee(person.employeeId as string)}
        >
          Buka profil
        </Button>
      ) : null}
    </li>
  );
}

function GroupList({
  label,
  groups,
  tone,
  open,
  onOpenEmployee,
}: {
  label: string;
  groups: PreviewGroup[];
  tone: "issue" | "warning";
  open: boolean;
  onOpenEmployee?: (employeeId: string) => void;
}) {
  const warning = tone === "warning";
  return (
    <ul className="space-y-2" aria-label={label}>
      {groups.map((group) => (
        <li
          key={group.key}
          className={cn(
            "rounded-lg border text-sm",
            warning && "border-amber-300 bg-amber-50 dark:bg-amber-950/30",
          )}
        >
          <details open={open}>
            <summary className="flex cursor-pointer flex-wrap items-baseline gap-x-2 px-3 py-2">
              <span className={cn("font-medium", !warning && "text-destructive")}>
                {group.title}
              </span>
              <span className="text-muted-foreground tabular-nums">
                {group.people.length} karyawan
              </span>
              <span className="text-muted-foreground ml-auto text-xs underline">Lihat daftar</span>
            </summary>
            <div className={cn("border-t", warning ? "border-amber-300 text-foreground" : "")}>
              {group.description ? (
                <p className="text-muted-foreground px-3 pt-2">{group.description}</p>
              ) : null}
              <ul
                aria-label={`Daftar: ${group.title}`}
                className={cn("max-h-72 divide-y overflow-auto", warning && "divide-amber-200")}
              >
                {group.people.map((person) => (
                  <PersonRow
                    key={person.key}
                    person={person}
                    code={group.code}
                    onOpenEmployee={onOpenEmployee}
                  />
                ))}
              </ul>
            </div>
          </details>
        </li>
      ))}
    </ul>
  );
}

export function ImportPreview({
  result,
  people,
  fileMonth = null,
  periodMonth,
  onOpenEmployee,
  published,
  reason,
  onReasonChange,
  pending,
  onSave,
  onCancel,
}: {
  result: ImportResult;
  /** PAY-D38: siapa di tiap baris file (dari parser, tidak dikirim ke API). */
  people?: Map<string, FileRowPerson>;
  /** "YYYY-MM" dari judul/nama file; null = tidak terdeteksi. */
  fileMonth?: string | null;
  /** "YYYY-MM" periode yang dibuka. */
  periodMonth?: string;
  onOpenEmployee?: (employeeId: string) => void;
  published: boolean;
  reason: string;
  onReasonChange: (value: string) => void;
  pending: boolean;
  onSave: () => void;
  onCancel: () => void;
}) {
  const { summary, issues, warnings, changes } = result;
  const reasonRequired = published && result.revisionReasonRequired;
  const validReason = !reasonRequired || (reason.trim().length >= 5 && reason.trim().length <= 300);
  const nothing = !issues.length && !changes.length;
  // Kolom "THP sebelumnya" hanya bermakna bila ada slip yang berubah.
  const hasBefore = changes.some((c) => c.takeHomePayBefore !== null);
  const issueGroups = groupEntries(issues, people);
  const warningGroups = groupEntries(warnings, people);
  const issuePeople = new Set(
    issueGroups.flatMap((g) => g.people.filter((p) => p.employeeNumber).map((p) => p.key)),
  ).size;
  // PAY-D38: bulan file ≠ periode → satu peringatan di atas (tidak menghalangi simpan).
  const monthMismatch =
    fileMonth && periodMonth && fileMonth !== periodMonth
      ? `File tampaknya untuk ${formatMonth(fileMonth)}, sedangkan periode ini ${formatMonth(periodMonth)}. Pastikan periodenya benar sebelum menyimpan.`
      : null;
  // S2: alasan tombol nonaktif ditulis di samping tombol.
  const blocked = issues.length
    ? "Perbaiki di Excel, lalu unggah ulang."
    : nothing
      ? "Tidak ada perubahan untuk disimpan."
      : !validReason
        ? "Isi alasan revisi (5–300 karakter)."
        : null;
  return (
    <section aria-label="Pratinjau" className="bg-card space-y-4 rounded-xl border p-4 sm:p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 className="font-semibold">Pratinjau unggahan</h2>
        {/* Saat ada masalah tidak ada yang diproses, jadi hitungan disembunyikan. */}
        {issues.length ? null : (
          <p className="text-muted-foreground text-sm tabular-nums">
            Baru {summary.new} · Berubah {summary.changed} · Sama {summary.unchanged}
            {summary.skipped ? ` · Dilewati ${summary.skipped} (semua angka kosong)` : ""}
          </p>
        )}
      </div>
      {monthMismatch ? (
        <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-950/30 dark:text-amber-300">
          {monthMismatch}
        </p>
      ) : null}
      {issues.length ? (
        <div className="space-y-2">
          <p role="alert" className="text-destructive text-sm font-medium">
            {issues.length} masalah{issuePeople ? ` pada ${issuePeople} karyawan` : ""} — belum ada
            yang disimpan.
          </p>
          <GroupList label="Masalah impor" groups={issueGroups} tone="issue" open />
        </div>
      ) : null}
      {warnings.length ? (
        <div className="space-y-2 text-amber-800 dark:text-amber-300">
          <p className="text-sm font-medium">Peringatan — tidak menghalangi simpan</p>
          <GroupList
            label="Peringatan impor"
            groups={warningGroups}
            tone="warning"
            open={false}
            onOpenEmployee={onOpenEmployee}
          />
        </div>
      ) : null}
      {!issues.length && changes.length ? (
        <div className="max-h-72 overflow-auto rounded-lg border">
          <table className="w-full text-sm" aria-label="Perubahan slip">
            <thead className="bg-muted/60 text-muted-foreground sticky top-0 text-xs">
              <tr>
                <th className={`${th} text-left`}>Karyawan</th>
                {hasBefore ? <th className={`${th} text-right`}>THP sebelumnya</th> : null}
                <th className={`${th} text-right`}>THP baru</th>
                <th className={`${th} text-left`}>Status</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {changes.map((c) => (
                <tr key={`${c.employeeNumber}-${c.fullName}`}>
                  <td className="px-3 py-2">
                    <span className="font-medium">{c.fullName}</span>
                    <span className="text-muted-foreground ml-2 font-mono text-xs">
                      {c.employeeNumber ?? "—"}
                    </span>
                  </td>
                  {hasBefore ? (
                    <td className="text-muted-foreground px-3 py-2 text-right tabular-nums">
                      {c.takeHomePayBefore ? formatMoney(c.takeHomePayBefore) : "—"}
                    </td>
                  ) : null}
                  <td className="px-3 py-2 text-right tabular-nums">
                    {formatMoney(c.takeHomePayAfter)}
                  </td>
                  <td className="px-3 py-2">{c.kind === "NEW" ? "Baru" : "Berubah"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {published && changes.length && !issues.length ? (
        <div className="space-y-1.5">
          <Label htmlFor="import-reason">Alasan revisi</Label>
          <Textarea
            id="import-reason"
            required={reasonRequired}
            minLength={5}
            maxLength={300}
            rows={2}
            value={reason}
            onChange={(e) => onReasonChange(e.target.value)}
            disabled={pending}
          />
          <p className="text-muted-foreground text-xs">
            {reasonRequired
              ? "Slip yang berubah menjadi revisi baru; alasan ini dan notifikasi dikirim ke karyawannya."
              : "Keterangan Perubahan di file dipakai sebagai alasan revisi per karyawan."}
          </p>
        </div>
      ) : null}
      <div className="flex flex-wrap items-center justify-end gap-2">
        {blocked ? <p className="text-muted-foreground mr-auto text-sm">{blocked}</p> : null}
        <Button variant="outline" disabled={pending} onClick={onCancel}>
          Batal
        </Button>
        <Button disabled={pending || !!blocked} onClick={onSave}>
          {published ? "Simpan revisi" : "Simpan"}
        </Button>
      </div>
    </section>
  );
}
