import {
  EXTERNAL_REQUIRED_FIELDS,
  externalFieldLabel,
  type ImportCellEdits,
  type ImportFieldKey,
  type RawImportRow,
} from "@hris/shared";
import { CircleAlert, Columns3, TriangleAlert } from "lucide-react";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { ExternalImportBody, ExternalPreview } from "../external/api";
import { displayRaw } from "./sheet/preview-sheet";
import { type SheetCell, type SheetColumn, SheetGrid } from "./sheet/sheet-grid";
import { FIXED_CHOICES } from "./template/build-template";

// Pratinjau mode Vendor / Outsourcing: ringkasan, daftar baris ditahan & catatan, dan grid yang bisa diubah.

type Row = ExternalPreview["rows"][number];
type Severity = Row["issues"][number]["severity"];
const RESULT = {
  CREATE: { text: "Baru", tone: "success" },
  SKIP: { text: "Dilewati", tone: "muted" },
  HOLD: { text: "Ditahan", tone: "danger" },
} as const;
const LIST_MAX = 5;
const REQUIRED: readonly ImportFieldKey[] = EXTERNAL_REQUIRED_FIELDS;

const messages = (row: Row, field: ImportFieldKey | null, severity: Severity) =>
  row.issues
    .filter((i) => i.field === field && i.severity === severity)
    .map((i) => i.message)
    .join("\n") || undefined;
