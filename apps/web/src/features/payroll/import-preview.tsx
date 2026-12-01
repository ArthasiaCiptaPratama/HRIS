import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { formatMoney } from "./format";
import type { ImportResult } from "./schemas";

const th = "px-3 py-2 font-medium";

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
  const { summary, issues, changes } = result;
  const validReason = !published || (reason.trim().length >= 5 && reason.trim().length <= 300);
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
                    <td className="px-3 py-2">{issue.sheet}</td>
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
            required
            minLength={5}
            maxLength={300}
            rows={2}
            value={reason}
            onChange={(e) => onReasonChange(e.target.value)}
            disabled={pending}
          />
          <p className="text-muted-foreground text-xs">
            Slip yang berubah menjadi revisi baru; alasan ini dan notifikasi dikirim ke karyawannya.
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
