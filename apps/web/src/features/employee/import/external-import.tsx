import {
  applyCellEdits,
  buildRawRows,
  type ColumnSuggestion,
  type DetectedSheet,
  detectSheet,
  EXTERNAL_REQUIRED_FIELDS,
  EXTERNAL_WORKER_TYPE_LABELS,
  EXTERNAL_WORKER_TYPES,
  type ExternalWorkerType,
  externalFieldLabel,
  IMPORT_MAX_ROWS,
  type ImportCellEdits,
  type ImportFieldKey,
  isBlankExternalRow,
  pickSheet,
  type RawImportRow,
  suggestExternalMapping,
} from "@hris/shared";
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Download,
  RotateCcw,
  Save,
  Users,
} from "lucide-react";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router";
import { toast } from "sonner";
import { FormSelect } from "@/components/form-select";
import { PageHeader } from "@/components/page-header";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { ApiError } from "@/lib/api-client";
import { errorMessage } from "@/lib/errors";
import { buildXlsx, downloadBytes } from "@/lib/xlsx-write";
import { ACTIVE_BASE, type ActiveView } from "../active-views";
import { useCompanyScope } from "../api";
import { ChoiceCard } from "../components/choice-card";
import {
  type ExternalImportBody,
  type ExternalImportResult,
  type ExternalPreview,
  useCommitExternalImport,
  usePreviewExternalImport,
  type VendorChoice,
} from "../external/api";
import { FileQueuePanel } from "../external/worker-files";
import { ExternalPreviewGrid } from "./external-preview-grid";
import { Stepper, UploadBox } from "./import-parts";
import { externalMissingFields, MappingStep, mappingReviewColumns } from "./mapping-step";
import { type ParsedWorkbook, parseImportFile, serializeCell } from "./parse-file";
import { displayRaw } from "./sheet/preview-sheet";

// EXT-D1: alur import mode "Vendor / Outsourcing" di halaman /personal/import yang sama. Hanya menambah orang
// baru; baris yang belum pasti ditahan server dan bisa diperbaiki di Pratinjau.

type Step = "upload" | "mapping" | "complete" | "preview" | "done";
const STEPS: { key: Step; label: string }[] = [
  { key: "upload", label: "Unggah" },
  { key: "mapping", label: "Pemetaan kolom" },
  { key: "complete", label: "Lengkapi data" },
  { key: "preview", label: "Pratinjau" },
  { key: "done", label: "Selesai" },
];

const NO_COLUMNS: ReadonlySet<number> = new Set();
const NO_EDITS: ImportCellEdits = {};

type Mapping = (ImportFieldKey | null)[];
type Rows = ExternalImportBody["rows"];
type Sheet = {
  book: ParsedWorkbook;
  index: number;
  detected: DetectedSheet;
  suggestions: ColumnSuggestion[];
};

const toRows = (detected: DetectedSheet, mapping: Mapping): Rows =>
  buildRawRows(detected.rows, mapping).flatMap(({ sourceRow, raw }) => {
    const cells = Object.fromEntries(
      Object.entries(raw).map(([key, cell]) => [key, serializeCell(cell ?? null)]),
    ) as RawImportRow;
    return isBlankExternalRow(cells) ? [] : [{ sourceRow, raw: cells as Rows[number]["raw"] }];
  });

const needsVendorChoice = (p: ExternalPreview) =>
  p.vendors.some((v) => v.status === "CHOICE_REQUIRED");

