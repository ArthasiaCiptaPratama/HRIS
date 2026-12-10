import { ClipboardList, Pencil, Plus, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { SearchField } from "@/components/search-field";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { AppraisalFormDialog } from "../components/appraisal-form-dialog";
import { PredikatBadge } from "../components/result-panel";
import { computeResult, formatPercent, periodLabel } from "../scoring";
import { type Appraisal, loadAppraisals, saveAppraisals } from "../storage";
import { TEMPLATES } from "../templates";

// PK-D1: prototipe Penilaian Kinerja (hanya dev, data di localStorage). Akses SA & HR_ADMIN.
export function AppraisalPage() {
  const [records, setRecords] = useState<Appraisal[]>(() => loadAppraisals());
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState<Appraisal | "new" | null>(null);
  const [deleting, setDeleting] = useState<Appraisal | null>(null);

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return [...records]
      .filter((r) => !q || r.employee.name.toLowerCase().includes(q))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }, [records, search]);

  function commit(next: Appraisal[], message: string) {
    if (!saveAppraisals(next)) {
      toast.error("Gagal menyimpan ke penyimpanan peramban. Data tidak berubah.");
      return false;
    }
    setRecords(next);
    toast.success(message);
    return true;
  }

  function save(record: Appraisal) {
    const exists = records.some((r) => r.id === record.id);
    const next = exists
      ? records.map((r) => (r.id === record.id ? record : r))
      : [...records, record];
    if (commit(next, exists ? "Penilaian diperbarui." : "Penilaian disimpan.")) setEditing(null);
  }

  function remove(record: Appraisal) {
    if (
      commit(
        records.filter((r) => r.id !== record.id),
        "Penilaian dihapus.",
      )
    )
      setDeleting(null);
  }

  return (
    <>
      <PageHeader
        title="Penilaian Kinerja"
        description="Prototipe untuk demo: penilaian disimpan di peramban ini saja (localStorage), belum masuk database dan hanya tampil di mode pengembangan."
        actions={
          <Button onClick={() => setEditing("new")}>
            <Plus aria-hidden /> Tambah penilaian
          </Button>
        }
      />
      <div className="mb-4 flex">
        <SearchField
          value={search}
          onChange={setSearch}
          placeholder="Cari nama karyawan…"
          aria-label="Cari penilaian berdasarkan nama karyawan"
        />
      </div>
      {rows.length === 0 ? (
        <EmptyState
          icon={ClipboardList}
          title={records.length === 0 ? "Belum ada penilaian" : "Tidak ada yang cocok"}
          description={
            records.length === 0
              ? "Klik Tambah penilaian untuk membuat penilaian pertama."
              : undefined
          }
        />
      ) : (
        <div className="bg-card overflow-x-auto rounded-2xl border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Karyawan</TableHead>
                <TableHead>Periode</TableHead>
                <TableHead>Templat</TableHead>
                <TableHead className="text-right">Total</TableHead>
                <TableHead className="text-right">Persentase</TableHead>
                <TableHead>Predikat</TableHead>
                <TableHead className="w-24">
                  <span className="sr-only">Aksi</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => {
                const result = computeResult(r.templateCode, r.scores);
                return (
                  <TableRow key={r.id}>
                    <TableCell>
                      <div className="font-medium">{r.employee.name}</div>
                      <div className="text-muted-foreground text-xs">
                        {r.employee.position ?? "-"}
                      </div>
                    </TableCell>
                    <TableCell>{periodLabel(r.period)}</TableCell>
                    <TableCell>{TEMPLATES[r.templateCode].label}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {result.total} / {result.max}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {formatPercent(result.percent)}
                    </TableCell>
                    <TableCell>
                      <PredikatBadge value={result.predikat} />
                    </TableCell>
                    <TableCell>
                      <div className="flex justify-end gap-1">
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={`Ubah penilaian ${r.employee.name}`}
                          onClick={() => setEditing(r)}
                        >
                          <Pencil aria-hidden />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={`Hapus penilaian ${r.employee.name}`}
                          onClick={() => setDeleting(r)}
                        >
                          <Trash2 aria-hidden />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}

      {editing ? (
        <AppraisalFormDialog
          existing={editing === "new" ? null : editing}
          records={records}
          onClose={() => setEditing(null)}
          onSave={save}
        />
      ) : null}

      <Dialog open={deleting !== null} onOpenChange={(next) => (next ? null : setDeleting(null))}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Hapus penilaian?</DialogTitle>
            <DialogDescription>
              {deleting
                ? `Penilaian ${deleting.employee.name} periode ${periodLabel(deleting.period)} akan dihapus dan tidak bisa dikembalikan.`
                : null}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setDeleting(null)}>
              Batal
            </Button>
            <Button variant="destructive" onClick={() => deleting && remove(deleting)}>
              Hapus
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