export function ExternalPreviewGrid({
  preview,
  rows,
  fields,
  edits,
  onEdit,
  onDownloadHeld,
}: {
  preview: ExternalPreview;
  rows: ExternalImportBody["rows"];
  fields: ImportFieldKey[];
  edits: ImportCellEdits;
  onEdit: (changes: { sourceRow: number; field: ImportFieldKey; value: string }[]) => void;
  onDownloadHeld: () => void;
}) {
  const [allColumns, setAllColumns] = useState(false);
  const [heldOnly, setHeldOnly] = useState(false);
  const [active, setActive] = useState<{ row: number; column: string } | null>(null);
  const [jump, setJump] = useState<{ sourceRow: number; column: string; nonce: number } | null>(
    null,
  );

  const rawBySource = useMemo(
    () => new Map(rows.map((r) => [r.sourceRow, r.raw as RawImportRow])),
    [rows],
  );
  const shownRows = useMemo(
    () => (heldOnly ? preview.rows.filter((r) => r.action === "HOLD") : preview.rows),
    [heldOnly, preview.rows],
  );
  // Bawaan: isian wajib + yang punya masalah; sisanya lewat tombol.
  const shownFields = useMemo(() => {
    const withIssue = new Set(preview.rows.flatMap((r) => r.issues.map((i) => i.field)));
    return [
      ...REQUIRED,
      ...fields.filter((f) => !REQUIRED.includes(f) && (allColumns || withIssue.has(f as never))),
    ];
  }, [preview.rows, fields, allColumns]);
  const hiddenCount = fields.filter((f) => !shownFields.includes(f)).length;

  const columns = useMemo(() => {
    const fieldColumns = shownFields.map((field): SheetColumn => {
      const choices = FIXED_CHOICES[field];
      return {
        key: field,
        label: externalFieldLabel(field),
        width: field === "fullName" || field === "companyCode" ? 200 : 160,
        kind: choices ? "select" : "text",
        ...(choices
          ? { allowFree: true, options: () => choices.map((c) => ({ value: c, label: c })) }
          : {}),
      };
    });
    return [
      ...fieldColumns.slice(0, 1),
      { key: "result", label: "Hasil", width: 104, kind: "readonly" },
      ...fieldColumns.slice(1),
    ] satisfies SheetColumn[];
  }, [shownFields]);

  // Dihitung ulang hanya bila datanya berubah, bukan setiap sel aktif berpindah.
  const sheetRows = useMemo(
    () =>
      shownRows.map((row) => {
        const raw = rawBySource.get(row.sourceRow) ?? {};
        const changed = edits[row.sourceRow] ?? {};
        const cells: Record<string, SheetCell> = {
          result: { ...RESULT[row.action], error: messages(row, null, "ERROR") } as SheetCell,
        };
        for (const field of shownFields) {
          const edited = field in changed;
          const text = edited ? (changed[field] ?? "") : displayRaw(raw[field]);
          cells[field] = {
            text,
            // NIK bertipe angka sudah dibulatkan Excel → kotak isian dikosongkan supaya diketik ulang.
            value: !edited && field === "ktpNumber" && typeof raw[field] === "number" ? "" : text,
            edited,
            ...definedOnly({
              error: messages(row, field, "ERROR"),
              hint: messages(row, field, "WARNING"),
            }),
          };
        }
        return { key: String(row.sourceRow), label: String(row.sourceRow), cells };
      }),
    [shownRows, shownFields, rawBySource, edits],
  );

  const nameOf = (row: Row) =>
    edits[row.sourceRow]?.fullName ??
    (displayRaw(rawBySource.get(row.sourceRow)?.fullName) || "(tanpa nama)");
  const jumpIndex = jump ? shownRows.findIndex((r) => r.sourceRow === jump.sourceRow) : -1;
  const activeCell = active ? sheetRows[active.row]?.cells[active.column] : undefined;
  const { counts } = preview;

  const list = (severity: Severity, listed: Row[]) => (
    <ul className="mt-2 space-y-1 text-sm">
      {listed.slice(0, LIST_MAX).map((row) => {
        const issues = row.issues.filter((i) => i.severity === severity);
        return (
          <li key={row.sourceRow}>
            <button
              type="button"
              className="hover:bg-foreground/5 rounded text-left"
              onClick={() => {
                if (severity === "WARNING") setHeldOnly(false);
                setJump((j) => ({
                  sourceRow: row.sourceRow,
                  column: issues[0]?.field ?? "result",
                  nonce: (j?.nonce ?? 0) + 1,
                }));
              }}
            >
              <span className="text-muted-foreground">Baris {row.sourceRow} · </span>
              <span className="font-medium">{nameOf(row)}</span>:{" "}
              {issues
                .map((i) => (i.field ? `${externalFieldLabel(i.field)}: ${i.message}` : i.message))
                .join("; ")}
            </button>
          </li>
        );
      })}
      {listed.length > LIST_MAX ? (
        <li className="text-muted-foreground">
          +{listed.length - LIST_MAX} baris lain, lihat di tabel.
        </li>
      ) : null}
    </ul>
  );
  const held = preview.rows.filter((r) => r.action === "HOLD");
  const noted = preview.rows.filter(
    (r) => r.action !== "HOLD" && r.issues.some((i) => i.severity === "WARNING"),
  );

  return (
    <div className="space-y-4">
      <p className="flex flex-wrap gap-x-4 gap-y-1 text-base font-semibold" aria-live="polite">
        <span>{counts.create} siap disimpan</span>
        {counts.hold > 0 ? <span className="text-destructive">{counts.hold} ditahan</span> : null}
        {counts.skip > 0 ? (
          <span className="text-muted-foreground">{counts.skip} dilewati</span>
        ) : null}
      </p>

      {held.length > 0 ? (
        <section
          aria-label="Baris ditahan"
          className="border-destructive/30 bg-destructive/5 rounded-2xl border px-4 py-3"
        >
          <h3 className="text-destructive flex items-center gap-2 text-sm font-semibold">
            <CircleAlert className="size-4" aria-hidden /> Ditahan, tidak ikut disimpan (
            {held.length})
          </h3>
          {list("ERROR", held)}
          <p className="text-muted-foreground mt-2 text-xs">
            Klik untuk menuju selnya, lalu ketik isi yang benar ·{" "}
            <button
              type="button"
              onClick={onDownloadHeld}
              className="text-foreground font-medium underline underline-offset-4"
            >
              Unduh {held.length} baris
            </button>
          </p>
        </section>
      ) : null}
      {noted.length > 0 ? (
        <section aria-label="Catatan" className="bg-warning-soft/40 rounded-2xl border px-4 py-3">
          <h3 className="flex items-center gap-2 text-sm font-semibold">
            <TriangleAlert className="size-4" aria-hidden /> Catatan untuk diperiksa ({noted.length}
            )
          </h3>
          {list("WARNING", noted)}
        </section>
      ) : null}

      <div className="flex flex-wrap justify-end gap-2">
        {held.length > 0 || heldOnly ? (
          <Button
            size="sm"
            variant={heldOnly ? "secondary" : "outline"}
            aria-pressed={heldOnly}
            onClick={() => setHeldOnly((v) => !v)}
          >
            Hanya yang ditahan
          </Button>
        ) : null}
        {hiddenCount > 0 || allColumns ? (
          <Button
            size="sm"
            variant={allColumns ? "secondary" : "outline"}
            aria-pressed={allColumns}
            onClick={() => setAllColumns((v) => !v)}
          >
            <Columns3 aria-hidden />{" "}
            {allColumns ? "Kolom penting saja" : `Tampilkan ${hiddenCount} kolom lain`}
          </Button>
        ) : null}
      </div>
      <SheetGrid
        label="Pratinjau baris import"
        columns={columns}
        rows={sheetRows}
        onChange={(changes) =>
          onEdit(
            changes.flatMap((change) => {
              const row = shownRows[change.row];
              return row && change.column !== "result"
                ? [
                    {
                      sourceRow: row.sourceRow,
                      field: change.column as ImportFieldKey,
                      value: change.value,
                    },
                  ]
                : [];
            }),
          )
        }
        onActiveChange={(row, col) => setActive({ row, column: col })}
        jumpTo={
          jump && jumpIndex >= 0 ? { row: jumpIndex, column: jump.column, nonce: jump.nonce } : null
        }
      />
      <p
        className={cn("text-sm", activeCell?.error ? "text-destructive" : "text-muted-foreground")}
        aria-live="polite"
      >
        {activeCell?.error ?? activeCell?.hint ?? ""}
      </p>
    </div>
  );
}

const definedOnly = (cell: { error?: string | undefined; hint?: string | undefined }) =>
  Object.fromEntries(Object.entries(cell).filter(([, value]) => value)) as Pick<
    SheetCell,
    "error" | "hint"
  >;
