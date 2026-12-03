import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { formatMoney } from "./format";
import type { ImportResult } from "./schemas";

const th = "px-3 py-2 font-medium";
type Warning = ImportResult["warnings"][number];
const sheetLabel = (sheet: Warning["sheet"]) => (sheet === "Laporan" ? "Laporan payroll" : sheet);

/** Peringatan sejenis digabung (PAY-D34): jenis = pesan tanpa rincian dalam kurung (mis. nomor rekening bermasking). */
export function groupWarnings(warnings: Warning[]) {
  const groups = new Map<string, Warning[]>();
  for (const w of warnings) {
    const title = w.message.replace(/\s*\([^)]*\)/g, "").trim();
    groups.set(title, [...(groups.get(title) ?? []), w]);
  }
  return [...groups].map(([title, items]) => ({
    title,
    items,
    rows: new Set(items.map((w) => `${w.sheet}-${w.row}`)).size,
  }));
}

export function ImportPreview({
  result,
  published,
  reason,
  onReasonChange,
  pending,
  onSave,
  onCancel,
}: {
  result: ImportResult;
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
      {warnings.length ? (
        <div className="space-y-2 text-amber-800 dark:text-amber-300">
          <p className="text-sm font-medium">Peringatan — tidak menghalangi simpan</p>
          <ul className="space-y-2" aria-label="Peringatan impor">
            {groupWarnings(warnings).map((group) => (
              <li
                key={group.title}
                className="rounded-lg border border-amber-300 bg-amber-50 text-sm dark:bg-amber-950/30"
              >
                <details>
                  <summary className="flex cursor-pointer flex-wrap items-baseline gap-x-2 px-3 py-2">
                    <span className="font-medium">{group.title}</span>
                    <span className="tabular-nums">{group.rows} baris</span>
                    <span className="ml-auto text-xs underline">Lihat daftar</span>
                  </summary>
                  <div className="max-h-72 overflow-auto border-t border-amber-300">
                    <table className="w-full text-sm" aria-label={`Daftar: ${group.title}`}>
                      <thead className="text-xs">
                        <tr>
                          <th className={`${th} text-left`}>Sheet</th>
                          <th className={`${th} text-right`}>Baris Excel</th>
                          <th className={`${th} text-left`}>Kolom</th>
                          <th className={`${th} text-left`}>Peringatan</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-amber-200">
                        {group.items.map((warning) => (
                          <tr
                            key={`${warning.sheet}-${warning.row}-${warning.column}-${warning.message}`}
                          >
                            <td className="px-3 py-2">{sheetLabel(warning.sheet)}</td>
                            <td className="px-3 py-2 text-right tabular-nums">{warning.row}</td>
                            <td className="px-3 py-2">{warning.column}</td>
                            <td className="px-3 py-2">{warning.message}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </details>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {issues.length ? (
        <div className="space-y-2">
          <p role="alert" className="text-destructive text-sm font-medium">
            {issues.length} masalah — belum ada yang disimpan.
          </p>
          <div className="max-h-72 overflow-auto rounded-lg border">
            <table className="w-full text-sm" aria-label="Masalah impor">
              <thead className="bg-muted/60 text-muted-foreground sticky top-0 text-xs">
                <tr>
                  <th className={`${th} text-left`}>Sheet</th>
                  <th className={`${th} text-right`}>Baris Excel</th>
                  <th className={`${th} text-left`}>Kolom</th>
                  <th className={`${th} text-left`}>Masalah</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {issues.map((issue) => (
                  <tr key={`${issue.sheet}-${issue.row}-${issue.column}-${issue.message}`}>
                    <td className="px-3 py-2">{sheetLabel(issue.sheet)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{issue.row}</td>
                    <td className="px-3 py-2">{issue.column}</td>
                    <td className="px-3 py-2">{issue.message}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : changes.length ? (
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