export function ExternalImport({
  from,
  kindSwitch,
}: {
  /** Daftar asal (`?dari=`) → jenis terpilih otomatis dan tujuan tombol kembali. */
  from: ActiveView | undefined;
  kindSwitch: (atUpload: boolean) => ReactNode;
}) {
  const scope = useCompanyScope();
  const previewMutation = usePreviewExternalImport();
  const commitMutation = useCommitExternalImport();
  const previewSeq = useRef(0);

  const category = from?.filter.category;
  const [type, setType] = useState<ExternalWorkerType | "">(
    category === "VENDOR" || category === "OUTSOURCING" ? category : "",
  );
  const [chosenCompany, setCompany] = useState("");
  const companyId =
    chosenCompany ||
    scope.selectedId ||
    (scope.companies.length === 1 ? (scope.companies[0]?.id ?? "") : "");

  const [step, setStep] = useState<Step>("upload");
  const [parsing, setParsing] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [mapping, setMapping] = useState<Mapping>([]);
  const [mappingSeen, setMappingSeen] = useState(false);
  const [vendorChoices, setVendorChoices] = useState<Record<string, VendorChoice>>({});
  const [edits, setEdits] = useState<ImportCellEdits>(NO_EDITS);
  /** `edits` yang sudah diperiksa server; berbeda = pratinjau di layar belum terbaru. */
  const [checkedEdits, setCheckedEdits] = useState<ImportCellEdits>(NO_EDITS);
  const [preview, setPreview] = useState<ExternalPreview | null>(null);
  const [result, setResult] = useState<ExternalImportResult | null>(null);
  const [confirm, setConfirm] = useState<"file" | "save" | null>(null);

  const rows = useMemo(() => (sheet ? toRows(sheet.detected, mapping) : []), [sheet, mapping]);
  const stale = edits !== checkedEdits;
  const listPath = `${ACTIVE_BASE}/${category ? from?.slug : "eksternal"}`;

  function requestBody(source: Rows, choices: Record<string, VendorChoice>): ExternalImportBody {
    return {
      type: type as ExternalWorkerType,
      companyId,
      rows: applyCellEdits(source, edits),
      vendorChoices: choices,
    };
  }

  /** `next`: maju ke langkah yang diperlukan; `stay`: periksa ulang di langkah sekarang. */
  async function runPreview(go: "next" | "stay", source = rows, choices = vendorChoices) {
    if (source.length === 0) {
      toast.error("File tidak berisi data tenaga eksternal (semua baris kosong).");
      return false;
    }
    const seq = ++previewSeq.current;
    try {
      const next = await previewMutation.mutateAsync(requestBody(source, choices));
      if (seq !== previewSeq.current) return true;
      setPreview(next);
      setCheckedEdits(edits);
      if (go === "next") setStep(needsVendorChoice(next) ? "complete" : "preview");
      return true;
    } catch (error) {
      if (seq === previewSeq.current) toast.error(errorMessage(error));
      return false;
    }
  }

  async function analyze(book: ParsedWorkbook, index?: number, headerRow?: number) {
    const target = index === undefined ? undefined : book.sheets[index];
    const chosen = target
      ? {
          sheet: target,
          detected: detectSheet(
            target.grid,
            headerRow === undefined ? {} : { headerRow: headerRow - 1 },
          ),
        }
      : pickSheet(book.sheets);
    if (!chosen?.detected) {
      setFileError(
        "Daftar orang tidak ditemukan di file ini. Pastikan ada baris judul kolom (mis. Nama Lengkap, NIK, Jabatan) di atas data.",
      );
      return;
    }
    const { detected } = chosen;
    if (detected.rows.length > IMPORT_MAX_ROWS) {
      setFileError(
        `File berisi ${detected.rows.length.toLocaleString("id-ID")} baris; maksimal ${IMPORT_MAX_ROWS.toLocaleString("id-ID")} baris sekali import. Bagi menjadi beberapa file.`,
      );
      return;
    }
    const suggestions = suggestExternalMapping(detected);
    const nextMapping = suggestions.map((s) => s.field);
    setSheet({ book, index: book.sheets.indexOf(chosen.sheet), detected, suggestions });
    setMapping(nextMapping);
    // Pilihan & ubahan berkunci nomor baris dan nama di lembar sebelumnya.
    setVendorChoices({});
    setEdits(NO_EDITS);
    // Semua kolom dikenali → langsung diperiksa; selain itu tampilkan Pemetaan.
    const clear =
      index === undefined &&
      externalMissingFields(nextMapping).length === 0 &&
      mappingReviewColumns(suggestions, nextMapping, detected.rows).size === 0;
    if (clear && (await runPreview("next", toRows(detected, nextMapping), {}))) return;
    openMapping();
  }

  async function onFile(file: File | undefined) {
    if (!file) return;
    setFileError(null);
    setParsing(true);
    try {
      await analyze(await parseImportFile(file));
    } catch (error) {
      setFileError(error instanceof Error ? error.message : "File tidak bisa dibaca.");
    } finally {
      setParsing(false);
    }
  }

  function openMapping() {
    setMappingSeen(true);
    setStep("mapping");
  }

  function reset() {
    previewSeq.current += 1;
    setStep("upload");
    setSheet(null);
    setMapping([]);
    setMappingSeen(false);
    setVendorChoices({});
    setEdits(NO_EDITS);
    setCheckedEdits(NO_EDITS);
    setPreview(null);
    setResult(null);
    setConfirm(null);
  }

  function chooseVendor(key: string, choice: VendorChoice) {
    const next = { ...vendorChoices, [key]: choice };
    setVendorChoices(next);
    void runPreview("stay", rows, next);
  }

  function editCells(changes: { sourceRow: number; field: ImportFieldKey; value: string }[]) {
    const original = new Map(rows.map((r) => [r.sourceRow, r.raw as RawImportRow]));
    setEdits((current) => {
      const next = { ...current };
      for (const { sourceRow, field, value } of changes) {
        const row = { ...next[sourceRow] };
        const before = original.get(sourceRow)?.[field];
        // NIK bertipe angka yang diketik ulang tetap ubahan walau angkanya sama: kini berupa teks.
        if (value === displayRaw(before) && typeof before !== "number") delete row[field];
        else row[field] = value;
        if (Object.keys(row).length > 0) next[sourceRow] = row;
        else delete next[sourceRow];
      }
      return next;
    });
  }

  // Ubahan sel → diperiksa ulang 1 detik setelah ketikan terakhir.
  // biome-ignore lint/correctness/useExhaustiveDependencies: hanya saat ubahan berubah
  useEffect(() => {
    if (step !== "preview" || !stale) return;
    const timer = setTimeout(() => void runPreview("stay"), 1000);
    return () => clearTimeout(timer);
  }, [edits]);

  const hasEdits = Object.keys(edits).length > 0;
  useEffect(() => {
    if (!hasEdits || step === "done") return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [hasEdits, step]);

  async function commit() {
    if (!preview) return;
    setConfirm(null);
    try {
      setResult(
        await commitMutation.mutateAsync({
          ...requestBody(rows, vendorChoices),
          previewHash: preview.previewHash,
        }),
      );
      setStep("done");
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        toast.warning(
          "Ada data yang berubah sejak Anda memeriksa. Daftar sudah diperbarui; periksa lagi lalu klik Simpan.",
        );
        await runPreview("stay");
      } else toast.error(errorMessage(error));
    }
  }

  /** Baris ditahan + alasannya → .xlsx, termasuk isian yang sudah diubah di layar. */
  function downloadHeld() {
    if (!sheet || !preview) return;
    const held = new Map(
      preview.rows.filter((r) => r.action === "HOLD").map((r) => [r.sourceRow, r.issues]),
    );
    const extra = [
      ...new Set(Object.values(edits).flatMap((row) => Object.keys(row) as ImportFieldKey[])),
    ].filter((field) => !mapping.includes(field));
    const body = sheet.detected.rows
      .filter((row) => held.has(row.sourceRow))
      .map((row) => {
        const changed = edits[row.sourceRow] ?? {};
        const notes = held
          .get(row.sourceRow)
          ?.map((i) => (i.field ? `${externalFieldLabel(i.field)}: ${i.message}` : i.message));
        return [
          ...row.cells.map((cell, column) => {
            const field = mapping[column];
            return field && field in changed ? (changed[field] ?? "") : cell;
          }),
          ...extra.map((field) => changed[field] ?? ""),
          `Baris ${row.sourceRow}: ${notes?.join("; ")}`,
        ];
      });
    downloadBytes(
      buildXlsx("Ditahan", [
        [...sheet.detected.headers, ...extra.map(externalFieldLabel), "Yang perlu diperbaiki"],
        ...body,
      ]),
      `${sheet.book.fileName.replace(/\.[^.]+$/, "")} - ditahan.xlsx`,
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );
  }

  const questions = preview?.vendors.filter((v) => v.similar) ?? [];
  const company = scope.companies.find((c) => c.id === companyId);
  const gridFields = [
    ...new Set([...EXTERNAL_REQUIRED_FIELDS, ...mapping.filter((f) => f !== null)]),
  ];
  const busy = previewMutation.isPending || commitMutation.isPending;

  return (
    <>
      <PageHeader
        title="Import Data Karyawan"
        description="Unggah file Excel tenaga vendor atau outsourcing, periksa, lalu simpan."
        actions={
          <Button variant="outline" asChild>
            <Link to={listPath}>
              <Users /> Tenaga Kerja Eksternal
            </Link>
          </Button>
        }
      />
      <Stepper
        steps={STEPS.filter(
          (s) =>
            (s.key !== "mapping" || mappingSeen) &&
            (s.key !== "complete" || step === "complete" || questions.length > 0),
        )}
        current={step}
      />
      {step === "done" ? null : kindSwitch(step === "upload")}

      {step === "upload" ? (
        <div className="space-y-4">
          <div className="space-y-2">
            <p id="external-type-label" className="text-muted-foreground text-sm font-medium">
              Jenis tenaga di file ini
            </p>
            <div
              role="radiogroup"
              aria-labelledby="external-type-label"
              className="grid gap-2 md:grid-cols-2"
            >
              {EXTERNAL_WORKER_TYPES.map((t) => (
                <ChoiceCard
                  key={t}
                  selected={type === t}
                  onSelect={() => setType(t)}
                  title={EXTERNAL_WORKER_TYPE_LABELS[t]}
                />
              ))}
            </div>
          </div>
          {scope.companies.length > 1 ? (
            <div className="grid gap-2 md:max-w-sm">
              <Label htmlFor="external-company" className="text-muted-foreground">
                PT tempat bertugas
              </Label>
              <FormSelect
                id="external-company"
                value={companyId}
                onChange={setCompany}
                placeholder="Pilih PT"
                options={scope.companies.map((c) => ({ value: c.id, label: c.name, hint: c.code }))}
              />
            </div>
          ) : null}
          <UploadBox
            parsing={parsing}
            disabledReason={
              !type
                ? "Pilih jenis tenaga dulu"
                : !companyId
                  ? "Pilih PT tempat bertugas dulu"
                  : undefined
            }
            onFile={(file) => void onFile(file)}
          />
          {fileError ? (
            <Alert variant="destructive">
              <AlertDescription>{fileError}</AlertDescription>
            </Alert>
          ) : null}
        </div>
      ) : null}

      {step === "mapping" && sheet ? (
        <MappingStep
          external
          fileName={sheet.book.fileName}
          sheets={sheet.book.sheets.map((s) => s.name)}
          sheetIndex={sheet.index}
          onSheetChange={(index) => void analyze(sheet.book, index)}
          headerRow={sheet.detected.headerRowIndex + 1}
          gridRowCount={sheet.book.sheets[sheet.index]?.grid.length ?? 1}
          onHeaderRowChange={(row) => void analyze(sheet.book, sheet.index, row)}
          rows={sheet.detected.rows}
          suggestions={sheet.suggestions}
          profileColumns={NO_COLUMNS}
          mapping={mapping}
          onMappingChange={setMapping}
          onBack={() => (preview ? setConfirm("file") : reset())}
          onNext={() => void runPreview("next")}
          busy={busy}
        />
      ) : null}

      {step === "complete" && preview ? (
        <div className="space-y-4">
          <p className="text-sm">
            Nama vendor ini mirip dengan nama lain. Pilih apakah perusahaannya sama.
          </p>
          {questions.map((vendor) => {
            const { similar } = vendor;
            if (!similar) return null;
            const choice = vendorChoices[vendor.key];
            return (
              <fieldset key={vendor.key} className="bg-card space-y-3 rounded-2xl border p-5">
                <legend className="sr-only">{vendor.name}</legend>
                <p className="font-medium">
                  {vendor.name}{" "}
                  <span className="text-muted-foreground text-sm font-normal">
                    · {vendor.rowCount} orang
                  </span>
                </p>
                <div
                  role="radiogroup"
                  aria-label={`Pilihan untuk ${vendor.name}`}
                  className="grid gap-2 md:grid-cols-2"
                >
                  <ChoiceCard
                    selected={Boolean(choice && !("create" in choice))}
                    onSelect={() =>
                      chooseVendor(
                        vendor.key,
                        similar.id ? { vendorId: similar.id } : { sameAs: similar.key },
                      )
                    }
                    title={`Sama dengan ${similar.name}`}
                    description={similar.id ? "Sudah terdaftar." : "Nama lain di file ini."}
                  />
                  <ChoiceCard
                    selected={Boolean(choice && "create" in choice)}
                    onSelect={() => chooseVendor(vendor.key, { create: true })}
                    title="Perusahaan yang berbeda"
                    description={`Dicatat sebagai vendor baru: ${vendor.name}.`}
                  />
                </div>
              </fieldset>
            );
          })}
          <div className="flex justify-between gap-3">
            <Button variant="ghost" onClick={openMapping}>
              <ArrowLeft /> Kembali
            </Button>
            <Button
              variant="brand"
              disabled={busy || needsVendorChoice(preview)}
              onClick={() => setStep("preview")}
            >
              Lanjut <ArrowRight />
            </Button>
          </div>
        </div>
      ) : null}

      {step === "preview" && preview ? (
        <div className="space-y-4">
          <p className="text-muted-foreground text-sm">
            {EXTERNAL_WORKER_TYPE_LABELS[type as ExternalWorkerType]} · {company?.name} ·{" "}
            {sheet?.book.fileName} ·{" "}
            <button
              type="button"
              onClick={openMapping}
              className="text-foreground font-medium underline-offset-4 hover:underline"
            >
              Ubah kolom
            </button>
          </p>
          {needsVendorChoice(preview) ? (
            <Alert variant="destructive">
              <AlertDescription className="flex flex-wrap items-center gap-2">
                Ada nama vendor yang mirip dan perlu dipilih.
                <Button size="sm" variant="outline" onClick={() => setStep("complete")}>
                  Pilih vendor
                </Button>
              </AlertDescription>
            </Alert>
          ) : null}
          {preview.skippedFields.length > 0 ? (
            <p className="text-muted-foreground text-sm">
              🔒 {preview.skippedFields.map(externalFieldLabel).join(", ")} tidak disimpan karena
              akun Anda belum punya izin dokumen.
            </p>
          ) : null}
          <ExternalPreviewGrid
            preview={preview}
            rows={rows}
            fields={gridFields}
            edits={edits}
            onEdit={editCells}
            onDownloadHeld={downloadHeld}
          />
          <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-between">
            <Button
              variant="ghost"
              onClick={() => (questions.length > 0 ? setStep("complete") : openMapping())}
            >
              <ArrowLeft /> Kembali
            </Button>
            {stale && previewMutation.isError ? (
              <Button variant="outline" onClick={() => void runPreview("stay")}>
                Periksa lagi
              </Button>
            ) : (
              <Button
                variant="brand"
                disabled={preview.counts.create === 0 || busy || stale}
                onClick={() => (preview.counts.hold > 0 ? setConfirm("save") : void commit())}
              >
                <Save />{" "}
                {commitMutation.isPending
                  ? "Menyimpan…"
                  : busy || stale
                    ? "Memeriksa…"
                    : `Simpan ${preview.counts.create} orang`}
              </Button>
            )}
          </div>
        </div>
      ) : null}

      {step === "done" && result ? (
        <section
          aria-labelledby="external-done-title"
          className="bg-card max-w-2xl space-y-5 rounded-2xl border p-6"
        >
          <div className="flex items-start gap-3">
            <CheckCircle2
              className="text-success-soft-foreground mt-0.5 size-6 shrink-0"
              aria-hidden
            />
            <div className="space-y-1">
              <h2 id="external-done-title" className="text-lg font-semibold">
                Import selesai
              </h2>
              <p className="text-sm">
                {result.counts.create} orang tersimpan
                {result.vendorsCreated > 0 ? ` · ${result.vendorsCreated} vendor baru` : ""}
                {result.counts.skip > 0 ? ` · ${result.counts.skip} dilewati` : ""}
                {result.counts.hold > 0 ? (
                  <span className="text-destructive">
                    {" "}
                    · {result.counts.hold} ditahan (tidak disimpan)
                  </span>
                ) : null}
              </p>
              <p className="text-muted-foreground text-sm">
                Hasil per baris tidak disimpan di sistem
                {result.counts.hold > 0 ? ", jadi unduh baris yang ditahan sekarang." : "."}
              </p>
            </div>
          </div>
          <FileQueuePanel auto />
          <div className="flex flex-wrap gap-2">
            <Button variant="brand" asChild>
              <Link to={listPath}>
                <Users /> Lihat daftar
              </Link>
            </Button>
            {result.counts.hold > 0 ? (
              <Button variant="outline" onClick={downloadHeld}>
                <Download /> Unduh {result.counts.hold} baris
              </Button>
            ) : null}
            <Button variant="ghost" onClick={reset}>
              <RotateCcw /> Import file lain
            </Button>
          </div>
        </section>
      ) : null}

      <Dialog open={confirm !== null} onOpenChange={(open) => !open && setConfirm(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {confirm === "file" ? "Ganti file?" : `Simpan ${preview?.counts.create} orang?`}
            </DialogTitle>
            <DialogDescription>
              {confirm === "file"
                ? "Pilihan dan isian yang sudah Anda ubah untuk file ini akan hilang."
                : `${preview?.counts.hold} baris yang ditahan tidak ikut disimpan. Bisa diunggah lagi nanti tanpa dobel.`}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirm(null)}>
              Batal
            </Button>
            {confirm === "file" ? (
              <Button variant="brand" onClick={reset}>
                Ya, ganti file
              </Button>
            ) : (
              <Button variant="brand" onClick={() => void commit()}>
                Ya, simpan {preview?.counts.create}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
