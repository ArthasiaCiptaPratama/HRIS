import {
  BLOOD_TYPE_UNKNOWN,
  CERTIFICATIONS,
  DOCUMENT_TYPE_LABELS,
  DOCUMENT_TYPES,
  type DocumentType,
  DRIVING_LICENSE_LABELS,
  DRIVING_LICENSE_TYPES,
  type DrivingLicenseType,
  EDUCATION_LEVELS,
  FAMILY_EDUCATION_OPTIONS,
  type IdentityCheckMethod,
  linkJoinDateRange,
  MARITAL_STATUS_LABELS,
  MARITAL_STATUSES,
  ONBOARDING_PROFILES,
  ONBOARDING_WORK_NOTE_MAX,
  profileAsks,
  profileCovers,
  RELIGION_LABELS,
  RELIGIONS,
  REVIEW_SECTION_LABELS,
  type ReviewSection,
  type WizardSaveSection,
} from "@hris/shared";
import { useIsMutating } from "@tanstack/react-query";
import {
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  CircleAlert,
  Clock,
  ExternalLink,
  FileText,
  ListChecks,
  Lock,
  LogOut,
  Plus,
  ShieldCheck,
  Trash2,
  TriangleAlert,
  Upload,
} from "lucide-react";
import {
  cloneElement,
  createContext,
  isValidElement,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { Link } from "react-router";
import { toast } from "sonner";
import { AccountLengthHint } from "@/components/account-length-hint";
import { BrandLogo } from "@/components/brand-logo";
import { FormSelect } from "@/components/form-select";
import { LazySelect } from "@/components/lazy-select";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { useMe } from "@/features/auth/api";
import { useAuth } from "@/features/auth/auth-provider";
import { EmployeePhotoControl } from "@/features/employee/components/employee-photo-control";
import { ApiError } from "@/lib/api-client";
import { errorMessage } from "@/lib/errors";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  useDeleteDocument,
  useMyOnboarding,
  useSaveOnboardingSection,
  useSaveWorkCheck,
  useSubmitOnboarding,
  useUploadDocument,
  useVerifyIdentity,
} from "../api";
import { fingerprint } from "../draft-vault";
import { positionOption } from "../position-options";
import type { MyOnboarding } from "../schemas";
import { WilayahFields } from "../wilayah-fields";
import {
  AutosaveContext,
  adoptIds,
  type DraftStore,
  useAutosave,
  useAutosaveTarget,
  useDraftStore,
  useDraftVault,
} from "../wizard-drafts";

// D-045 bagian b: wizard isi data karyawan oleh pemiliknya sendiri (design §7). Calon baru dikunci ke
// halaman ini sampai disetujui; karyawan existing hanya mengisi field yang masih kosong (D-046).

type StepKey = ReviewSection | "summary";
const STEPS: { key: StepKey; label: string; description: string }[] = [
  {
    key: "personal",
    label: "Data pribadi",
    description:
      "Identitas sesuai KTP, kontak, dan nomor kepesertaan. Foto profil wajib (rasio 3:4).",
  },
  {
    key: "emergency",
    label: "Kontak darurat",
    description: "Orang yang bisa dihubungi perusahaan bila terjadi keadaan darurat.",
  },
  {
    key: "family",
    label: "Keluarga",
    description:
      'Orang tua wajib diisi (boleh "sudah meninggal"); suami/istri bila menikah; anak dan saudara kandung bila ada.',
  },
  {
    key: "bank",
    label: "Rekening",
    description: "Rekening untuk pembayaran gaji, sesuai buku tabungan.",
  },
  {
    key: "professional",
    label: "Pendidikan & pengalaman",
    description: "Pendidikan terakhir wajib diisi; riwayat kerja boleh dikosongkan.",
  },
  {
    key: "employment",
    label: "Kepegawaian",
    description:
      "Perusahaan & status dari link pendaftaran; pilih jabatan dan isi tanggal masuk Anda.",
  },
  {
    key: "documents",
    label: "Dokumen",
    description:
      "SIM & sertifikasi (bila ada), lalu salinan dokumen yang jelas terbaca. PDF, JPG, atau PNG, maksimal 5 MB (KTP 7 MB).",
  },
  {
    key: "summary",
    label: "Ringkasan & kirim",
    description: "Periksa kelengkapan, lalu kirim data Anda untuk diperiksa HR.",
  },
];
/** ONB-D10: profil tanpa NPWP/BPJS & SIM/sertifikasi (eksternal) memakai keterangan langkah yang lebih ringkas. */
const LEAN_DESCRIPTIONS: Partial<Record<StepKey, string>> = {
  personal: "Identitas sesuai KTP, alamat, dan kontak. Foto profil wajib (rasio 3:4).",
  documents: "Salinan KTP yang jelas terbaca. PDF, JPG, atau PNG, maksimal 7 MB.",
};

const reviewKeyOf = (step: StepKey): ReviewSection | null => (step === "summary" ? null : step);
/** Langkah tempat kekurangan dilengkapi; buku rekening diunggah di langkah Rekening bila tampil (W2b). */
const stepOfMissing = (m: { section: string; field: string }, bankVisible: boolean) =>
  m.field === "photo"
    ? "personal"
    : m.section === "documents" && m.field === "BANK_BOOK" && bankVisible
      ? "bank"
      : m.section;

const GENDER_OPTIONS = [
  { value: "MALE", label: "Laki-laki" },
  { value: "FEMALE", label: "Perempuan" },
];
const EDUCATION_LABEL: Record<string, string> = { SMA: "SMA/SMK", OTHER: "Lainnya" };

export function OnboardingWizardPage() {
  const me = useMe().data;
  const { session, signOut } = useAuth();
  const mine = useMyOnboarding();
  const [step, setStep] = useState<StepKey>("personal");
  const [sheetOpen, setSheetOpen] = useState(false);
  // Lembar langkah hanya untuk < lg. Layar melebar saat lembar terbuka (tablet diputar) → tutup, supaya
  // overlay modal Radix tidak tertinggal tanpa panel dan mengunci halaman.
  useEffect(() => {
    const wide = window.matchMedia?.("(min-width: 1024px)");
    if (!wide) return;
    const close = () => wide.matches && setSheetOpen(false);
    close();
    wide.addEventListener("change", close);
    return () => wide.removeEventListener("change", close);
  }, []);
  // ── W2c: draf, salinan terenkripsi di perangkat, simpan otomatis ──
  const dataRef = useRef(mine.data);
  dataRef.current = mine.data;
  const baselineOf = useCallback((key: string) => {
    const current = dataRef.current;
    return current ? fingerprint(serverSlice(current, key)) : null;
  }, []);
  const { store: drafts, dirty } = useDraftStore(baselineOf);
  useUnsavedWarning(dirty);
  const loaded = mine.data;
  const fillable = Boolean(
    loaded?.mode &&
      loaded.editable &&
      !(loaded.identityCheck?.required && !loaded.identityCheck.verified),
  );
  const vault = useDraftVault({
    accountId: session?.user.id,
    active: fillable,
    discard: Boolean(loaded && (!loaded.editable || !loaded.mode)),
    store: drafts,
    baselineOf,
  });
  // ONB-D10: draf bagian di luar profil (mis. dari salinan perangkat) dibuang setelah salinan perangkat dipulihkan
  // (vault.ready) dan saat profil berganti; langkahnya tidak tampil sehingga tidak bisa disimpan.
  const profileKey = mine.data?.profile;
  useEffect(() => {
    if (!profileKey || !vault.ready) return;
    const profile = ONBOARDING_PROFILES[profileKey];
    for (const section of ["family", "bank", "professional"] as const)
      if (!profile.sections.includes(section)) drafts.clearStep(section);
    if (!profile.credentials) drafts.clearStep("documents");
  }, [drafts, profileKey, vault.ready]);
  const saveSection = useSaveOnboardingSection();
  const autosave = useAutosave({
    store: drafts,
    // Mode lengkapi: tanpa simpan otomatis ke server (nilai tersimpan langsung terkunci, D-046).
    enabled: fillable && loaded?.mode === "candidate",
    save: (section, body) => saveSection.mutateAsync({ section, body }),
    onSaved: (saved, response, cleared) => {
      // Ada ketikan baru selama simpan: draf tetap, dasarnya kini data server yang baru tersimpan.
      if (!cleared && response)
        drafts.rebase(saved, fingerprint(serverSlice(response as MyOnboarding, saved)));
    },
  });

  const header = (
    <header className="bg-background/95 sticky top-0 z-10 border-b backdrop-blur">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3">
        <BrandLogo className="h-9" />
        <div className="flex items-center gap-2">
          {me?.onboarding?.locked ? null : (
            <Button variant="ghost" size="sm" asChild>
              <Link to="/">Kembali ke aplikasi</Link>
            </Button>
          )}
          <Button variant="outline" size="sm" onClick={() => void signOut()}>
            <LogOut /> Keluar
          </Button>
        </div>
      </div>
    </header>
  );

  if (mine.isPending) return <Shell header={header}>Memuat data…</Shell>;
  if (mine.isError) return <Shell header={header}>{errorMessage(mine.error)}</Shell>;
  const data = mine.data;
  const profile = ONBOARDING_PROFILES[data.profile];
  const viaLink = data.employment !== null;
  // EMP-D11: karyawan existing yang diundang membuktikan identitas dulu; data pribadi belum dikirim API.
  if (data.identityCheck?.required && !data.identityCheck.verified) {
    return (
      <Shell header={header}>
        <IdentityStep name={data.personal.fullName} check={data.identityCheck} />
      </Shell>
    );
  }
  if (!data.mode) {
    return (
      <Shell header={header}>
        <p>Tidak ada data yang perlu dilengkapi.</p>
      </Shell>
    );
  }
  if (!data.editable) {
    const approved = data.status === "APPROVED" && !data.submittedAt;
    return (
      <Shell header={header}>
        <div className="flex flex-col items-center gap-3 py-12 text-center">
          {approved ? (
            <CheckCircle2 className="text-success-soft-foreground size-10" />
          ) : (
            <Clock className="text-muted-foreground size-10" />
          )}
          <h1 className="text-xl font-semibold">
            {approved ? "Data Anda sudah disetujui" : "Data Anda sudah dikirim"}
          </h1>
          <p className="text-muted-foreground max-w-md text-sm">
            {approved
              ? "Terima kasih. Anda bisa memakai aplikasi seperti biasa."
              : "HR sedang memeriksa data dan dokumen Anda. Anda akan menerima email bila disetujui atau perlu diperbaiki."}
          </p>
        </div>
      </Shell>
    );
  }
  if (!vault.ready) return <Shell header={header}>Memuat data…</Shell>;

  // D-045 c: revisi — hanya bagian yang diberi catatan HR yang ditampilkan & bisa diubah.
  const revision = data.revision;
  const steps = revision
    ? STEPS.filter((s) => {
        const key = reviewKeyOf(s.key);
        return (
          key === null || (profileCovers(profile, key, viaLink) && Boolean(revision.notes[key]))
        );
      })
    : STEPS.filter((s) => s.key === "summary" || profileCovers(profile, s.key, viaLink));
  const bankVisible = steps.some((s) => s.key === "bank");
  // Unggah/hapus dokumen dibuka catatan bagian Dokumen saat revisi (API: assertEditable "documents").
  const documentsEditable = !revision || Boolean(revision.notes.documents);
  const current = steps.some((s) => s.key === step) ? step : (steps[0]?.key ?? "summary");
  const index = steps.findIndex((s) => s.key === current);
  /** Pindah langkah: isian langkah ini disimpan otomatis dulu (diam bila gagal; draf tetap ada). */
  const go = (key: StepKey) => {
    autosave.flush(current);
    setStep(key);
  };
  const next = () => go(steps[Math.min(index + 1, steps.length - 1)]?.key ?? "summary");
  const back = () => go(steps[Math.max(index - 1, 0)]?.key ?? "summary");
  const currentReviewKey = reviewKeyOf(current);
  const note = currentReviewKey ? revision?.notes[currentReviewKey] : undefined;
  const missingIn = (key: StepKey) =>
    data.missing.filter((m) => stepOfMissing(m, bankVisible) === key);

  const formSteps = steps.filter((s) => s.key !== "summary");
  const doneCount = formSteps.filter((s) => missingIn(s.key).length === 0).length;
  const currentStep = steps[index];
  const formIndex = formSteps.findIndex((s) => s.key === current);
  const position =
    formIndex >= 0 ? `Langkah ${formIndex + 1} dari ${formSteps.length}` : "Langkah terakhir";

  const stepList = (where: "nav" | "sheet") => (
    <ol
      className={cn(
        "flex flex-col gap-1",
        where === "nav"
          ? "mt-4"
          : "overflow-y-auto px-4 pb-[max(1rem,env(safe-area-inset-bottom))]",
      )}
      aria-label="Langkah pengisian"
    >
      {steps.map((s, i) => {
        // Revisi: bagian bercatatan HR tetap ditandai sampai dikirim ulang.
        const reviewKey = reviewKeyOf(s.key);
        const flagged = Boolean(reviewKey && revision?.notes[reviewKey]);
        const incomplete = s.key !== "summary" && (missingIn(s.key).length > 0 || flagged);
        const unsaved = dirty.has(s.key);
        const active = s.key === current;
        const status = s.key === "summary" ? null : incomplete ? "perlu" : "lengkap";
        return (
          <li key={s.key} className="relative shrink-0">
            <button
              type="button"
              aria-current={active ? "step" : undefined}
              onClick={() => {
                // Draf langkah lain tetap di DraftContext; pindah langkah tidak menghapusnya.
                go(s.key);
                setSheetOpen(false);
              }}
              className={cn(
                "flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm transition-colors",
                where === "sheet" && "min-h-11",
                active ? "bg-brand-soft text-brand-soft-foreground font-medium" : "hover:bg-muted",
              )}
            >
              <span
                aria-hidden
                className={cn(
                  "grid size-6 shrink-0 place-items-center rounded-full border text-[11px] font-semibold tabular-nums",
                  active && "border-brand bg-brand text-brand-foreground",
                  !active &&
                    status === "lengkap" &&
                    "border-success/40 text-success-soft-foreground",
                  !active && incomplete && "border-warning/50 text-warning-soft-foreground",
                )}
              >
                {!active && status === "lengkap" ? (
                  <CheckCircle2 className="size-3.5" />
                ) : !active && incomplete ? (
                  <CircleAlert className="size-3.5" />
                ) : s.key === "summary" ? (
                  <ListChecks className="size-3.5" />
                ) : (
                  i + 1
                )}
              </span>
              <span className="min-w-0">
                <span className="block truncate">{s.label}</span>
                {unsaved ? (
                  <span className="text-brand block text-xs font-normal">Belum disimpan</span>
                ) : incomplete ? (
                  <span className="text-warning-soft-foreground block text-xs font-normal">
                    {flagged ? "Perlu diperbaiki" : "Perlu dilengkapi"}
                  </span>
                ) : null}
              </span>
              {status === "lengkap" ? <span className="sr-only">(lengkap)</span> : null}
            </button>
          </li>
        );
      })}
    </ol>
  );

  /**
   * HP (< lg, permintaan pengguna 2026-12-08): kartu progres disembunyikan; tombol "3/6 ▾" di kiri footer membuka
   * daftar langkah di lembar bawah (status + lompat, termasuk Ringkasan). Radix mengembalikan fokus ke tombol.
   */
  const stepButton = (
    <SheetTrigger asChild>
      <Button
        type="button"
        variant="outline"
        className="h-11 min-w-11 gap-1 px-3 tabular-nums lg:hidden"
        data-step-trigger=""
        aria-label={`${position}${currentStep ? `: ${currentStep.label}` : ""}. Buka daftar langkah`}
      >
        {formIndex >= 0 ? `${formIndex + 1}/${formSteps.length}` : <ListChecks />}
        <ChevronDown className="size-4" aria-hidden />
      </Button>
    </SheetTrigger>
  );

  return (
    <Shell header={header}>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Lengkapi data karyawan</h1>
          <p className="text-muted-foreground mt-1 max-w-2xl text-sm">
            {data.mode === "completion"
              ? "Isi data yang masih kosong. Data yang sudah ada hanya bisa dikoreksi lewat HR."
              : "Isi semua data wajib, lalu kirim untuk diperiksa HR. Draf tersimpan otomatis."}
          </p>
        </div>
        <p className="text-muted-foreground flex items-center gap-1.5 text-xs">
          <ShieldCheck className="size-3.5" aria-hidden /> Data pribadi hanya dilihat HR yang
          berwenang
        </p>
      </div>
      {revision ? (
        <div className="border-warning/40 bg-warning-soft text-warning-soft-foreground mt-5 flex gap-3 rounded-xl border px-4 py-3 text-sm">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          <p>
            <span className="font-medium">HR meminta perbaikan pada:</span>{" "}
            {Object.keys(revision.notes)
              .filter((k) => profileCovers(profile, k, viaLink))
              .map((k) => REVIEW_SECTION_LABELS[k as ReviewSection])
              .join(", ")}
            . Bagian lain tidak perlu diubah.
          </p>
        </div>
      ) : null}

      <div className="mt-6 grid grid-cols-[minmax(0,1fr)] items-start gap-6 lg:grid-cols-[260px_minmax(0,1fr)]">
        <nav
          aria-label="Navigasi pengisian"
          className="bg-card hidden min-w-0 rounded-2xl border p-4 lg:sticky lg:top-20 lg:block"
        >
          <div>
            <p className="text-sm font-medium">Progres pengisian</p>
            <p className="text-muted-foreground text-xs tabular-nums">
              {doneCount} dari {formSteps.length} bagian lengkap
            </p>
          </div>
          <div
            className="bg-muted mt-2 h-1.5 overflow-hidden rounded-full"
            role="progressbar"
            aria-label="Progres pengisian"
            aria-valuemin={0}
            aria-valuemax={formSteps.length}
            aria-valuenow={doneCount}
          >
            <div
              className="bg-brand h-full rounded-full transition-all"
              style={{ width: `${formSteps.length ? (doneCount / formSteps.length) * 100 : 0}%` }}
            />
          </div>
          {stepList("nav")}
        </nav>

        <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
          <section
            aria-labelledby="step-title"
            className={cn(
              "bg-card min-w-0 rounded-2xl border",
              data.mode === "completion" && LOCKED_CONTROLS,
            )}
          >
            <header className="border-b px-5 py-4 sm:px-6">
              <p className="text-muted-foreground text-xs font-medium tracking-wide uppercase">
                {position}
              </p>
              <h2
                id="step-title"
                tabIndex={-1}
                className="mt-0.5 text-lg font-semibold outline-none"
              >
                {currentStep?.label}
              </h2>
              <p className="text-muted-foreground mt-0.5 text-sm">
                {(!profile.credentials && currentStep && LEAN_DESCRIPTIONS[currentStep.key]) ||
                  currentStep?.description}
              </p>
            </header>
            <div className="space-y-5 px-5 py-5 sm:px-6">
              {dirty.has(current) ? (
                <p className="text-muted-foreground text-xs">
                  {data.mode === "completion"
                    ? "Ada isian yang belum disimpan di langkah ini. Isian tetap ada saat Anda pindah langkah (salinannya dijaga di perangkat ini), tetapi baru tersimpan setelah menekan Simpan."
                    : "Ada isian yang belum disimpan di langkah ini. Isian tersimpan otomatis 30 detik setelah perubahan terakhir atau saat pindah langkah; salinannya dijaga di perangkat ini."}
                </p>
              ) : null}
              {note ? (
                <div className="border-warning/40 bg-warning-soft text-warning-soft-foreground flex gap-3 rounded-xl border px-4 py-3 text-sm">
                  <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
                  <p>
                    <span className="font-medium">Catatan HR:</span> {note}
                  </p>
                </div>
              ) : null}
              {data.mode === "completion" && hasLockedValues(data, current) ? (
                <p className="text-muted-foreground flex items-center gap-1.5 text-xs">
                  <Lock className="size-3.5 shrink-0" aria-hidden /> Kolom bergembok sudah terisi
                  dari data HR dan tidak bisa diubah di sini; koreksi lewat HR.
                </p>
              ) : null}
              <LockedModeContext.Provider value={data.mode === "completion"}>
                <StepButtonContext.Provider value={stepButton}>
                  <DraftContext.Provider value={drafts}>
                    <AutosaveContext.Provider value={autosave.registry}>
                      {current === "personal" ? <PersonalStep data={data} onDone={next} /> : null}
                      {current === "emergency" ? (
                        <EmergencyStep data={data} onDone={next} onBack={back} />
                      ) : null}
                      {current === "family" ? (
                        <FamilyStep data={data} onDone={next} onBack={back} />
                      ) : null}
                      {current === "bank" ? (
                        <BankStep
                          data={data}
                          onDone={next}
                          onBack={back}
                          documentsEditable={documentsEditable}
                        />
                      ) : null}
                      {current === "professional" ? (
                        <ProfessionalStep data={data} onDone={next} onBack={back} />
                      ) : null}
                      {current === "employment" && data.employment ? (
                        <EmploymentStep data={data} onDone={next} onBack={back} />
                      ) : null}
                      {current === "documents" ? (
                        <DocumentsStep
                          data={data}
                          onDone={next}
                          onBack={back}
                          bankBookHere={!bankVisible}
                        />
                      ) : null}
                      {current === "summary" ? (
                        <SummaryStep
                          data={data}
                          onBack={back}
                          onGoTo={go}
                          stepOf={(m) => stepOfMissing(m, bankVisible)}
                          beforeSubmit={async () => {
                            await autosave.settle();
                            // Hanya langkah yang tampil: bagian di luar profil tidak bisa dibuka/disimpan.
                            return steps.filter((s) => drafts.isDirty(s.key)).map((s) => s.label);
                          }}
                        />
                      ) : null}
                    </AutosaveContext.Provider>
                  </DraftContext.Provider>
                </StepButtonContext.Provider>
              </LockedModeContext.Provider>
            </div>
          </section>
          <SheetContent
            side="bottom"
            className="lg:hidden"
            // Lompat langkah merender ulang footer → tombol lama hilang; fokuskan tombol "n/6 ▾" yang baru.
            onCloseAutoFocus={(e) => {
              e.preventDefault();
              setTimeout(() => {
                const trigger = document.querySelector<HTMLButtonElement>("[data-step-trigger]");
                // Lembar tertutup karena layar melebar: tombol "n/6 ▾" tersembunyi (lg) → fokus ke judul langkah.
                if (trigger && trigger.offsetParent !== null) trigger.focus();
                else document.getElementById("step-title")?.focus();
              });
            }}
          >
            <SheetHeader className="pr-12">
              <SheetTitle>Langkah pengisian</SheetTitle>
              <SheetDescription>
                {doneCount} dari {formSteps.length} bagian lengkap. Isian yang belum disimpan tetap
                ada saat pindah langkah.
              </SheetDescription>
            </SheetHeader>
            {stepList("sheet")}
          </SheetContent>
        </Sheet>
      </div>
    </Shell>
  );
}

function Shell({ header, children }: { header: ReactNode; children: ReactNode }) {
  return (
    <div className="bg-background min-h-svh">
      {header}
      <main className="mx-auto max-w-6xl px-4 py-6 sm:py-8">{children}</main>
    </div>
  );
}

// ── EMP-D11: verifikasi identitas ────────────────────────────────────────────────────────────────

const METHOD_LABEL: Record<IdentityCheckMethod, string> = {
  employeeNumber: "NIP (nomor induk karyawan)",
  birthDate: "Tanggal lahir",
};

function IdentityStep({
  name,
  check,
}: {
  name: string;
  check: NonNullable<MyOnboarding["identityCheck"]>;
}) {
  const verify = useVerifyIdentity();
  const [method, setMethod] = useState<IdentityCheckMethod>(check.methods[0] ?? "birthDate");
  const [value, setValue] = useState("");
  const [failure, setFailure] = useState<string | null>(null);

  const onSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setFailure(null);
    try {
      await verify.mutateAsync(
        method === "employeeNumber" ? { employeeNumber: value } : { birthDate: value },
      );
      toast.success("Identitas terverifikasi. Silakan lengkapi data Anda.");
    } catch (error) {
      setFailure(errorMessage(error));
    }
  };

  return (
    <div className="mx-auto max-w-md py-6 sm:py-10">
      <div className="bg-card rounded-2xl border p-6 shadow-xs">
        <div className="bg-primary/10 text-primary mb-4 flex size-11 items-center justify-center rounded-full">
          <ShieldCheck className="size-5" aria-hidden />
        </div>
        <h1 className="text-xl font-semibold tracking-tight">Verifikasi identitas</h1>
        <p className="text-muted-foreground mt-1.5 text-sm">
          Undangan ini untuk <span className="text-foreground font-medium">{name}</span>. Sebelum
          data pribadi Anda ditampilkan, ketik ulang salah satu data di bawah sebagai bukti bahwa
          ini memang Anda.
        </p>
        {check.locked ? (
          <Alert variant="destructive" className="mt-5">
            <CircleAlert aria-hidden />
            <AlertDescription>
              Verifikasi terkunci karena terlalu banyak percobaan yang tidak cocok. Hubungi HR untuk
              membukanya. Bila undangan ini bukan untuk Anda, abaikan dan keluar.
            </AlertDescription>
          </Alert>
        ) : (
          <form className="mt-5 space-y-4" onSubmit={onSubmit}>
            {check.methods.length > 1 ? (
              <fieldset className="space-y-2">
                <legend className="text-sm font-medium">Verifikasi dengan</legend>
                <div className="grid grid-cols-2 gap-2">
                  {check.methods.map((m) => (
                    <Button
                      key={m}
                      type="button"
                      variant={method === m ? "secondary" : "outline"}
                      aria-pressed={method === m}
                      onClick={() => {
                        setMethod(m);
                        setValue("");
                      }}
                    >
                      {m === "employeeNumber" ? "NIP" : "Tanggal lahir"}
                    </Button>
                  ))}
                </div>
              </fieldset>
            ) : null}
            <div className="space-y-1.5">
              <Label htmlFor="identity-value">{METHOD_LABEL[method]}</Label>
              {method === "birthDate" ? (
                <Input
                  id="identity-value"
                  type="date"
                  value={value}
                  onChange={(e) => setValue(e.target.value)}
                  required
                />
              ) : (
                <Input
                  id="identity-value"
                  value={value}
                  onChange={(e) => setValue(e.target.value)}
                  autoComplete="off"
                  maxLength={30}
                  required
                />
              )}
            </div>
            {failure ? (
              <p className="text-destructive text-sm" role="alert">
                {failure}
              </p>
            ) : (
              <p className="text-muted-foreground text-xs">
                Sisa percobaan: {check.attemptsLeft}. Setelah habis, HR perlu membuka kuncinya.
              </p>
            )}
            <Button type="submit" className="w-full" disabled={!value.trim() || verify.isPending}>
              {verify.isPending ? "Memeriksa…" : "Verifikasi"} <ArrowRight />
            </Button>
          </form>
        )}
      </div>
    </div>
  );
}

// ── Bantuan form ─────────────────────────────────────────────────────────────────────────────────

/** Mode lengkapi: field yang sudah terisi dikunci (D-046). */
const lockedIn = (data: MyOnboarding, value: unknown) =>
  data.mode === "completion" && value !== null && value !== undefined && value !== "";

/** Kolom wajib (PLAN onboarding §7, `onboardingCompleteness`) — tanda * lewat CSS agar teks label tetap. */
const REQUIRED_FIELDS = new Set([
  "p-fullName",
  "p-gender",
  "p-birthPlace",
  "p-birthDate",
  "p-ktpNumber",
  "p-religion",
  "p-maritalStatus",
  "p-ethnicity",
  "p-bloodType",
  "p-ktpAddress",
  "p-ktpProvince",
  "p-ktpCity",
  "p-ktpDistrict",
  "p-ktpVillage",
  "p-domicileAddress",
  "p-domicileProvince",
  "p-domicileCity",
  "p-domicileDistrict",
  "p-domicileVillage",
  "p-phoneNumber",
  "e-positionId",
  "e-joinDate",
  "e-name",
  "e-rel",
  "e-phone",
  "e-address",
  "f-has-children",
  "f-has-siblings",
  "b-bank",
  "b-number",
  "b-holder",
  "ed-level-0",
  "ed-school-0",
]);

// ── W0: error per field & draf antar langkah ─────────────────────────────────────────────────────

/** Pesan error per id field (`p-ktpNumber`, `ed-year-2`, …) untuk langkah yang sedang tampil. */
const FieldErrorsContext = createContext<Record<string, string>>({});

/**
 * UX audit #1 (mode lengkapi, D-046): kolom yang terkunci dulu tampak pudar seperti placeholder. Sekarang nilainya
 * berwarna teks normal di latar abu, dan labelnya diberi ikon gembok. `[disabled]` (atribut), bukan `:disabled`:
 * fieldset yang dinonaktifkan sementara saat menyimpan tidak ikut berubah gaya.
 */
const LockedModeContext = createContext(false);
/** Kolom Data pribadi yang tampil dengan ikon gembok bila terkunci (tanpa KK/kota asal/BPJS, NPWP, foto). */
const PERSONAL_LOCK_KEYS = [
  "fullName",
  "gender",
  "birthPlace",
  "birthDate",
  "ktpNumber",
  "phoneNumber",
  "religion",
  "maritalStatus",
  "ethnicity",
  "bloodType",
  "ktpAddress",
  "ktpVillage",
  "ktpDistrict",
  "ktpCity",
  "ktpProvince",
  "domicileAddress",
  "domicileVillage",
  "domicileDistrict",
  "domicileCity",
  "domicileProvince",
] as const;
const FAMILY_LOCK_KEYS = [
  "name",
  "gender",
  "birthPlace",
  "birthDate",
  "education",
  "occupation",
  "ageAtEntry",
  "workAddress",
  "relationDetail",
] as const;
/**
 * Catatan "kolom bergembok" hanya bila langkah itu menampilkan kolom bergembok (mode lengkapi). Aturan kunci sama
 * dengan langkahnya: `lock()` Pribadi, `locked()` Kontak darurat, rekening terkunci bila nomor ada, baris keluarga
 * (pasangan hanya tampil bila menikah), `lockOf()` pendidikan & riwayat kerja (baris ber-id).
 */
function hasLockedValues(data: MyOnboarding, step: StepKey): boolean {
  const locked = (v: unknown) => lockedIn(data, v) && v !== false;
  switch (step) {
    case "personal":
      return PERSONAL_LOCK_KEYS.some((k) => locked(data.personal[k]));
    case "emergency":
      return Object.values(data.emergency).some(locked);
    case "family":
      return data.family.some(
        (m) =>
          (m.relationship !== "SPOUSE" || data.personal.maritalStatus === "MARRIED") &&
          FAMILY_LOCK_KEYS.some((k) => locked(m[k])),
      );
    case "bank":
      return locked(data.bank.accountNumber);
    case "documents":
      // W2b: SIM & sertifikasi ada di langkah Dokumen.
      return (
        (data.mode === "completion" && data.drivingLicenses.length > 0) ||
        data.trainings.some((t) =>
          [t.trainingField, t.certificateNumber, t.trainingYear].some(locked),
        )
      );
    case "professional":
      return (
        data.educations.some((e) =>
          [e.level, e.schoolName, e.major, e.entryYear, e.graduationYear].some(locked),
        ) ||
        data.workExperiences.some((w) =>
          [w.companyName, w.position, w.startYear, w.endYear].some(locked),
        )
      );
    default:
      return false;
  }
}
/** Tombol "3/6 ▾" (HP) yang ditaruh di kiri footer tiap langkah. */
const StepButtonContext = createContext<ReactNode>(null);
const LOCKED_CONTROLS =
  "[&_:is([data-slot=input],[data-slot=textarea],[data-slot=select-trigger])[disabled]]:bg-muted/70 [&_:is([data-slot=input],[data-slot=textarea],[data-slot=select-trigger])[disabled]]:text-foreground [&_:is([data-slot=input],[data-slot=textarea],[data-slot=select-trigger])[disabled]]:opacity-100";

const DraftContext = createContext<DraftStore | null>(null);

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);

/**
 * Isian langkah disimpan di induk (bukan hanya state komponen langkah) supaya tidak hilang saat pindah
 * langkah tanpa menyimpan. Dibersihkan setelah langkah itu tersimpan.
 */
function useDraft<T>(
  key: string,
  initial: () => T,
  /** ONB-D10: buang isian yang tidak berlaku untuk profil (mis. dari draf pulihan). */
  sanitize?: (value: T) => T,
): [T, (update: T | ((prev: T) => T)) => void, (adopt: (prev: T) => T) => void] {
  const store = useContext(DraftContext);
  const [value, setValue] = useState<T>(() => {
    const stored = store?.read(key);
    if (stored === undefined) return sanitize ? sanitize(initial()) : initial();
    // W2c: draf pulihan dari perangkat tidak memuat NIK/NPWP/no. rekening → diisi dari nilai awal (server).
    const init = initial();
    const merged = (
      isPlainObject(stored) && isPlainObject(init) ? { ...init, ...stored } : stored
    ) as T;
    if (!sanitize) return merged;
    const value = sanitize(merged);
    store?.patch(key, value);
    return value;
  });
  const touched = useRef(false);
  const silent = useRef(false);
  useEffect(() => {
    if (silent.current) {
      silent.current = false;
      return;
    }
    if (touched.current) store?.write(key, value);
  }, [store, key, value]);
  const update = useCallback((next: T | ((prev: T) => T)) => {
    touched.current = true;
    setValue(next);
  }, []);
  /** Ganti nilai dari data server (mis. id baris baru) tanpa menandai langkah "belum disimpan". */
  const adopt = useCallback(
    (fn: (prev: T) => T) =>
      setValue((prev) => {
        const next = fn(prev);
        if (next !== prev) {
          silent.current = true;
          store?.patch(key, next);
        }
        return next;
      }),
    [store, key],
  );
  return [value, update, adopt];
}

/** Nilai isian vs nilai server: kosong = null, angka/teks dibandingkan sebagai teks rapi. */
const norm = (v: unknown) => (v == null ? "" : String(v).trim());
const sameText = (a: unknown, b: unknown) => norm(a) === norm(b);
const sameFields = (row: object, server: object, keys: string[]) =>
  keys.every((k) =>
    sameText((row as Record<string, unknown>)[k], (server as Record<string, unknown>)[k]),
  );
const digits = (v: unknown) =>
  norm(v)
    .replace(/\D/g, "")
    .replace(/^(62|0)/, "");

/** Peringatan bawaan browser bila menutup/memuat ulang halaman dengan isian belum tersimpan. */
function useUnsavedWarning(dirty: ReadonlySet<string>) {
  useEffect(() => {
    if (dirty.size === 0) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      // Browser lama (Safari < 17 dll.) hanya memunculkan dialog bila returnValue diisi.
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
}

/** Data server yang menjadi dasar draf langkah (sidiknya disimpan bersama salinan draf, anti-timpa). */
function serverSlice(data: MyOnboarding, step: string): unknown {
  switch (step) {
    case "personal":
      return data.personal;
    case "emergency":
      return data.emergency;
    case "family":
      return [data.family, data.familySaved];
    case "bank":
      return data.bank;
    case "professional":
      return [data.educations, data.workExperiences];
    case "employment":
      // Tanpa positionOptions: perubahan master data tidak boleh membuang draf calon.
      return [
        data.employment?.positionId,
        data.employment?.joinDate,
        data.employment?.contractEndDate,
      ];
    case "documents":
      return [data.drivingLicenses, data.trainings];
    default:
      return null;
  }
}

/** Hasil pemeriksaan isian langkah di browser: kiriman, atau daftar masalah. */
type Built = { ok: true; body: unknown } | { ok: false; issues: FieldIssue[] };
const autosaveBody = (built: Built) => (built.ok ? built.body : null);

function Field({
  id,
  label,
  children,
  hint,
  group,
  required: requiredProp,
}: {
  id: string;
  label: string;
  children: ReactNode;
  hint?: string | undefined;
  /** Kelompok radio: label hanya menamai grup (tanpa htmlFor, agar klik label tidak memilih opsi). */
  group?: boolean;
  /** Wajib untuk field berindeks (baris keluarga) yang tidak ada di REQUIRED_FIELDS. */
  required?: boolean;
}) {
  const required = requiredProp ?? REQUIRED_FIELDS.has(id);
  const error = useContext(FieldErrorsContext)[id];
  const locked =
    useContext(LockedModeContext) &&
    isValidElement<{ disabled?: unknown }>(children) &&
    children.props.disabled === true;
  const errorId = `${id}-error`;
  const control = isValidElement<Record<string, unknown>>(children)
    ? cloneElement(children, {
        ...(required && !group ? { "aria-required": true } : {}),
        ...(error ? { "aria-invalid": true, "aria-describedby": errorId } : {}),
      })
    : children;
  return (
    <div className="space-y-1.5">
      <Label
        id={group ? `${id}-label` : undefined}
        htmlFor={group ? undefined : id}
        className={cn(required && "after:text-destructive after:-ml-1.5 after:content-['*']")}
      >
        {label}
        {/* Nama aksesibel label tetap; status terkunci terbaca dari kontrol yang nonaktif + catatan langkah. */}
        {locked ? <Lock className="text-muted-foreground order-last size-3.5" aria-hidden /> : null}
      </Label>
      {control}
      {error ? (
        <p id={errorId} className="text-destructive text-xs">
          {error}
        </p>
      ) : hint ? (
        <p className="text-muted-foreground text-xs">{hint}</p>
      ) : null}
    </div>
  );
}

type PathToField = (path: string) => string | null;
interface FieldIssue {
  fieldId: string | null;
  message: string;
}

/** Ringkasan error di atas form; tiap butir memindahkan fokus ke field-nya. */
function ErrorSummary({ issues }: { issues: FieldIssue[] }) {
  if (issues.length === 0) return null;
  return (
    <Alert variant="destructive" role="alert">
      <CircleAlert />
      <AlertDescription>
        <p className="font-medium">Periksa lagi isian berikut:</p>
        <ul className="mt-1 list-disc space-y-0.5 pl-4">
          {issues.map((issue) => (
            <li key={`${issue.fieldId ?? ""}:${issue.message}`}>
              {issue.fieldId ? (
                <button
                  type="button"
                  className="text-left underline underline-offset-2"
                  onClick={() => document.getElementById(issue.fieldId as string)?.focus()}
                >
                  {issue.message}
                </button>
              ) : (
                issue.message
              )}
            </li>
          ))}
        </ul>
      </AlertDescription>
    </Alert>
  );
}

function issuesOf(error: unknown, toField: PathToField): FieldIssue[] {
  if (!(error instanceof ApiError) || !error.details?.length) return [];
  return error.details.flatMap((d) => {
    const detail = d as { path?: unknown; message?: unknown };
    if (typeof detail.message !== "string") return [];
    const path = typeof detail.path === "string" ? detail.path : "";
    return [{ fieldId: path ? toField(path) : null, message: detail.message }];
  });
}

function useSection(section: WizardSaveSection, onDone: () => void, toField: PathToField) {
  const save = useSaveOnboardingSection();
  const drafts = useContext(DraftContext);
  const autosave = useContext(AutosaveContext);
  // SIM & sertifikasi (W2b) tinggal di langkah Dokumen.
  const step = section === "credentials" ? "documents" : section;
  const [issues, setIssues] = useState<FieldIssue[]>([]);
  const errors = useMemo(
    () =>
      Object.fromEntries(
        issues.flatMap((i) => (i.fieldId ? [[i.fieldId, i.message] as const] : [])),
      ),
    [issues],
  );
  const show = (next: FieldIssue[]) => {
    const seen = new Set<string>();
    setIssues(
      next.filter((i) => {
        const key = `${i.fieldId ?? ""}:${i.message}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      }),
    );
    const first = next.find((i) => i.fieldId)?.fieldId;
    if (first) requestAnimationFrame(() => document.getElementById(first)?.focus());
  };
  return {
    pending: save.isPending,
    errors,
    issues,
    /** Error yang ditemukan di browser sebelum dikirim (format tahun, wajib isi). */
    fail: show,
    /** `onSaved`: tetap di langkah ini setelah tersimpan (mis. supaya berkas bisa diunggah, W2b). */
    submit: async (body: unknown, options: { onSaved?: () => void } = {}) => {
      try {
        const run = () => save.mutateAsync({ section, body });
        // W2c: diantrikan di belakang simpan otomatis langkah ini (yang terakhir dikirim = yang tersimpan).
        await (autosave ? autosave.exclusive(step, run) : run());
        setIssues([]);
        drafts?.clearStep(step);
        toast.success("Draf tersimpan.");
        (options.onSaved ?? onDone)();
      } catch (error) {
        const next = issuesOf(error, toField);
        if (next.length > 0) show(next);
        else {
          // Error tanpa rincian per field: tanda merah lama sudah tidak berlaku.
          setIssues([]);
          toast.error(errorMessage(error));
        }
      }
    },
  };
}

const byMap =
  (prefix: string, names: Record<string, string> = {}): PathToField =>
  (path) =>
    names[path] ?? (path.includes(".") ? null : `${prefix}${path}`);

const YEAR = /^\d{4}$/;

/** Baris berulang: path API `educations.2.graduationYear` → id field baris tampilan ke-`rows[2]`. */
const rowPath =
  (list: string, rows: number[], fields: Record<string, string>, fallback: string): PathToField =>
  (path) => {
    const m = new RegExp(`^${list}\\.(\\d+)(?:\\.(\\w+))?`).exec(path);
    if (!m) return null;
    const row = rows[Number(m[1])];
    if (row === undefined) return null;
    return `${fields[m[2] ?? ""] ?? fallback}-${row}`;
  };

function StepActions({
  onBack,
  pending,
  label = "Simpan & lanjut",
}: {
  onBack?: (() => void) | undefined;
  pending: boolean;
  label?: string;
}) {
  const stepButton = useContext(StepButtonContext);
  return (
    <div className="-mx-5 mt-2 flex items-center justify-between gap-2 border-t px-5 pt-4 sm:-mx-6 sm:px-6">
      <div className="flex items-center gap-1">
        {stepButton}
        {onBack ? (
          <Button type="button" variant="ghost" onClick={onBack}>
            Kembali
          </Button>
        ) : null}
      </div>
      <Button type="submit" variant="brand" disabled={pending}>
        {pending ? "Menyimpan…" : label}
      </Button>
    </div>
  );
}

const nn = (v: string) => (v.trim() === "" ? null : v.trim());

// ── Langkah 1: data pribadi ────────────────────────────────────────────────────────────────────

/**
 * Golongan darah sebagai dropdown (permintaan pengguna 2026-12-08, ganti radio + "Lainnya"). Nilai yang disimpan
 * tetap aturan lama (`BLOOD_TYPE_PATTERN`: "A", "A+", "A-"; "Belum tahu" = `BLOOD_TYPE_UNKNOWN`); label pakai minus "−".
 */
const BLOOD_TYPE_OPTIONS = [
  ...["A", "B", "AB", "O"].flatMap((g) => [
    { value: g, label: g },
    { value: `${g}+`, label: `${g}+` },
    { value: `${g}-`, label: `${g}\u2212` },
  ]),
  { value: BLOOD_TYPE_UNKNOWN, label: "Belum tahu" },
];
/** Nilai lama (huruf kecil, minus Unicode/en dash dari HP) tetap terpilih; nilai di luar daftar → kosong. */
const bloodSelectValue = (raw: string) => {
  const v = raw
    .toUpperCase()
    .replace(/\s+/g, "")
    .replace(/[\u2212\u2013\u2014]/g, "-");
  return BLOOD_TYPE_OPTIONS.some((o) => o.value === v) ? v : "";
};
const isRealDate = (iso: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false;
  const date = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === iso;
};
const WILAYAH_KEYS = ["Province", "City", "District", "Village"] as const;
type AddressPrefix = "ktp" | "domicile";
type WilayahKey = `${AddressPrefix}${(typeof WILAYAH_KEYS)[number]}`;
const wilayahKeys = (prefix: AddressPrefix) =>
  WILAYAH_KEYS.map((k) => `${prefix}${k}` as WilayahKey);

/** Tanggal lahir 3 kotak (tgl/bln/thn, pola GOV.UK): lebih mudah di HP daripada kalender. */
/** "1990-03-05" atau teks mentah "1990-3-" → isi tiga kotak (tanpa nol di depan). */
const partsOf = (iso: string) => {
  const [y = "", m = "", d = ""] = iso.split("-");
  return { d: d.replace(/^0/, ""), m: m.replace(/^0/, ""), y };
};

function DateParts({
  id,
  value,
  disabled,
  onChange,
  ...aria
}: {
  id: string;
  value: string;
  disabled?: boolean;
  onChange: (iso: string) => void;
  "aria-invalid"?: boolean;
  "aria-describedby"?: string;
}) {
  const [parts, setParts] = useState(() => partsOf(value));
  // Nilai berubah dari luar (draf dipulihkan, data dimuat ulang) → kotak ikut; ketikan sendiri tidak di-reset.
  const emitted = useRef(value);
  useEffect(() => {
    if (value !== emitted.current) {
      emitted.current = value;
      setParts(partsOf(value));
    }
  }, [value]);
  const update = (patch: Partial<typeof parts>) => {
    const next = { ...parts, ...patch };
    setParts(next);
    const filled = next.d && next.m && next.y.length === 4;
    // Lengkap → ISO; sebagian → teks mentah "y-m-d" (tetap tersimpan di draf, ditolak saat simpan).
    const iso = filled
      ? `${next.y}-${next.m.padStart(2, "0")}-${next.d.padStart(2, "0")}`
      : next.d || next.m || next.y
        ? `${next.y}-${next.m}-${next.d}`
        : "";
    emitted.current = iso;
    onChange(iso);
  };
  const box = (key: keyof typeof parts, label: string, max: number, className: string) => (
    <div className="flex min-w-0 flex-col gap-1">
      <span className="text-muted-foreground block text-xs">{label}</span>
      <Input
        id={key === "d" ? id : `${id}-${key}`}
        aria-label={`Tanggal lahir: ${label.toLowerCase()}`}
        inputMode="numeric"
        maxLength={max}
        className={className}
        value={parts[key]}
        disabled={disabled}
        onChange={(e) => update({ [key]: e.target.value.replace(/\D/g, "") })}
        {...aria}
      />
    </div>
  );
  return (
    // Selebar kolom (permintaan pengguna 2026-12-08): tgl : bln : thn ≈ 1 : 1 : 1,5, tepi kanan sejajar input lain.
    <div className="grid grid-cols-[1fr_1fr_1.5fr] gap-2">
      {box("d", "Tanggal", 2, "")}
      {box("m", "Bulan", 2, "")}
      {box("y", "Tahun", 4, "")}
    </div>
  );
}

function PersonalStep({ data, onDone }: { data: MyOnboarding; onDone: () => void }) {
  const p = data.personal;
  const profile = ONBOARDING_PROFILES[data.profile];
  const includes = (field: keyof typeof p) => profileAsks(profile, field);
  const sameInitially =
    Boolean(p.domicileAddress) &&
    p.domicileAddress === p.ktpAddress &&
    WILAYAH_KEYS.every((k) => p[`domicile${k}`] === p[`ktp${k}`]);
  const [v, setV] = useDraft(
    "personal",
    () => ({
      fullName: p.fullName,
      gender: p.gender ?? "",
      birthPlace: p.birthPlace ?? "",
      birthDate: p.birthDate ?? "",
      ktpNumber: p.ktpNumber ?? "",
      religion: p.religion ?? "",
      maritalStatus: p.maritalStatus ?? "",
      ethnicity: p.ethnicity ?? "",
      bloodType: p.bloodType ?? "",
      ktpAddress: p.ktpAddress ?? "",
      ktpProvince: p.ktpProvince ?? "",
      ktpCity: p.ktpCity ?? "",
      ktpDistrict: p.ktpDistrict ?? "",
      ktpVillage: p.ktpVillage ?? "",
      sameAsKtp: sameInitially,
      domicileAddress: p.domicileAddress ?? "",
      domicileProvince: p.domicileProvince ?? "",
      domicileCity: p.domicileCity ?? "",
      domicileDistrict: p.domicileDistrict ?? "",
      domicileVillage: p.domicileVillage ?? "",
      phoneNumber: p.phoneNumber ?? "",
      npwpNumber: p.npwpNumber ?? "",
      npwpAbsent: p.npwpAbsent,
    }),
    (current) => ({
      ...current,
      ...(!includes("religion") ? { religion: "" } : {}),
      ...(!includes("maritalStatus") ? { maritalStatus: "" } : {}),
      ...(!includes("ethnicity") ? { ethnicity: "" } : {}),
      ...(!includes("bloodType") ? { bloodType: "" } : {}),
      ...(!profile.taxIds ? { npwpNumber: "", npwpAbsent: false } : {}),
    }),
  );
  const { submit, pending, errors, issues, fail } = useSection("personal", onDone, (path) =>
    // "Sama dengan KTP": field domisili tidak tampil → error-nya ditampilkan di dekat centang (pesannya
    // menyebut domisili, mis. "Sudah terisi; koreksi lewat HR."), bukan di field KTP.
    v.sameAsKtp && path.startsWith("domicile") ? "p-sameAsKtp" : byMap("p-")(path),
  );
  const set = (key: keyof typeof v) => (value: string | boolean) =>
    setV((s) => ({ ...s, [key]: value }));
  const lock = (key: keyof typeof p) => lockedIn(data, p[key]) && p[key] !== false;
  const domicileLocked = ["domicileAddress", ...wilayahKeys("domicile")].some((k) =>
    lock(k as keyof typeof p),
  );
  const text = (
    key: keyof typeof v & keyof typeof p,
    label: string,
    props: React.ComponentProps<typeof Input> = {},
    hint?: string,
  ) => (
    <Field id={`p-${key}`} label={label} hint={hint}>
      <Input
        id={`p-${key}`}
        value={String(v[key] ?? "")}
        disabled={lock(key)}
        onChange={(e) => set(key)(e.target.value)}
        {...props}
      />
    </Field>
  );
  const wilayah = (prefix: AddressPrefix) => (
    <WilayahFields
      idPrefix={`p-${prefix}`}
      labelSuffix={prefix === "ktp" ? " (KTP)" : " (domisili)"}
      value={{
        province: v[`${prefix}Province`],
        city: v[`${prefix}City`],
        district: v[`${prefix}District`],
        village: v[`${prefix}Village`],
      }}
      onChange={(next) =>
        setV((s) => ({
          ...s,
          [`${prefix}Province`]: next.province,
          [`${prefix}City`]: next.city,
          [`${prefix}District`]: next.district,
          [`${prefix}Village`]: next.village,
        }))
      }
      locked={{
        province: lock(`${prefix}Province`),
        city: lock(`${prefix}City`),
        district: lock(`${prefix}District`),
        village: lock(`${prefix}Village`),
      }}
      field={(id, label, control) => (
        <Field id={id} label={label}>
          {control}
        </Field>
      )}
    />
  );
  /** Nilai gol. darah tersimpan (tidak terkunci) yang tidak ada di 13 pilihan dan belum dipilih ulang. */
  const bloodUnknown =
    !lock("bloodType") && v.bloodType.trim() !== "" && bloodSelectValue(v.bloodType) === "";
  const SENSITIVE =
    "Suku & golongan darah adalah data sensitif: hanya HR berwenang yang bisa melihatnya. Dipakai untuk keadaan darurat medis dan pendataan karyawan.";
  const build = (): Built => {
    if (v.birthDate && !isRealDate(v.birthDate))
      return {
        ok: false,
        issues: [
          {
            fieldId: "p-birthDate",
            message: "Tanggal lahir belum lengkap atau tidak ada (mis. 31/2). Tahun 4 digit.",
          },
        ],
      };
    const domicile = v.sameAsKtp
      ? {
          domicileAddress: nn(v.ktpAddress),
          ...Object.fromEntries(WILAYAH_KEYS.map((k) => [`domicile${k}`, nn(v[`ktp${k}`])])),
        }
      : {
          domicileAddress: nn(v.domicileAddress),
          ...Object.fromEntries(WILAYAH_KEYS.map((k) => [`domicile${k}`, nn(v[`domicile${k}`])])),
        };
    // No. KK, kota asal, BPJS tidak ditanyakan lagi (G2, ikut Form ACP) → tidak dikirim = tidak disentuh.
    return {
      ok: true,
      body: {
        fullName: nn(v.fullName) ?? undefined,
        gender: v.gender || null,
        birthPlace: nn(v.birthPlace),
        birthDate: v.birthDate || null,
        ktpNumber: nn(v.ktpNumber),
        ...(includes("religion") ? { religion: v.religion || null } : {}),
        ...(includes("maritalStatus") ? { maritalStatus: v.maritalStatus || null } : {}),
        ...(includes("ethnicity") ? { ethnicity: nn(v.ethnicity) } : {}),
        // Nilai lama di luar 13 pilihan tampil "Pilih" → tidak dikirim ulang diam-diam (kecuali terkunci).
        // Nilai lama di luar 13 pilihan yang belum dipilih ulang: tidak dikirim (tidak disentuh), bukan dihapus.
        ...(includes("bloodType")
          ? {
              bloodType: lock("bloodType")
                ? nn(v.bloodType)
                : bloodUnknown
                  ? undefined
                  : nn(bloodSelectValue(v.bloodType)),
            }
          : {}),
        ktpAddress: nn(v.ktpAddress),
        ...Object.fromEntries(WILAYAH_KEYS.map((k) => [`ktp${k}`, nn(v[`ktp${k}`])])),
        ...domicile,
        phoneNumber: nn(v.phoneNumber),
        ...(profile.taxIds ? { npwpNumber: nn(v.npwpNumber), npwpAbsent: v.npwpAbsent } : {}),
      },
    };
  };
  // W2c: status kawin yang berubah dari "Kawin" tidak dikirim otomatis (server menghapus data suami/istri);
  // ditahan sampai Simpan manual, langkah tetap "belum disimpan". Isian lain di langkah ini tetap otomatis.
  const holdMarital = () =>
    includes("maritalStatus") && p.maritalStatus === "MARRIED" && v.maritalStatus !== "MARRIED";
  useAutosaveTarget(
    "personal",
    "personal",
    () => {
      const body = autosaveBody(build());
      if (!body || !holdMarital()) return body;
      const { maritalStatus: _held, ...rest } = body as Record<string, unknown>;
      return rest;
    },
    holdMarital,
  );
  return (
    <FieldErrorsContext.Provider value={errors}>
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          const built = build();
          if (!built.ok) return fail(built.issues);
          void submit(built.body);
        }}
      >
        <fieldset disabled={pending} className="space-y-6 min-w-0">
          <ErrorSummary issues={issues} />
          {/* UX audit #11: foto + keterangan sebaris (HP: bertumpuk di tengah). */}
          <div className="flex flex-col items-center gap-3 rounded-lg border p-4 text-center sm:flex-row sm:gap-5 sm:text-left">
            <EmployeePhotoControl
              employeeId={data.employeeId}
              name={data.personal.fullName}
              photoUrl={data.photoUrl}
              canEdit={!lockedIn(data, data.photoUrl)}
            />
            <div className="space-y-1">
              <p className="after:text-destructive text-sm font-medium after:ml-0.5 after:content-['*']">
                Foto profil
              </p>
              <p className="text-muted-foreground text-xs">
                Rasio 3:4, berlatar polos, memakai kemeja putih atau seragam.
                {lockedIn(data, data.photoUrl) ? null : " Tekan ikon kamera untuk mengunggah."}
              </p>
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            {text("fullName", "Nama lengkap (sesuai KTP)", { autoComplete: "name" })}
            <Field id="p-gender" label="Jenis kelamin" group>
              <ChoiceRadios
                id="p-gender"
                value={v.gender}
                disabled={lock("gender")}
                onChange={set("gender")}
                options={GENDER_OPTIONS}
              />
            </Field>
            {text("birthPlace", "Tempat lahir")}
            <Field id="p-birthDate" label="Tanggal lahir">
              <DateParts
                id="p-birthDate"
                value={v.birthDate}
                disabled={lock("birthDate")}
                onChange={set("birthDate")}
              />
            </Field>
            {text(
              "ktpNumber",
              "NIK KTP (16 digit)",
              { inputMode: "numeric", maxLength: 16 },
              "Sesuai KTP, 16 angka tanpa spasi.",
            )}
            {text("phoneNumber", "No. HP", {
              inputMode: "tel",
              autoComplete: "tel",
              placeholder: "08…",
            })}
            {includes("religion") ? (
              <Field id="p-religion" label="Agama">
                <FormSelect
                  id="p-religion"
                  value={v.religion}
                  onChange={set("religion")}
                  disabled={lock("religion")}
                  placeholder="Pilih"
                  options={RELIGIONS.map((r) => ({ value: r, label: RELIGION_LABELS[r] }))}
                />
              </Field>
            ) : null}
            {includes("maritalStatus") ? (
              <Field id="p-maritalStatus" label="Status perkawinan">
                <FormSelect
                  id="p-maritalStatus"
                  value={v.maritalStatus}
                  onChange={set("maritalStatus")}
                  disabled={lock("maritalStatus")}
                  placeholder="Pilih"
                  options={MARITAL_STATUSES.map((m) => ({
                    value: m,
                    label: MARITAL_STATUS_LABELS[m],
                  }))}
                />
              </Field>
            ) : null}
            {includes("ethnicity")
              ? text("ethnicity", "Suku", { maxLength: 50, placeholder: "mis. Jawa" })
              : null}
            {includes("bloodType") ? (
              <Field
                id="p-bloodType"
                label="Golongan darah"
                hint={
                  bloodUnknown
                    ? `Nilai tersimpan "${v.bloodType}" tidak dikenali; pilih ulang. ${SENSITIVE}`
                    : SENSITIVE
                }
              >
                {lock("bloodType") && bloodSelectValue(v.bloodType) === "" ? (
                  // Terkunci tetapi di luar daftar (data lama): tampil apa adanya, bukan "Pilih" kosong.
                  <Input id="p-bloodType" value={v.bloodType} disabled />
                ) : (
                  <FormSelect
                    id="p-bloodType"
                    value={bloodSelectValue(v.bloodType)}
                    onChange={set("bloodType")}
                    disabled={lock("bloodType")}
                    placeholder="Pilih"
                    options={BLOOD_TYPE_OPTIONS}
                  />
                )}
              </Field>
            ) : null}
          </div>

          <div className="space-y-4">
            <h3 className="text-sm font-semibold">Alamat sesuai KTP</h3>
            <Field id="p-ktpAddress" label="Jalan, nomor rumah, RT/RW (KTP)">
              <Textarea
                id="p-ktpAddress"
                rows={2}
                value={v.ktpAddress}
                disabled={lock("ktpAddress")}
                onChange={(e) => set("ktpAddress")(e.target.value)}
              />
            </Field>
            {wilayah("ktp")}
          </div>

          <div className="space-y-4">
            <h3 className="text-sm font-semibold">Alamat domisili (tempat tinggal sekarang)</h3>
            <label className="flex items-center gap-2 text-sm">
              <input
                id="p-sameAsKtp"
                type="checkbox"
                className="accent-brand size-4"
                checked={v.sameAsKtp}
                disabled={domicileLocked}
                aria-invalid={errors["p-sameAsKtp"] ? true : undefined}
                aria-describedby={errors["p-sameAsKtp"] ? "p-sameAsKtp-error" : undefined}
                onChange={(e) => set("sameAsKtp")(e.target.checked)}
              />
              Sama dengan alamat KTP
            </label>
            {errors["p-sameAsKtp"] ? (
              <p id="p-sameAsKtp-error" className="text-destructive text-xs">
                Alamat domisili: {errors["p-sameAsKtp"]}
              </p>
            ) : null}
            {v.sameAsKtp ? null : (
              <>
                <Field id="p-domicileAddress" label="Jalan, nomor rumah, RT/RW (domisili)">
                  <Textarea
                    id="p-domicileAddress"
                    rows={2}
                    value={v.domicileAddress}
                    disabled={lock("domicileAddress")}
                    onChange={(e) => set("domicileAddress")(e.target.value)}
                  />
                </Field>
                {wilayah("domicile")}
              </>
            )}
          </div>

          {profile.taxIds ? (
            <Field id="p-npwpNumber" label="NPWP">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <Input
                  id="p-npwpNumber"
                  inputMode="numeric"
                  value={v.npwpNumber}
                  disabled={v.npwpAbsent || lock("npwpNumber") || lock("npwpAbsent")}
                  onChange={(e) => set("npwpNumber")(e.target.value)}
                />
                <label className="flex shrink-0 items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="accent-brand size-4"
                    aria-label="NPWP: belum punya"
                    checked={v.npwpAbsent}
                    disabled={lock("npwpNumber") || lock("npwpAbsent")}
                    onChange={(e) =>
                      setV((s) => ({
                        ...s,
                        npwpAbsent: e.target.checked,
                        npwpNumber: e.target.checked ? "" : s.npwpNumber,
                      }))
                    }
                  />
                  Belum punya
                </label>
              </div>
            </Field>
          ) : null}
          <StepActions pending={pending} />
        </fieldset>
      </form>
    </FieldErrorsContext.Provider>
  );
}

/** Pilihan ≤ 5 sebagai radio (aturan UX W1). Id dipasang di grup (fokus dari ringkasan error); nama dari `<Field group>`. */
function ChoiceRadios({
  id,
  value,
  options,
  disabled,
  onChange,
  ...aria
}: {
  id: string;
  value: string;
  options: readonly { value: string; label: string }[];
  disabled?: boolean;
  onChange: (value: string) => void;
  "aria-invalid"?: boolean;
  "aria-describedby"?: string;
}) {
  return (
    <div
      role="radiogroup"
      id={id}
      tabIndex={-1}
      aria-labelledby={`${id}-label`}
      // Selebar kolom: ≤ 3 pilihan sebaris sama lebar; lebih banyak → 2 kolom (HP) / 3 kolom.
      className={cn(
        "grid gap-2",
        options.length <= 3 ? "auto-cols-fr grid-flow-col" : "grid-cols-2 sm:grid-cols-3",
      )}
      {...aria}
    >
      {options.map((option) => (
        <label
          key={option.value}
          className={cn(
            "flex min-h-9 cursor-pointer items-center gap-2 rounded-md border px-3 text-sm",
            value === option.value && "border-brand bg-brand/5",
            // Terkunci: pilihan tersimpan tetap jelas terbaca; yang tidak dipilih dipudarkan.
            disabled && "cursor-not-allowed",
            disabled && value !== option.value && "opacity-50",
          )}
        >
          <input
            type="radio"
            name={id}
            className="accent-brand size-4"
            value={option.value}
            checked={value === option.value}
            disabled={disabled}
            onChange={() => onChange(option.value)}
          />
          {option.label}
        </label>
      ))}
    </div>
  );
}

// ── Langkah 2–4 ─────────────────────────────────────────────────────────────────────────────────

/** Hubungan kontak darurat (W1b): pilihan umum + "Lainnya" (teks bebas). Disimpan sebagai teks apa adanya. */
const EMERGENCY_RELATIONSHIPS = [
  "Ayah",
  "Ibu",
  "Suami",
  "Istri",
  "Anak",
  "Saudara kandung",
  "Kerabat",
  "Teman",
] as const;
const OTHER = "__other__";

/** Pilih dari daftar + "Lainnya" → kotak teks. Nilai lama di luar daftar tampil sebagai "Lainnya" + teksnya. */
function SelectOrOther({
  id,
  value,
  options,
  disabled,
  otherLabel,
  maxLength = 50,
  onChange,
  ...aria
}: {
  id: string;
  value: string;
  options: readonly string[];
  disabled?: boolean;
  otherLabel: string;
  maxLength?: number;
  onChange: (value: string) => void;
  "aria-invalid"?: boolean;
  "aria-describedby"?: string;
  "aria-required"?: boolean;
}) {
  const [other, setOther] = useState(value !== "" && !options.includes(value));
  return (
    <div className="space-y-2">
      <FormSelect
        id={id}
        value={other ? OTHER : value}
        disabled={disabled}
        placeholder="Pilih"
        onChange={(next) => {
          setOther(next === OTHER);
          onChange(next === OTHER ? "" : next);
        }}
        options={[
          ...options.map((o) => ({ value: o, label: o })),
          { value: OTHER, label: "Lainnya" },
        ]}
        invalid={aria["aria-invalid"]}
        aria-describedby={aria["aria-describedby"]}
        aria-required={aria["aria-required"]}
      />
      {other ? (
        <Input
          aria-label={otherLabel}
          maxLength={maxLength}
          value={value}
          disabled={disabled}
          aria-invalid={aria["aria-invalid"]}
          aria-required={aria["aria-required"]}
          aria-describedby={aria["aria-describedby"]}
          onChange={(e) => onChange(e.target.value)}
        />
      ) : null}
    </div>
  );
}

function EmergencyStep({
  data,
  onDone,
  onBack,
}: {
  data: MyOnboarding;
  onDone: () => void;
  onBack: () => void;
}) {
  const e = data.emergency;
  const profile = ONBOARDING_PROFILES[data.profile];
  const [v, setV] = useDraft(
    "emergency",
    () => ({
      name: e.name ?? "",
      relationship: e.relationship ?? "",
      phone: e.phone ?? "",
      address: e.address ?? "",
      contact2Name: e.contact2Name ?? "",
      contact2Relationship: e.contact2Relationship ?? "",
      contact2Phone: e.contact2Phone ?? "",
      contact2Address: e.contact2Address ?? "",
    }),
    (current) =>
      profile.emergencyDetail
        ? current
        : {
            ...current,
            address: "",
            contact2Name: "",
            contact2Relationship: "",
            contact2Phone: "",
            contact2Address: "",
          },
  );
  const hasSecond = Boolean(
    e.contact2Name || e.contact2Relationship || e.contact2Phone || e.contact2Address,
  );
  const [second, setSecond] = useState(
    hasSecond ||
      Boolean(v.contact2Name || v.contact2Phone || v.contact2Relationship || v.contact2Address),
  );
  const { submit, pending, errors, issues } = useSection(
    "emergency",
    onDone,
    byMap("e-", {
      name: "e-name",
      relationship: "e-rel",
      phone: "e-phone",
      address: "e-address",
      contact2Name: "e-name2",
      contact2Relationship: "e-rel2",
      contact2Phone: "e-phone2",
      contact2Address: "e-address2",
    }),
  );
  type Key = keyof typeof v;
  const locked = (key: Key) => lockedIn(data, e[key]);
  const set = (key: Key) => (value: string) => setV({ ...v, [key]: value });
  const body = () => ({
    name: nn(v.name),
    relationship: nn(v.relationship),
    phone: nn(v.phone),
    ...(profile.emergencyDetail ? { address: nn(v.address) } : {}),
    // Kontak 2 opsional: blok ditutup tanpa data lama → tidak dikirim (tidak disentuh).
    ...(profile.emergencyDetail && (second || hasSecond)
      ? {
          contact2Name: nn(v.contact2Name),
          contact2Relationship: nn(v.contact2Relationship),
          contact2Phone: nn(v.contact2Phone),
          contact2Address: nn(v.contact2Address),
        }
      : {}),
  });
  useAutosaveTarget("emergency", "emergency", body);
  const contact = (n: "" | "2") => {
    const nameKey = n ? "contact2Name" : "name";
    const relKey = n ? "contact2Relationship" : "relationship";
    const phoneKey = n ? "contact2Phone" : "phone";
    const addressKey = n ? "contact2Address" : "address";
    return (
      <div className="grid gap-4 sm:grid-cols-3">
        <Field id={`e-name${n}`} label="Nama">
          <Input
            id={`e-name${n}`}
            value={v[nameKey]}
            disabled={locked(nameKey)}
            onChange={(x) => set(nameKey)(x.target.value)}
          />
        </Field>
        <Field id={`e-rel${n}`} label="Hubungan">
          <SelectOrOther
            id={`e-rel${n}`}
            value={v[relKey]}
            options={EMERGENCY_RELATIONSHIPS}
            disabled={locked(relKey)}
            otherLabel={`Hubungan lainnya${n ? " (kontak 2)" : ""}`}
            onChange={set(relKey)}
          />
        </Field>
        <Field id={`e-phone${n}`} label="No. HP">
          <Input
            id={`e-phone${n}`}
            inputMode="tel"
            placeholder="08…"
            value={v[phoneKey]}
            disabled={locked(phoneKey)}
            onChange={(x) => set(phoneKey)(x.target.value)}
          />
        </Field>
        {profile.emergencyDetail ? (
          <div className="sm:col-span-3">
            <Field id={`e-address${n}`} label="Alamat lengkap">
              <Textarea
                id={`e-address${n}`}
                rows={2}
                value={v[addressKey]}
                disabled={locked(addressKey)}
                onChange={(x) => set(addressKey)(x.target.value)}
              />
            </Field>
          </div>
        ) : null}
      </div>
    );
  };
  return (
    <FieldErrorsContext.Provider value={errors}>
      <form
        noValidate
        onSubmit={(ev) => {
          ev.preventDefault();
          void submit(body());
        }}
      >
        <fieldset disabled={pending} className="space-y-5 min-w-0">
          <ErrorSummary issues={issues} />
          <section className="space-y-3">
            <h2 className="font-medium">Kontak darurat 1</h2>
            {contact("")}
          </section>
          {profile.emergencyDetail && second ? (
            <section className="space-y-3">
              <h2 className="font-medium">Kontak darurat 2 (opsional)</h2>
              {contact("2")}
            </section>
          ) : profile.emergencyDetail ? (
            <Button type="button" variant="outline" onClick={() => setSecond(true)}>
              <Plus /> Tambah kontak darurat ke-2 (opsional)
            </Button>
          ) : null}
          <StepActions pending={pending} onBack={onBack} />
        </fieldset>
      </form>
    </FieldErrorsContext.Provider>
  );
}

/** Mode lengkapi (W0): baris lama tetap; kolom yang sudah terisi dikunci, yang kosong boleh diisi. */
const filledIn = (value: unknown) => value !== null && value !== undefined && value !== "";

type FamilyField =
  | "name"
  | "gender"
  | "birthPlace"
  | "birthDate"
  | "education"
  | "occupation"
  | "ageAtEntry"
  | "workAddress"
  | "relationDetail"
  | "isDeceased";
const FAMILY_FIELD_IDS: Record<FamilyField, string> = {
  name: "f-name",
  gender: "f-gender",
  birthPlace: "f-bplace",
  birthDate: "f-birth",
  education: "f-edu",
  occupation: "f-job",
  ageAtEntry: "f-age",
  workAddress: "f-work",
  relationDetail: "f-rel",
  isDeceased: "f-dead",
};
type FamilyRow = {
  uid: string;
  id: string | undefined;
  relationship: string;
  phoneNumber: string;
  name: string;
  gender: string;
  birthPlace: string;
  birthDate: string;
  education: string;
  occupation: string;
  ageAtEntry: string;
  workAddress: string;
  relationDetail: string;
  isDeceased: boolean;
  locked: Partial<Record<FamilyField, boolean>>;
};
const emptyFamilyRow = (relationship: string): FamilyRow => ({
  uid: crypto.randomUUID(),
  id: undefined,
  relationship,
  phoneNumber: "",
  name: "",
  gender: "",
  birthPlace: "",
  birthDate: "",
  education: "",
  occupation: "",
  ageAtEntry: "",
  workAddress: "",
  relationDetail: "",
  isDeceased: false,
  locked: {},
});
/** Kolom wajib kirim per hubungan (sama dengan `onboardingCompleteness` stage submit, ONB-D5). */
const FAMILY_REQUIRED: Record<string, FamilyField[]> = {
  FATHER: ["ageAtEntry", "education", "occupation"],
  MOTHER: ["ageAtEntry", "education", "occupation"],
  SPOUSE: ["gender", "birthPlace", "birthDate", "occupation"],
  CHILD: ["gender", "birthPlace", "birthDate", "education"],
  SIBLING: ["relationDetail", "ageAtEntry", "education", "occupation"],
};

/** Baris tanpa id yang belum diisi apa pun (mis. kartu ayah/ibu otomatis) tidak dikirim. */
const blankRow = (r: FamilyRow) =>
  !r.id &&
  ![
    r.name,
    r.gender,
    r.birthPlace,
    r.birthDate,
    r.education,
    r.occupation,
    r.ageAtEntry,
    r.workAddress,
    r.relationDetail,
  ].some((x) => x.trim()) &&
  !r.isDeceased;

/**
 * W1b (ONB-D5, G4/G7): keluarga bersyarat seperti Form ACP — pasangan bila menikah, "Punya anak?" terpisah dari
 * status, ayah & ibu selalu (boleh "sudah meninggal"), "Punya saudara kandung?". Jawaban ya/belum tidak disimpan
 * (B1): diturunkan dari ada-tidaknya baris. Pasangan tidak dikirim bila status bukan menikah (calon: terhapus;
 * mode lengkapi: baris lama tetap). Baris hubungan "Lainnya" dikirim apa adanya supaya tidak terhapus.
 */
function FamilyStep({
  data,
  onDone,
  onBack,
}: {
  data: MyOnboarding;
  onDone: () => void;
  onBack: () => void;
}) {
  const completion = data.mode === "completion";
  const married = data.personal.maritalStatus === "MARRIED";
  const [rows, setRows, adoptRows] = useDraft("family.members", () => {
    const list: FamilyRow[] = data.family.map((m) => {
      const lock = (value: unknown) => completion && Boolean(m.id) && filledIn(value);
      return {
        uid: crypto.randomUUID(),
        id: m.id,
        relationship: m.relationship,
        phoneNumber: m.phoneNumber ?? "",
        name: m.name,
        gender: m.gender ?? "",
        birthPlace: m.birthPlace ?? "",
        birthDate: m.birthDate ?? "",
        education: m.education ?? "",
        occupation: m.occupation ?? "",
        ageAtEntry: m.ageAtEntry == null ? "" : String(m.ageAtEntry),
        workAddress: m.workAddress ?? "",
        relationDetail: m.relationDetail ?? "",
        isDeceased: m.isDeceased,
        locked: {
          name: lock(m.name),
          gender: lock(m.gender),
          birthPlace: lock(m.birthPlace),
          birthDate: lock(m.birthDate),
          education: lock(m.education),
          occupation: lock(m.occupation),
          ageAtEntry: lock(m.ageAtEntry),
          workAddress: lock(m.workAddress),
          relationDetail: lock(m.relationDetail),
          // "Belum meninggal" (false) dianggap kosong: boleh dicentang di mode lengkapi.
          isDeceased: completion && Boolean(m.id) && m.isDeceased,
        },
      };
    });
    if (married && !list.some((r) => r.relationship === "SPOUSE"))
      list.unshift(emptyFamilyRow("SPOUSE"));
    for (const parent of ["FATHER", "MOTHER"])
      if (!list.some((r) => r.relationship === parent)) list.push(emptyFamilyRow(parent));
    return list;
  });
  useEffect(
    () =>
      adoptRows((list) =>
        adoptIds(
          list,
          data.family,
          (r, m) =>
            sameFields(r, m, [
              "relationship",
              "name",
              "gender",
              "birthPlace",
              "birthDate",
              "education",
              "occupation",
              "ageAtEntry",
              "workAddress",
              "relationDetail",
              "isDeceased",
            ]) && digits(r.phoneNumber) === digits(m.phoneNumber),
          (r, m) => r.relationship === m.relationship && sameText(r.name, m.name),
        ),
      ),
    [data.family, adoptRows],
  );
  const has = (relationship: string) => data.family.some((m) => m.relationship === relationship);
  // B1: jawaban tidak disimpan. Urutan isian awal: draf antar langkah (useDraft) → "Ya" bila ada barisnya →
  // "Belum" bila langkah Keluarga pernah disimpan (familySaved, turunan audit) → kosong (wajib dijawab).
  const initialAnswer = (relationship: string): "" | "yes" | "no" =>
    has(relationship) ? "yes" : data.familySaved ? "no" : "";
  const [children, setChildren] = useDraft<"" | "yes" | "no">("family.hasChildren", () =>
    initialAnswer("CHILD"),
  );
  const [siblings, setSiblings] = useDraft<"" | "yes" | "no">("family.hasSiblings", () =>
    initialAnswer("SIBLING"),
  );
  // Baris lama ber-id di mode lengkapi tidak bisa dihapus → jawaban "belum" tidak tersedia.
  const keepsChildren = completion && data.family.some((m) => m.relationship === "CHILD" && m.id);
  const keepsSiblings = completion && data.family.some((m) => m.relationship === "SIBLING" && m.id);

  // Pasangan hanya bila status menikah (status diubah di langkah Pribadi → data dimuat ulang).
  useEffect(() => {
    if (married && !rows.some((r) => r.relationship === "SPOUSE"))
      setRows((l) => [emptyFamilyRow("SPOUSE"), ...l]);
  }, [married, rows, setRows]);
  const shown = (r: FamilyRow) =>
    r.relationship === "CHILD"
      ? children === "yes"
      : r.relationship === "SIBLING"
        ? siblings === "yes"
        : r.relationship === "SPOUSE"
          ? married
          : true;
  // Indeks kiriman → indeks baris tampilan (untuk memetakan error API ke field).
  const sent = rows.flatMap((r, i) => (shown(r) && !blankRow(r) ? [i] : []));
  const { submit, pending, errors, issues, fail } = useSection(
    "family",
    onDone,
    rowPath("members", sent, FAMILY_FIELD_IDS, "f-name"),
  );
  const setAt = (i: number, patch: Partial<FamilyRow>) =>
    setRows((l) => l.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const add = (relationship: string) => setRows((l) => [...l, emptyFamilyRow(relationship)]);
  const remove = (i: number) => setRows((l) => l.filter((_, j) => j !== i));

  const educationOptions = (current: string) => [
    ...FAMILY_EDUCATION_OPTIONS.map((o) => ({ value: o, label: o })),
    // Nilai lama di luar daftar (mis. hasil import) tetap tampil & tersimpan apa adanya.
    ...(current && !FAMILY_EDUCATION_OPTIONS.includes(current as never)
      ? [{ value: current, label: current }]
      : []),
  ];
  /** Tanda * sama dengan syarat kirim (`onboardingCompleteness`): almarhum cukup nama. */
  const req = (r: FamilyRow, field: FamilyField) =>
    field === "name" || (!r.isDeceased && (FAMILY_REQUIRED[r.relationship] ?? []).includes(field));
  const text = (i: number, r: FamilyRow, field: FamilyField, label: string, props = {}) => (
    <Field id={`${FAMILY_FIELD_IDS[field]}-${i}`} label={label} required={req(r, field)}>
      <Input
        id={`${FAMILY_FIELD_IDS[field]}-${i}`}
        value={String(r[field])}
        disabled={r.locked[field]}
        onChange={(e) => setAt(i, { [field]: e.target.value })}
        {...props}
      />
    </Field>
  );
  const education = (i: number, r: FamilyRow) => (
    <Field id={`f-edu-${i}`} label="Pendidikan" required={req(r, "education")}>
      <FormSelect
        id={`f-edu-${i}`}
        value={r.education}
        disabled={r.locked.education}
        placeholder="Pilih"
        onChange={(value) => setAt(i, { education: value })}
        options={educationOptions(r.education)}
      />
    </Field>
  );
  const gender = (i: number, r: FamilyRow) => (
    <Field id={`f-gender-${i}`} label="Jenis kelamin" group required={req(r, "gender")}>
      <ChoiceRadios
        id={`f-gender-${i}`}
        value={r.gender}
        disabled={r.locked.gender}
        onChange={(value) => setAt(i, { gender: value })}
        options={GENDER_OPTIONS}
      />
    </Field>
  );
  const age = (i: number, r: FamilyRow) =>
    text(i, r, "ageAtEntry", "Usia (tahun)", { inputMode: "numeric", maxLength: 3 });
  const birthDate = (i: number, r: FamilyRow) => (
    <Field id={`f-birth-${i}`} label="Tanggal lahir" required={req(r, "birthDate")}>
      <Input
        id={`f-birth-${i}`}
        type="date"
        value={r.birthDate}
        disabled={r.locked.birthDate}
        onChange={(e) => setAt(i, { birthDate: e.target.value })}
      />
    </Field>
  );
  const removeButton = (i: number, r: FamilyRow, label: string) =>
    completion && r.id ? null : (
      <Button
        type="button"
        size="icon-sm"
        variant="ghost"
        className="absolute top-1 right-1"
        aria-label={label}
        onClick={() => remove(i)}
      >
        <Trash2 />
      </Button>
    );
  const card = (key: string, children: ReactNode) => (
    <div key={key} className="relative grid gap-3 rounded-lg border p-3 sm:grid-cols-2">
      {children}
    </div>
  );
  const indexed = rows.map((r, i) => ({ r, i }));
  const of = (relationship: string) => indexed.filter(({ r }) => r.relationship === relationship);
  const yesNo = (
    id: string,
    label: string,
    value: string,
    onChange: (value: "yes" | "no") => void,
    keep: boolean,
    noLabel: string,
  ) => (
    // Desktop: selebar satu kolom kartu (sejajar grid 2 kolom), tidak melebar ke seluruh kartu.
    <div className="sm:max-w-[calc(50%-0.375rem)]">
      <Field id={id} label={label} group>
        <ChoiceRadios
          id={id}
          value={value}
          onChange={(next) => onChange(next as "yes" | "no")}
          options={[
            { value: "yes", label: "Ya" },
            ...(keep ? [] : [{ value: "no", label: noLabel }]),
          ]}
        />
      </Field>
    </div>
  );

  /** Baris yang benar-benar terkirim (kartu kosong dibuang saat simpan). */
  const filled = (relationship: string) => of(relationship).filter(({ r }) => !blankRow(r)).length;
  /** Cek di browser: usia angka, jawaban ya/belum. API & syarat kirim tetap memeriksa ulang. */
  const localIssues = (): FieldIssue[] => [
    ...(children === ""
      ? [{ fieldId: "f-has-children", message: "Jawab: punya anak?" }]
      : children === "yes" && filled("CHILD") === 0
        ? [{ fieldId: "f-has-children", message: 'Tambahkan data anak, atau pilih "Belum".' }]
        : []),
    ...(siblings === ""
      ? [{ fieldId: "f-has-siblings", message: "Jawab: punya saudara kandung?" }]
      : siblings === "yes" && filled("SIBLING") === 0
        ? [
            {
              fieldId: "f-has-siblings",
              message: 'Tambahkan data saudara kandung, atau pilih "Tidak".',
            },
          ]
        : []),
    ...sent.flatMap((i) => {
      // Usia terkunci (mode lengkapi, hasil import/HR) tidak bisa diubah → tidak diperiksa ulang.
      if (rows[i]?.locked.ageAtEntry) return [];
      const value = rows[i]?.ageAtEntry.trim() ?? "";
      return value && !/^\d{1,3}$/.test(value)
        ? [{ fieldId: `f-age-${i}`, message: "Usia diisi angka, mis. 52." }]
        : [];
    }),
  ];

  const build = (): Built => {
    const local = localIssues();
    if (local.length > 0) return { ok: false, issues: local };
    return {
      ok: true,
      body: {
        members: sent.flatMap((i) => {
          const r = rows[i];
          if (!r) return [];
          return [
            {
              ...(r.id ? { id: r.id } : {}),
              name: r.name,
              relationship: r.relationship,
              birthDate: r.birthDate || null,
              phoneNumber: nn(r.phoneNumber),
              gender: r.gender || null,
              birthPlace: nn(r.birthPlace),
              education: nn(r.education),
              occupation: nn(r.occupation),
              ageAtEntry: r.ageAtEntry.trim() ? Number(r.ageAtEntry.trim()) : null,
              workAddress: nn(r.workAddress),
              relationDetail: nn(r.relationDetail),
              isDeceased: r.isDeceased,
            },
          ];
        }),
      },
    };
  };
  useAutosaveTarget("family", "family", () => autosaveBody(build()));

  return (
    <FieldErrorsContext.Provider value={errors}>
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          const built = build();
          if (!built.ok) return fail(built.issues);
          void submit(built.body);
        }}
      >
        <fieldset disabled={pending} className="space-y-6 min-w-0">
          <ErrorSummary issues={issues} />
          {completion && data.family.length > 0 ? (
            <p className="text-muted-foreground text-sm">
              Data keluarga yang sudah ada tidak bisa dihapus atau diubah (koreksi lewat HR). Anda
              bisa melengkapi kolom yang masih kosong dan menambah anggota keluarga.
            </p>
          ) : null}
          <p className="text-muted-foreground text-sm">
            Data keluarga adalah data pribadi: hanya HR berwenang yang bisa melihatnya. Dipakai
            untuk pendataan karyawan, tanggungan (BPJS/PTKP), dan keadaan darurat.
          </p>

          {/* UX audit #6: urutan Form ACP — orang tua → suami/istri → anak → saudara kandung. */}
          <section className="space-y-3">
            <h2 className="font-medium">Orang tua</h2>
            {[...of("FATHER"), ...of("MOTHER")].map(({ r, i }) =>
              card(
                r.uid,
                <>
                  {text(i, r, "name", r.relationship === "FATHER" ? "Nama ayah" : "Nama ibu")}
                  <label className="flex items-center gap-2 self-end text-sm sm:pb-2">
                    <input
                      id={`${FAMILY_FIELD_IDS.isDeceased}-${i}`}
                      type="checkbox"
                      className="accent-brand size-4"
                      checked={r.isDeceased}
                      disabled={r.locked.isDeceased}
                      onChange={(e) => setAt(i, { isDeceased: e.target.checked })}
                    />
                    Sudah meninggal
                  </label>
                  {r.isDeceased ? null : (
                    <>
                      {age(i, r)}
                      {education(i, r)}
                      {text(i, r, "occupation", "Pekerjaan", {
                        placeholder: "mis. Petani, Pensiunan",
                      })}
                    </>
                  )}
                </>,
              ),
            )}
          </section>

          {married ? (
            <section className="space-y-3">
              <h2 className="font-medium">Suami/istri</h2>
              {of("SPOUSE").map(({ r, i }) =>
                card(
                  r.uid,
                  <>
                    {text(i, r, "name", "Nama")}
                    {r.isDeceased ? (
                      <p className="text-muted-foreground text-xs sm:col-span-2">
                        Tercatat sudah meninggal; kolom lain tidak wajib.
                      </p>
                    ) : null}
                    {gender(i, r)}
                    {text(i, r, "birthPlace", "Tempat lahir")}
                    {birthDate(i, r)}
                    {text(i, r, "occupation", "Pekerjaan")}
                    {text(i, r, "workAddress", "Alamat kerja (opsional)")}
                  </>,
                ),
              )}
            </section>
          ) : null}

          <section className="space-y-3">
            {yesNo("f-has-children", "Punya anak?", children, setChildren, keepsChildren, "Belum")}
            {children === "yes" ? (
              <>
                {of("CHILD").map(({ r, i }, n) =>
                  card(
                    r.uid,
                    <>
                      {removeButton(i, r, `Hapus anak ${n + 1}`)}
                      {text(i, r, "name", `Nama anak ${n + 1}`)}
                      {r.isDeceased ? (
                        <p className="text-muted-foreground text-xs sm:col-span-2">
                          Tercatat sudah meninggal; kolom lain tidak wajib.
                        </p>
                      ) : null}
                      {gender(i, r)}
                      {text(i, r, "birthPlace", "Tempat lahir")}
                      {birthDate(i, r)}
                      {education(i, r)}
                      {text(i, r, "occupation", "Pekerjaan (opsional)", {
                        placeholder: "Belum bekerja",
                      })}
                    </>,
                  ),
                )}
                <Button type="button" variant="outline" onClick={() => add("CHILD")}>
                  <Plus /> Tambah anak
                </Button>
              </>
            ) : null}
          </section>

          <section className="space-y-3">
            {yesNo(
              "f-has-siblings",
              "Punya saudara kandung?",
              siblings,
              setSiblings,
              keepsSiblings,
              "Tidak",
            )}
            {siblings === "yes" ? (
              <>
                {of("SIBLING").map(({ r, i }, n) =>
                  card(
                    r.uid,
                    <>
                      {removeButton(i, r, `Hapus saudara ${n + 1}`)}
                      {text(i, r, "name", `Nama saudara ${n + 1}`)}
                      {r.isDeceased ? (
                        <p className="text-muted-foreground text-xs sm:col-span-2">
                          Tercatat sudah meninggal; kolom lain tidak wajib.
                        </p>
                      ) : null}
                      <Field
                        id={`f-rel-${i}`}
                        label="Kakak / adik"
                        group
                        required={req(r, "relationDetail")}
                      >
                        <ChoiceRadios
                          id={`f-rel-${i}`}
                          value={r.relationDetail}
                          disabled={r.locked.relationDetail}
                          onChange={(value) => setAt(i, { relationDetail: value })}
                          options={[
                            { value: "Kakak", label: "Kakak" },
                            { value: "Adik", label: "Adik" },
                          ]}
                        />
                      </Field>
                      {age(i, r)}
                      {education(i, r)}
                      {text(i, r, "occupation", "Pekerjaan")}
                    </>,
                  ),
                )}
                <Button type="button" variant="outline" onClick={() => add("SIBLING")}>
                  <Plus /> Tambah saudara kandung
                </Button>
              </>
            ) : null}
          </section>

          {of("OTHER").length > 0 ? (
            <section className="space-y-1">
              <h2 className="font-medium">Keluarga lain yang sudah tercatat</h2>
              <ul className="text-muted-foreground list-disc pl-5 text-sm">
                {of("OTHER").map(({ r }) => (
                  <li key={r.uid}>{r.name}</li>
                ))}
              </ul>
            </section>
          ) : null}
          <StepActions pending={pending} onBack={onBack} />
        </fieldset>
      </form>
    </FieldErrorsContext.Provider>
  );
}

/** UX audit #16: bank yang umum dipakai karyawan; lainnya diketik. Disimpan sebagai teks apa adanya. */
const BANKS = [
  "BRI",
  "BCA",
  "Mandiri",
  "BNI",
  "BSI (Bank Syariah Indonesia)",
  "BTN",
  "Bank Kalteng",
  "CIMB Niaga",
  "Danamon",
  "Permata",
] as const;

/**
 * Kata nama untuk dibandingkan: tanpa gelar di belakang koma, tanpa beda besar/kecil, aksen, dan tanda baca.
 * Gelar yang dikenal (mis. "Ir.", "Dr.", "Hj.", "S.Kom") dan huruf tunggal (inisial, sisa "S.T.") diabaikan;
 * nama pendek seperti "Ng" atau "Li" tetap dihitung.
 */
const NAME_TITLES = new Set(
  (
    "ir dr drs dra hj prof md amd kom pd si sos psi hum ag ab kes ked sn ak ns mm mt mh mba msc msi mpd phd " +
    "se sh st sp spd skom skm sked apt"
  ).split(" "),
);
const nameWords = (v: string) =>
  (v.split(",")[0] ?? "")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\s]/gu, " ")
    .split(/\s+/)
    .filter((w) => w.length > 1 && !NAME_TITLES.has(w));
/** Beda nama pemilik hanya bila kata-kata nama yang satu bukan bagian dari yang lain (K6: peringatan saja). */
const holderDiffers = (holder: string, fullName: string) => {
  const a = nameWords(holder);
  const b = nameWords(fullName);
  if (a.length === 0 || b.length === 0) return false;
  return !(a.every((w) => b.includes(w)) || b.every((w) => a.includes(w)));
};

function BankStep({
  data,
  onDone,
  onBack,
  documentsEditable,
}: {
  data: MyOnboarding;
  onDone: () => void;
  onBack: () => void;
  /** Revisi tanpa catatan Dokumen: buku rekening hanya ditampilkan. */
  documentsEditable: boolean;
}) {
  const b = data.bank;
  const locked = data.mode === "completion" && Boolean(b.accountNumber);
  const [v, setV] = useDraft("bank", () => ({
    bankName: b.bankName ?? "",
    accountNumber: b.accountNumber ?? "",
    accountHolder: b.accountHolder ?? data.personal.fullName,
  }));
  const bankBody = () => ({
    bankName: nn(v.bankName),
    accountNumber: nn(v.accountNumber),
    accountHolder: nn(v.accountHolder),
  });
  // Rekening terkunci (mode lengkapi) tidak dikirim.
  useAutosaveTarget("bank", "bank", () => (locked ? null : bankBody()));
  const { submit, pending, errors, issues } = useSection(
    "bank",
    onDone,
    byMap("b-", { bankName: "b-bank", accountNumber: "b-number", accountHolder: "b-holder" }),
  );
  return (
    <FieldErrorsContext.Provider value={errors}>
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (locked) return onDone();
          void submit(bankBody());
        }}
      >
        <fieldset disabled={pending} className="space-y-4 min-w-0">
          <ErrorSummary issues={issues} />
          <div className="grid gap-4 sm:grid-cols-3">
            <Field id="b-bank" label="Nama bank">
              <SelectOrOther
                id="b-bank"
                value={v.bankName}
                options={BANKS}
                disabled={locked}
                otherLabel="Nama bank lainnya"
                maxLength={100}
                onChange={(bankName) => setV({ ...v, bankName })}
              />
            </Field>
            <Field id="b-number" label="Nomor rekening">
              <Input
                id="b-number"
                inputMode="numeric"
                value={v.accountNumber}
                disabled={locked}
                onChange={(e) => setV({ ...v, accountNumber: e.target.value })}
              />
              <AccountLengthHint bankName={v.bankName} accountNumber={v.accountNumber} />
            </Field>
            <Field id="b-holder" label="Nama pemilik rekening">
              <Input
                id="b-holder"
                value={v.accountHolder}
                disabled={locked}
                onChange={(e) => setV({ ...v, accountHolder: e.target.value })}
              />
            </Field>
          </div>
          {/* ONB-D7 (K6): nama pemilik berbeda hanya diperingatkan, tidak menghalangi simpan. */}
          {holderDiffers(v.accountHolder, data.personal.fullName) ? (
            <p
              role="status"
              className="border-warning/40 bg-warning-soft text-warning-soft-foreground flex gap-2 rounded-lg border px-3 py-2 text-sm"
            >
              <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
              <span>
                Nama pemilik rekening berbeda dengan nama lengkap Anda ({data.personal.fullName}).
                Gaji dibayarkan ke rekening atas nama sendiri; bila memang berbeda, HR akan
                memeriksanya.
              </span>
            </p>
          ) : null}
          <FileSlot
            label={DOCUMENT_TYPE_LABELS.BANK_BOOK}
            hint="Foto/scan halaman depan buku tabungan yang memuat nama dan nomor rekening."
            required
            docs={data.documents.filter((d) => d.type === "BANK_BOOK")}
            upload={{ type: "BANK_BOOK" }}
            disabledReason={
              documentsEditable ? null : "Dokumen tidak termasuk bagian yang diminta diperbaiki."
            }
          />
          <StepActions pending={pending} onBack={onBack} />
        </fieldset>
      </form>
    </FieldErrorsContext.Provider>
  );
}

function EmploymentStep({
  data,
  onDone,
  onBack,
}: {
  data: MyOnboarding;
  onDone: () => void;
  onBack: () => void;
}) {
  const employment = data.employment;
  const [v, setV] = useDraft("employment", () => ({
    positionId: employment?.positionId ?? "",
    joinDate: employment?.joinDate ?? "",
    contractEndDate: employment?.contractEndDate ?? "",
  }));
  const body = () => ({ ...v, contractEndDate: v.contractEndDate || null });
  useAutosaveTarget("employment", "employment", body);
  const positionOptions = employment?.positionOptions.map(positionOption) ?? [];
  const { submit, errors, issues, pending } = useSection("employment", onDone, byMap("e-"));
  const range = linkJoinDateRange();
  if (!employment) return null;
  // Tanggal tersimpan yang sudah lewat rentang tetap boleh dipertahankan (API hanya menilai bila diubah).
  const joinMin = employment.joinDate < range.min ? employment.joinDate : range.min;
  return (
    <FieldErrorsContext.Provider value={errors}>
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void submit(body());
        }}
      >
        <fieldset disabled={pending} className="space-y-5 min-w-0">
          <ErrorSummary issues={issues} />
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="e-companyName" label="Perusahaan">
              <Input id="e-companyName" value={employment.companyName} disabled />
            </Field>
            <Field id="e-employmentStatusName" label="Status kepegawaian">
              <Input id="e-employmentStatusName" value={employment.employmentStatusName} disabled />
            </Field>
            <div className="sm:col-span-2">
              <Field
                id="e-positionId"
                label="Jabatan"
                hint="Terisi dari link pendaftaran; ganti bila jabatan Anda berbeda."
              >
                <LazySelect
                  id="e-positionId"
                  value={v.positionId}
                  onChange={(positionId) => setV({ ...v, positionId })}
                  options={positionOptions}
                  placeholder="Pilih jabatan"
                  searchable
                />
              </Field>
            </div>
            <Field id="e-joinDate" label="Tanggal masuk">
              <Input
                id="e-joinDate"
                type="date"
                min={joinMin}
                max={range.max}
                value={v.joinDate}
                onChange={(event) => setV({ ...v, joinDate: event.target.value })}
              />
            </Field>
            {employment.contractRequired ? (
              <Field id="e-contractEndDate" label="Tanggal berakhir kontrak" required>
                <Input
                  id="e-contractEndDate"
                  type="date"
                  min={v.joinDate || joinMin}
                  value={v.contractEndDate}
                  onChange={(event) => setV({ ...v, contractEndDate: event.target.value })}
                />
              </Field>
            ) : null}
          </div>
          <StepActions pending={pending} onBack={onBack} />
        </fieldset>
      </form>
    </FieldErrorsContext.Provider>
  );
}

// ── Langkah 5: pendidikan & pengalaman ─────────────────────────────────────────────────────────

function ProfessionalStep({
  data,
  onDone,
  onBack,
}: {
  data: MyOnboarding;
  onDone: () => void;
  onBack: () => void;
}) {
  const completion = data.mode === "completion";
  const lockOf = (id: string | undefined, value: unknown) =>
    completion && Boolean(id) && filledIn(value);
  const [educations, setEducations, adoptEducations] = useDraft("professional.educations", () =>
    data.educations.length > 0
      ? data.educations.map((e) => ({
          uid: crypto.randomUUID(),
          id: e.id,
          level: e.level ?? "",
          schoolName: e.schoolName,
          major: e.major ?? "",
          entryYear: e.entryYear ? String(e.entryYear) : "",
          graduationYear: e.graduationYear ? String(e.graduationYear) : "",
          locked: {
            level: lockOf(e.id, e.level),
            schoolName: lockOf(e.id, e.schoolName),
            major: lockOf(e.id, e.major),
            entryYear: lockOf(e.id, e.entryYear),
            graduationYear: lockOf(e.id, e.graduationYear),
          },
        }))
      : [newEducation()],
  );
  const [jobs, setJobs, adoptJobs] = useDraft("professional.jobs", () =>
    data.workExperiences.map((w) => ({
      uid: crypto.randomUUID(),
      id: w.id,
      companyName: w.companyName,
      position: w.position,
      startYear: String(w.startYear),
      endYear: w.endYear ? String(w.endYear) : "",
      locked: {
        companyName: lockOf(w.id, w.companyName),
        position: lockOf(w.id, w.position),
        startYear: lockOf(w.id, w.startYear),
        endYear: lockOf(w.id, w.endYear),
      },
    })),
  );
  useEffect(
    () =>
      adoptEducations((list) =>
        adoptIds(
          list,
          data.educations,
          (x, e) =>
            sameFields(x, e, ["level", "schoolName", "major", "entryYear", "graduationYear"]),
          (x, e) => sameFields(x, e, ["level", "schoolName"]),
        ),
      ),
    [data.educations, adoptEducations],
  );
  useEffect(
    () =>
      adoptJobs((list) =>
        adoptIds(
          list,
          data.workExperiences,
          (j, w) => sameFields(j, w, ["companyName", "position", "startYear", "endYear"]),
          (j, w) => sameFields(j, w, ["companyName", "position"]),
        ),
      ),
    [data.workExperiences, adoptJobs],
  );
  // Baris kosong total tidak dikirim; baris lama (ber-id) selalu dikirim. Indeks kiriman → baris tampilan.
  const sentEducations = educations.flatMap((x, i) =>
    x.id ||
    x.level ||
    x.schoolName.trim() ||
    x.major.trim() ||
    x.entryYear.trim() ||
    x.graduationYear.trim()
      ? [i]
      : [],
  );
  const sentJobs = jobs.flatMap((j, i) =>
    j.id || j.companyName.trim() || j.position.trim() || j.startYear.trim() || j.endYear.trim()
      ? [i]
      : [],
  );
  const educationPath = rowPath(
    "educations",
    sentEducations,
    {
      level: "ed-level",
      schoolName: "ed-school",
      major: "ed-major",
      entryYear: "ed-entry",
      graduationYear: "ed-year",
    },
    "ed-school",
  );
  const jobPath = rowPath(
    "workExperiences",
    sentJobs,
    { companyName: "job-co", position: "job-pos", startYear: "job-start", endYear: "job-end" },
    "job-co",
  );
  const { submit, pending, errors, issues, fail } = useSection(
    "professional",
    onDone,
    (path) => educationPath(path) ?? jobPath(path),
  );
  const year = (v: string) => (v.trim() === "" ? null : Number(v.trim()));
  const setEdu = (i: number, patch: Partial<(typeof educations)[number]>) =>
    setEducations((l) => l.map((y, j) => (j === i ? { ...y, ...patch } : y)));
  const setJob = (i: number, patch: Partial<(typeof jobs)[number]>) =>
    setJobs((l) => l.map((y, k) => (k === i ? { ...y, ...patch } : y)));

  /** Tahun baris lama yang tidak diubah tidak dicek (hasil import boleh janggal; API juga begitu). */
  const keptYear = (
    rows: { id?: string }[],
    id: string | undefined,
    key: string,
    value: string,
  ) => {
    const original = id
      ? (rows.find((r) => r.id === id) as Record<string, unknown> | undefined)
      : null;
    return original != null && String(original[key] ?? "") === value;
  };
  /** Cek di browser: tahun harus 4 digit, tahun mulai wajib. API tetap memeriksa ulang. */
  const localIssues = (): FieldIssue[] => [
    ...sentEducations.flatMap((i) => {
      const x = educations[i];
      if (!x) return [];
      const out: FieldIssue[] = [];
      const entry = x.entryYear.trim();
      const grad = x.graduationYear.trim();
      const entryKept = keptYear(data.educations, x.id, "entryYear", entry);
      const gradKept = keptYear(data.educations, x.id, "graduationYear", grad);
      if (entry && !YEAR.test(entry) && !entryKept)
        out.push({ fieldId: `ed-entry-${i}`, message: "Tahun masuk harus 4 digit, mis. 2011." });
      if (grad && !YEAR.test(grad) && !gradKept)
        out.push({ fieldId: `ed-year-${i}`, message: "Tahun lulus harus 4 digit, mis. 2015." });
      if (
        YEAR.test(entry) &&
        YEAR.test(grad) &&
        Number(grad) < Number(entry) &&
        !(entryKept && gradKept)
      )
        out.push({
          fieldId: `ed-year-${i}`,
          message: "Tahun lulus tidak boleh sebelum tahun masuk.",
        });
      return out;
    }),
    ...sentJobs.flatMap((i) => {
      const j = jobs[i];
      if (!j) return [];
      const out: FieldIssue[] = [];
      if (!j.startYear.trim())
        out.push({ fieldId: `job-start-${i}`, message: "Tahun mulai wajib diisi." });
      else if (
        !YEAR.test(j.startYear.trim()) &&
        !keptYear(data.workExperiences, j.id, "startYear", j.startYear.trim())
      )
        out.push({ fieldId: `job-start-${i}`, message: "Tahun mulai harus 4 digit." });
      if (
        j.endYear.trim() &&
        !YEAR.test(j.endYear.trim()) &&
        !keptYear(data.workExperiences, j.id, "endYear", j.endYear.trim())
      )
        out.push({ fieldId: `job-end-${i}`, message: "Tahun selesai harus 4 digit." });
      return out;
    }),
  ];

  const build = (): Built => {
    const local = localIssues();
    if (local.length > 0) return { ok: false, issues: local };
    return {
      ok: true,
      body: {
        educations: sentEducations.flatMap((i) => {
          const x = educations[i];
          return x
            ? [
                {
                  ...(x.id ? { id: x.id } : {}),
                  // Jenjang kosong tidak lagi diam-diam jadi "Lainnya": API meminta memilih.
                  level: x.level || null,
                  schoolName: x.schoolName,
                  major: nn(x.major),
                  entryYear: year(x.entryYear),
                  graduationYear: year(x.graduationYear),
                },
              ]
            : [];
        }),
        // Pelatihan tidak dikirim (tanpa isian di wizard) → API tidak menyentuhnya.
        workExperiences: sentJobs.flatMap((i) => {
          const j = jobs[i];
          return j
            ? [
                {
                  ...(j.id ? { id: j.id } : {}),
                  companyName: j.companyName,
                  position: j.position,
                  startYear: Number(j.startYear.trim()),
                  endYear: year(j.endYear),
                },
              ]
            : [];
        }),
      },
    };
  };
  useAutosaveTarget("professional", "professional", () => autosaveBody(build()));

  return (
    <FieldErrorsContext.Provider value={errors}>
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          const built = build();
          if (!built.ok) return fail(built.issues);
          void submit(built.body);
        }}
      >
        <fieldset disabled={pending} className="space-y-5 min-w-0">
          <ErrorSummary issues={issues} />
          {completion && (data.educations.length > 0 || data.workExperiences.length > 0) ? (
            <p className="text-muted-foreground text-sm">
              Data yang sudah ada tidak bisa dihapus atau diubah (koreksi lewat HR). Anda bisa
              melengkapi kolom yang masih kosong dan menambah baris baru.
            </p>
          ) : null}
          <section className="space-y-3">
            <h2 className="font-medium">Pendidikan</h2>
            <p className="text-muted-foreground text-sm">
              Isi pendidikan terakhir lebih dulu (wajib), lalu pendidikan sebelumnya bila perlu.
            </p>
            {educations.map((x, i) => (
              <div
                key={x.uid}
                className="relative grid gap-3 rounded-lg border p-3 sm:grid-cols-2 lg:grid-cols-5"
              >
                <Field id={`ed-level-${i}`} label="Jenjang">
                  <FormSelect
                    id={`ed-level-${i}`}
                    value={x.level}
                    disabled={x.locked.level}
                    onChange={(value) => setEdu(i, { level: value })}
                    placeholder="Pilih"
                    options={EDUCATION_LEVELS.map((lv) => ({
                      value: lv,
                      label: EDUCATION_LABEL[lv] ?? lv,
                    }))}
                  />
                </Field>
                <Field
                  id={`ed-school-${i}`}
                  label="Sekolah / kampus"
                  hint="Sertakan kota, mis. SMAN 1 Palangka Raya."
                >
                  <Input
                    id={`ed-school-${i}`}
                    value={x.schoolName}
                    disabled={x.locked.schoolName}
                    onChange={(e) => setEdu(i, { schoolName: e.target.value })}
                  />
                </Field>
                <Field id={`ed-major-${i}`} label="Jurusan">
                  <Input
                    id={`ed-major-${i}`}
                    value={x.major}
                    disabled={x.locked.major}
                    onChange={(e) => setEdu(i, { major: e.target.value })}
                  />
                </Field>
                {/* UX audit #13: tahun masuk & lulus selalu sebaris (HP: berdua selebar kolom). */}
                <div className="grid grid-cols-2 gap-3 lg:col-span-2">
                  <Field id={`ed-entry-${i}`} label="Tahun masuk">
                    <Input
                      id={`ed-entry-${i}`}
                      inputMode="numeric"
                      maxLength={4}
                      placeholder="mis. 2011"
                      value={x.entryYear}
                      disabled={x.locked.entryYear}
                      onChange={(e) => setEdu(i, { entryYear: e.target.value })}
                    />
                  </Field>
                  <Field id={`ed-year-${i}`} label="Tahun lulus">
                    <Input
                      id={`ed-year-${i}`}
                      inputMode="numeric"
                      maxLength={4}
                      placeholder="mis. 2015"
                      value={x.graduationYear}
                      disabled={x.locked.graduationYear}
                      onChange={(e) => setEdu(i, { graduationYear: e.target.value })}
                    />
                  </Field>
                </div>
                {educations.length > 1 && !(completion && x.id) ? (
                  <Button
                    type="button"
                    size="icon-sm"
                    variant="ghost"
                    className="absolute top-1 right-1"
                    aria-label={`Hapus pendidikan ${i + 1}`}
                    onClick={() => setEducations((l) => l.filter((_, j) => j !== i))}
                  >
                    <Trash2 />
                  </Button>
                ) : null}
              </div>
            ))}
            <Button
              type="button"
              variant="outline"
              onClick={() => setEducations((l) => [...l, newEducation()])}
            >
              <Plus /> Tambah pendidikan
            </Button>
          </section>
          <section className="space-y-3">
            <h2 className="font-medium">Riwayat kerja (opsional)</h2>
            {jobs.map((j, i) => (
              <div key={j.uid} className="relative grid gap-3 rounded-lg border p-3 sm:grid-cols-4">
                <Field id={`job-co-${i}`} label="Perusahaan">
                  <Input
                    id={`job-co-${i}`}
                    value={j.companyName}
                    disabled={j.locked.companyName}
                    onChange={(e) => setJob(i, { companyName: e.target.value })}
                  />
                </Field>
                <Field id={`job-pos-${i}`} label="Jabatan">
                  <Input
                    id={`job-pos-${i}`}
                    value={j.position}
                    disabled={j.locked.position}
                    onChange={(e) => setJob(i, { position: e.target.value })}
                  />
                </Field>
                <Field id={`job-start-${i}`} label="Tahun mulai">
                  <Input
                    id={`job-start-${i}`}
                    inputMode="numeric"
                    maxLength={4}
                    value={j.startYear}
                    disabled={j.locked.startYear}
                    onChange={(e) => setJob(i, { startYear: e.target.value })}
                  />
                </Field>
                <Field id={`job-end-${i}`} label="Tahun selesai">
                  <Input
                    id={`job-end-${i}`}
                    inputMode="numeric"
                    maxLength={4}
                    value={j.endYear}
                    disabled={j.locked.endYear}
                    onChange={(e) => setJob(i, { endYear: e.target.value })}
                  />
                </Field>
                {completion && j.id ? null : (
                  <Button
                    type="button"
                    size="icon-sm"
                    variant="ghost"
                    className="absolute top-1 right-1"
                    aria-label={`Hapus riwayat kerja ${i + 1}`}
                    onClick={() => setJobs((l) => l.filter((_, k) => k !== i))}
                  >
                    <Trash2 />
                  </Button>
                )}
              </div>
            ))}
            <Button
              type="button"
              variant="outline"
              onClick={() =>
                setJobs((l) => [
                  ...l,
                  {
                    uid: crypto.randomUUID(),
                    id: undefined,
                    companyName: "",
                    position: "",
                    startYear: "",
                    endYear: "",
                    locked: {
                      companyName: false,
                      position: false,
                      startYear: false,
                      endYear: false,
                    },
                  },
                ])
              }
            >
              <Plus /> Tambah riwayat kerja
            </Button>
          </section>
          <StepActions pending={pending} onBack={onBack} />
        </fieldset>
      </form>
    </FieldErrorsContext.Provider>
  );
}

function newEducation() {
  return {
    uid: crypto.randomUUID(),
    id: undefined as string | undefined,
    level: "",
    schoolName: "",
    major: "",
    entryYear: "",
    graduationYear: "",
    locked: {
      level: false,
      schoolName: false,
      major: false,
      entryYear: false,
      graduationYear: false,
    },
  };
}

// ── Langkah 6: dokumen ─────────────────────────────────────────────────────────────────────────

// ── Berkas per baris (W2b) ──────────────────────────────────────────────────────────────────────

/** Satu slot berkas: status, lihat, hapus (dikonfirmasi), dan unggah/ganti. */
function FileSlot({
  label,
  hint,
  required = false,
  docs,
  upload: target,
  disabledReason,
}: {
  label: string;
  hint?: string;
  required?: boolean;
  docs: MyOnboarding["documents"];
  /** Tanpa `upload`: hanya lihat & hapus (mis. berkas lama yang tidak tertaut ke baris mana pun). */
  upload?: { type: DocumentType; licenseType?: string; trainingId?: string };
  /** Alasan unggah belum/tidak bisa (mis. baris belum disimpan); null = bisa. */
  disabledReason: string | null;
}) {
  const upload = useUploadDocument();
  const remove = useDeleteDocument();
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const has = docs.length > 0;
  const inputId = useId();
  const onFile = async (file: File) => {
    try {
      if (!target) return;
      await upload.mutateAsync({ ...target, file });
      toast.success(`${label} terunggah.`);
    } catch (error) {
      toast.error(
        error instanceof Error && !("status" in error) ? error.message : errorMessage(error),
      );
    }
  };
  return (
    <div
      className={cn(
        "flex flex-col gap-2 rounded-lg border p-3 sm:flex-row sm:items-center sm:justify-between",
        required && !has && "border-warning/50 bg-warning-soft/40",
      )}
    >
      <div className="flex min-w-0 items-start gap-2.5">
        {has ? (
          <CheckCircle2
            className="text-success-soft-foreground mt-0.5 size-4 shrink-0"
            aria-hidden
          />
        ) : (
          <FileText className="text-muted-foreground mt-0.5 size-4 shrink-0" aria-hidden />
        )}
        <div className="min-w-0">
          <p className="text-sm font-medium">
            {label}
            {required ? <span className="text-muted-foreground font-normal"> · wajib</span> : null}
          </p>
          <p
            className={cn(
              "text-xs",
              has
                ? "text-success-soft-foreground"
                : required
                  ? "text-warning-soft-foreground font-medium"
                  : "text-muted-foreground",
            )}
          >
            {has
              ? `Terunggah · ${Math.ceil((docs[0]?.sizeBytes ?? 0) / 1024)} KB`
              : (disabledReason ?? hint ?? "Belum diunggah")}
          </p>
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {docs.map((d) => (
          <span key={d.id} className="flex items-center gap-1">
            {d.url ? (
              <Button variant="ghost" size="sm" className="h-8 px-2" asChild>
                <a href={d.url} target="_blank" rel="noreferrer">
                  <ExternalLink /> Lihat
                </a>
              </Button>
            ) : null}
            {d.removable ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="text-destructive h-8 px-2"
                aria-label={`Hapus ${label}`}
                onClick={() => setConfirmDelete(d.id)}
              >
                <Trash2 />
              </Button>
            ) : null}
          </span>
        ))}
        {disabledReason || !target ? null : (
          <label
            htmlFor={inputId}
            className={cn(
              "hover:bg-accent inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md border px-3 text-sm font-medium transition-colors",
              upload.isPending && "pointer-events-none opacity-60",
            )}
          >
            <Upload className="size-4" aria-hidden />
            {upload.isPending ? "Mengunggah…" : has ? "Ganti" : "Unggah"}
            <input
              id={inputId}
              type="file"
              className="sr-only"
              aria-label={`Unggah ${label}`}
              accept=".pdf,.jpg,.jpeg,.png"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void onFile(file);
                e.target.value = "";
              }}
            />
          </label>
        )}
      </div>
      <Dialog open={confirmDelete !== null} onOpenChange={(o) => !o && setConfirmDelete(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Hapus {label}?</DialogTitle>
            <DialogDescription>
              File yang sudah diunggah akan dihapus. Anda bisa mengunggah ulang kapan saja.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setConfirmDelete(null)}>
              Batal
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={remove.isPending}
              onClick={() => {
                if (!confirmDelete) return;
                remove.mutate(confirmDelete, {
                  onSuccess: () => {
                    toast.success(`${label} dihapus.`);
                    setConfirmDelete(null);
                  },
                  onError: (error) => toast.error(errorMessage(error)),
                });
              }}
            >
              {remove.isPending ? "Menghapus…" : "Hapus"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

// ── Langkah SIM & sertifikasi (ONB-D7 W2b) ───────────────────────────────────────────────────────

const CERTIFICATION_NAMES = CERTIFICATIONS.map((c) => c.name);
const SIM_LABEL = (type: string) =>
  `SIM ${DRIVING_LICENSE_LABELS[type as DrivingLicenseType] ?? type}`;

/** Simpan isian SIM & sertifikasi yang berubah lalu lanjut (tombol Lanjut langkah Dokumen). */
type CredentialsFlush = (next: () => void) => void;

/**
 * Bagian SIM & sertifikasi di langkah Dokumen (ONB-D7 W2b, pilihan pengguna (a)). Dipasang ulang setelah
 * "Simpan SIM & sertifikasi", supaya baris baru mendapat id (berkas bisa diunggah).
 */
function CredentialsSection({
  data,
  flushRef,
}: {
  data: MyOnboarding;
  flushRef: { current: CredentialsFlush | null };
}) {
  const [round, setRound] = useState(0);
  return (
    <CredentialsForm
      key={round}
      data={data}
      flushRef={flushRef}
      onSaved={() => setRound((r) => r + 1)}
    />
  );
}

interface LicenseRow {
  uid: string;
  type: string;
  number: string;
  locked: { type: boolean; number: boolean };
}
interface CertRow {
  uid: string;
  id: string | undefined;
  trainingField: string;
  certificateNumber: string;
  trainingYear: string;
  locked: { trainingField: boolean; certificateNumber: boolean; trainingYear: boolean };
}

/** Isian yang dikirim; juga pembanding "ada yang belum disimpan" terhadap data tersimpan. */
function credentialsBody(hasSim: string, licenses: LicenseRow[], certs: CertRow[]) {
  const sentLicenses =
    hasSim === "yes" ? licenses.flatMap((l, i) => (l.type || l.number.trim() ? [i] : [])) : [];
  const sentCerts = certs.flatMap((c, i) =>
    c.id || c.trainingField.trim() || c.certificateNumber.trim() || c.trainingYear.trim()
      ? [i]
      : [],
  );
  const year = (v: string) => (v.trim() === "" ? null : Number(v.trim()));
  return {
    sentLicenses,
    sentCerts,
    body: {
      drivingLicenses: sentLicenses.map((i) => ({
        type: licenses[i]?.type ?? "",
        number: nn(licenses[i]?.number ?? ""),
      })),
      certifications: sentCerts.map((i) => {
        const c = certs[i] as CertRow;
        return {
          ...(c.id ? { id: c.id } : {}),
          trainingField: c.trainingField.trim(),
          certificateNumber: nn(c.certificateNumber),
          trainingYear: year(c.trainingYear),
        };
      }),
    },
  };
}

function CredentialsForm({
  data,
  flushRef,
  onSaved,
}: {
  data: MyOnboarding;
  flushRef: { current: CredentialsFlush | null };
  onSaved: () => void;
}) {
  const drafts = useContext(DraftContext);
  const completion = data.mode === "completion";
  const savedLicenses = data.drivingLicenses;
  // Mode lengkapi: SIM hasil import tidak bisa dihapus sendiri → pertanyaan "Punya SIM?" terkunci "Ya".
  const simLocked = completion && savedLicenses.length > 0;
  const savedHasSim = savedLicenses.length > 0 ? "yes" : "";
  const lockOf = (value: unknown) => completion && filledIn(value);
  const initialLicenses = (): LicenseRow[] =>
    savedLicenses.length > 0
      ? savedLicenses.map((l) => ({
          uid: crypto.randomUUID(),
          type: l.type,
          number: l.number ?? "",
          locked: { type: completion, number: completion && filledIn(l.number) },
        }))
      : [newLicense()];
  const initialCerts = (): CertRow[] =>
    data.trainings.map((t) => ({
      uid: crypto.randomUUID(),
      id: t.id,
      trainingField: t.trainingField,
      certificateNumber: t.certificateNumber ?? "",
      trainingYear: t.trainingYear ? String(t.trainingYear) : "",
      locked: {
        trainingField: lockOf(t.trainingField),
        certificateNumber: lockOf(t.certificateNumber),
        trainingYear: lockOf(t.trainingYear),
      },
    }));
  const [hasSim, setHasSim] = useDraft<string>("documents.credentials.hasSim", () => savedHasSim);
  const [licenses, setLicenses] = useDraft("documents.credentials.licenses", initialLicenses);
  const [certs, setCerts, adoptCerts] = useDraft("documents.credentials.certs", initialCerts);
  useEffect(
    () =>
      adoptCerts((list) =>
        adoptIds(
          list,
          data.trainings,
          (c, t) => sameFields(c, t, ["trainingField", "certificateNumber", "trainingYear"]),
          (c, t) => sameText(c.trainingField, t.trainingField),
        ),
      ),
    [data.trainings, adoptCerts],
  );
  const sim = hasSim === "yes";
  const { sentLicenses, sentCerts, body } = credentialsBody(hasSim, licenses, certs);
  // Pembanding = isian tersimpan saat ini (bukan draf): "belum disimpan" tetap terdeteksi walau draf
  // dipulihkan, dan ikut berubah setelah simpan otomatis (W2c).
  const baseline = JSON.stringify(
    credentialsBody(savedHasSim, initialLicenses(), initialCerts()).body,
  );
  const changed = JSON.stringify(body) !== baseline;
  const licensePath = rowPath(
    "drivingLicenses",
    sentLicenses,
    { type: "sim-type", number: "sim-number" },
    "sim-type",
  );
  const certPath = rowPath(
    "certifications",
    sentCerts,
    { trainingField: "cert-name", certificateNumber: "cert-number", trainingYear: "cert-year" },
    "cert-name",
  );
  const { submit, pending, errors, issues, fail } = useSection(
    "credentials",
    onSaved,
    (path) => licensePath(path) ?? certPath(path),
  );
  const setLicense = (i: number, patch: Partial<LicenseRow>) =>
    setLicenses((l) => l.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const setCert = (i: number, patch: Partial<CertRow>) =>
    setCerts((l) => l.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  // Berkas hanya untuk baris yang tersimpan (jenis SIM tersimpan / baris sertifikasi ber-id).
  const savedType = (type: string) => savedLicenses.some((l) => l.type === type);
  // Berkas SIM/sertifikat yang tidak tertaut ke baris mana pun (mis. sertifikat lama dari kartu Dokumen,
  // berkas SIM jenis yang tidak tersimpan): tetap terlihat & bisa dihapus bila unggahan sendiri.
  const looseDocs = data.documents.filter((d) =>
    d.code === "SIM"
      ? !(d.licenseType && savedType(d.licenseType))
      : (d.code.startsWith("CERT_") || d.type === "CERTIFICATE") &&
        !(d.trainingId && data.trainings.some((t) => t.id === d.trainingId)),
  );
  const unsavedRows =
    (sim && licenses.some((l) => l.type && !savedType(l.type))) ||
    certs.some((c) => !c.id && c.trainingField.trim());

  const localIssues = (): FieldIssue[] => {
    const local: FieldIssue[] = [];
    for (const i of sentLicenses) {
      if (!licenses[i]?.type) local.push({ fieldId: `sim-type-${i}`, message: "Pilih jenis SIM." });
    }
    for (const i of sentCerts) {
      const c = certs[i];
      if (!c) continue;
      if (!c.trainingField.trim())
        local.push({ fieldId: `cert-name-${i}`, message: "Jenis sertifikasi wajib diisi." });
      if (c.trainingYear.trim() && !YEAR.test(c.trainingYear.trim()) && !c.locked.trainingYear)
        local.push({ fieldId: `cert-year-${i}`, message: "Tahun harus 4 digit, mis. 2023." });
    }
    return local;
  };
  /** Simpan; `then` = setelah tersimpan (default: pasang ulang bagian ini supaya baris baru dapat id). */
  const save = (then: () => void = onSaved) => {
    const local = localIssues();
    if (local.length > 0) {
      toast.error("Periksa isian SIM & sertifikasi.");
      return fail(local);
    }
    void submit(body, { onSaved: then });
  };
  // Tombol Lanjut langkah Dokumen: isian yang berubah disimpan dulu (gagal → tetap di sini, error per baris).
  // Isian kembali sama dengan yang tersimpan (mis. SIM diubah lalu dikembalikan) → bukan "belum disimpan" (W2c).
  flushRef.current = (next) => {
    if (changed) return save(next);
    drafts?.clearStep("documents");
    next();
  };
  useAutosaveTarget("documents", "credentials", () => {
    if (!changed) {
      drafts?.clearStep("documents");
      return null;
    }
    return localIssues().length === 0 ? body : null;
  });

  return (
    <FieldErrorsContext.Provider value={errors}>
      <form
        noValidate
        aria-label="SIM & sertifikasi"
        className="rounded-xl border p-4"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <fieldset disabled={pending} className="min-w-0 space-y-6">
          <ErrorSummary issues={issues} />
          <section className="space-y-3">
            <h3 className="font-medium">SIM</h3>
            <Field id="sim-has" label="Punya SIM?" group>
              <ChoiceRadios
                id="sim-has"
                value={hasSim}
                disabled={simLocked}
                options={[
                  { value: "yes", label: "Ya" },
                  { value: "no", label: "Tidak" },
                ]}
                onChange={setHasSim}
              />
            </Field>
            {sim ? (
              <>
                {licenses.map((l, i) => (
                  <div
                    key={l.uid}
                    className="relative grid gap-3 rounded-lg border p-3 sm:grid-cols-2"
                  >
                    <Field id={`sim-type-${i}`} label="Jenis SIM" required>
                      <FormSelect
                        id={`sim-type-${i}`}
                        value={l.type}
                        disabled={l.locked.type}
                        placeholder="Pilih"
                        onChange={(type) => setLicense(i, { type })}
                        options={DRIVING_LICENSE_TYPES.filter(
                          (t) => t === l.type || !licenses.some((x) => x.type === t),
                        ).map((t) => ({ value: t, label: SIM_LABEL(t) }))}
                      />
                    </Field>
                    <Field id={`sim-number-${i}`} label="Nomor SIM">
                      <Input
                        id={`sim-number-${i}`}
                        value={l.number}
                        maxLength={30}
                        disabled={l.locked.number}
                        onChange={(e) => setLicense(i, { number: e.target.value })}
                      />
                    </Field>
                    <div className="sm:col-span-2">
                      <FileSlot
                        label={l.type ? `Berkas ${SIM_LABEL(l.type)}` : "Berkas SIM"}
                        docs={data.documents.filter((d) => l.type && d.licenseType === l.type)}
                        upload={{ type: "OTHER", licenseType: l.type }}
                        disabledReason={
                          l.type && savedType(l.type)
                            ? null
                            : "Simpan dulu untuk mengunggah berkas."
                        }
                      />
                    </div>
                    {licenses.length > 1 && !l.locked.type ? (
                      <Button
                        type="button"
                        size="icon-sm"
                        variant="ghost"
                        className="absolute top-1 right-1"
                        aria-label={`Hapus SIM ${i + 1}`}
                        onClick={() => setLicenses((list) => list.filter((_, j) => j !== i))}
                      >
                        <Trash2 />
                      </Button>
                    ) : null}
                  </div>
                ))}
                {licenses.length < DRIVING_LICENSE_TYPES.length ? (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setLicenses((list) => [...list, newLicense()])}
                  >
                    <Plus /> Tambah SIM
                  </Button>
                ) : null}
              </>
            ) : null}
          </section>
          <section className="space-y-3">
            <h3 className="font-medium">Sertifikasi (opsional)</h3>
            {certs.length === 0 ? (
              <p className="text-muted-foreground text-sm">
                Tambahkan bila punya sertifikasi (mis. K3 Umum, POP, ISO).
              </p>
            ) : null}
            {certs.map((c, i) => (
              <div key={c.uid} className="relative grid gap-3 rounded-lg border p-3 sm:grid-cols-3">
                <Field id={`cert-name-${i}`} label="Jenis sertifikasi" required>
                  <SelectOrOther
                    id={`cert-name-${i}`}
                    value={c.trainingField}
                    options={CERTIFICATION_NAMES}
                    disabled={c.locked.trainingField}
                    otherLabel="Nama sertifikasi lainnya"
                    maxLength={150}
                    onChange={(trainingField) => setCert(i, { trainingField })}
                  />
                </Field>
                <Field id={`cert-number-${i}`} label="Nomor sertifikat">
                  <Input
                    id={`cert-number-${i}`}
                    value={c.certificateNumber}
                    maxLength={60}
                    disabled={c.locked.certificateNumber}
                    onChange={(e) => setCert(i, { certificateNumber: e.target.value })}
                  />
                </Field>
                <Field id={`cert-year-${i}`} label="Tahun terbit">
                  <Input
                    id={`cert-year-${i}`}
                    inputMode="numeric"
                    maxLength={4}
                    placeholder="mis. 2023"
                    value={c.trainingYear}
                    disabled={c.locked.trainingYear}
                    onChange={(e) => setCert(i, { trainingYear: e.target.value })}
                  />
                </Field>
                <div className="sm:col-span-3">
                  <FileSlot
                    label={c.trainingField.trim() ? `Sertifikat ${c.trainingField}` : "Sertifikat"}
                    docs={data.documents.filter((d) => c.id && d.trainingId === c.id)}
                    upload={{ type: "CERTIFICATE", ...(c.id ? { trainingId: c.id } : {}) }}
                    disabledReason={c.id ? null : "Simpan dulu untuk mengunggah berkas."}
                  />
                </div>
                {!(completion && c.id) ? (
                  <Button
                    type="button"
                    size="icon-sm"
                    variant="ghost"
                    className="absolute top-1 right-1"
                    aria-label={`Hapus sertifikasi ${i + 1}`}
                    onClick={() => setCerts((list) => list.filter((_, j) => j !== i))}
                  >
                    <Trash2 />
                  </Button>
                ) : null}
              </div>
            ))}
            <Button
              type="button"
              variant="outline"
              onClick={() => setCerts((list) => [...list, newCertification()])}
            >
              <Plus /> Tambah sertifikasi
            </Button>
          </section>
          {looseDocs.length > 0 ? (
            <section className="space-y-2">
              <h3 className="font-medium">Berkas SIM/sertifikat lain</h3>
              <p className="text-muted-foreground text-xs">
                Berkas yang belum tertaut ke baris di atas. Unggah ulang di barisnya bila perlu.
              </p>
              {looseDocs.map((d) => (
                <FileSlot
                  key={d.id}
                  label={
                    d.code === "SIM"
                      ? d.licenseType
                        ? `Berkas ${SIM_LABEL(d.licenseType)}`
                        : "Berkas SIM"
                      : DOCUMENT_TYPE_LABELS.CERTIFICATE
                  }
                  docs={[d]}
                  disabledReason={null}
                />
              ))}
            </section>
          ) : null}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
            <p className="text-muted-foreground text-xs">
              {!changed
                ? "SIM & sertifikasi tersimpan."
                : unsavedRows
                  ? "Ada isian yang belum disimpan. Simpan dulu supaya berkas baris baru bisa diunggah."
                  : "Ada isian yang belum disimpan."}
            </p>
            <Button type="submit" variant={changed ? "brand" : "outline"} size="sm">
              {pending ? "Menyimpan…" : "Simpan SIM & sertifikasi"}
            </Button>
          </div>
        </fieldset>
      </form>
    </FieldErrorsContext.Provider>
  );
}

function newLicense(): LicenseRow {
  return {
    uid: crypto.randomUUID(),
    type: "",
    number: "",
    locked: { type: false, number: false },
  };
}

function newCertification(): CertRow {
  return {
    uid: crypto.randomUUID(),
    id: undefined,
    trainingField: "",
    certificateNumber: "",
    trainingYear: "",
    locked: { trainingField: false, certificateNumber: false, trainingYear: false },
  };
}

function DocumentsStep({
  data,
  onDone,
  onBack,
  bankBookHere,
}: {
  data: MyOnboarding;
  onDone: () => void;
  onBack: () => void;
  /** Buku rekening diunggah di langkah Rekening; di sini hanya bila langkah itu tidak tampil (revisi). */
  bankBookHere: boolean;
}) {
  const stepButton = useContext(StepButtonContext);
  const credentialsFlush = useRef<CredentialsFlush | null>(null);
  // Simpan SIM & sertifikasi / unggahan masih berjalan → Lanjut ditahan agar tidak terkirim dua kali.
  const busy = useIsMutating() > 0;
  const upload = useUploadDocument();
  const remove = useDeleteDocument();
  const [busyType, setBusyType] = useState<DocumentType | null>(null);
  // W0: hapus dokumen selalu dikonfirmasi dulu (tidak bisa dibatalkan).
  const [confirmDelete, setConfirmDelete] = useState<{ id: string; label: string } | null>(null);
  const profile = ONBOARDING_PROFILES[data.profile];
  const required = new Set<DocumentType>(profile.requiredDocuments);
  if (profile.taxIds && data.personal.npwpNumber) required.add("NPWP");
  const onFile = async (type: DocumentType, file: File) => {
    setBusyType(type);
    try {
      await upload.mutateAsync({ type, file });
      toast.success(`${DOCUMENT_TYPE_LABELS[type]} terunggah.`);
    } catch (error) {
      toast.error(
        error instanceof Error && !("status" in error) ? error.message : errorMessage(error),
      );
    } finally {
      setBusyType(null);
    }
  };
  // Sertifikat & SIM diunggah per baris di langkah SIM & sertifikasi (W2b).
  const types = DOCUMENT_TYPES.filter(
    (t) =>
      t !== "OTHER" &&
      t !== "CERTIFICATE" &&
      (profile.allowedDocuments === null || profile.allowedDocuments.includes(t)) &&
      (bankBookHere || t !== "BANK_BOOK"),
  );
  const requiredTypes = types.filter((t) => required.has(t));
  const uploadedRequired = requiredTypes.filter((t) => data.documents.some((d) => d.type === t));
  const ordered = [...requiredTypes, ...types.filter((t) => !required.has(t))];
  return (
    <div className="space-y-5">
      {profile.credentials ? <CredentialsSection data={data} flushRef={credentialsFlush} /> : null}
      <div className="bg-muted/40 flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3">
        <div>
          <p className="text-sm font-medium">
            {uploadedRequired.length} dari {requiredTypes.length} dokumen wajib terunggah
          </p>
          {profile.allowedDocuments === null ? (
            <p className="text-muted-foreground text-xs">
              Dokumen opsional (NPWP, BPJS, CV) membantu HR, tetapi tidak menghalangi pengiriman.
            </p>
          ) : null}
        </div>
        <div
          className="bg-muted h-1.5 w-full overflow-hidden rounded-full sm:w-40"
          role="progressbar"
          aria-label="Dokumen wajib terunggah"
          aria-valuemin={0}
          aria-valuemax={requiredTypes.length}
          aria-valuenow={uploadedRequired.length}
        >
          <div
            className={cn(
              "h-full rounded-full transition-all",
              uploadedRequired.length === requiredTypes.length ? "bg-success" : "bg-warning",
            )}
            style={{
              width: `${requiredTypes.length ? (uploadedRequired.length / requiredTypes.length) * 100 : 100}%`,
            }}
          />
        </div>
      </div>
      <ul className="grid gap-3 sm:grid-cols-2">
        {ordered.map((type) => {
          const docs = data.documents.filter((d) => d.type === type);
          const isRequired = required.has(type);
          const has = docs.length > 0;
          return (
            <li
              key={type}
              className={cn(
                "flex flex-col gap-3 rounded-xl border p-4 transition-colors",
                isRequired && !has && "border-warning/50 bg-warning-soft/40",
              )}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 items-start gap-3">
                  <span
                    className={cn(
                      "grid size-9 shrink-0 place-items-center rounded-lg",
                      has
                        ? "bg-success-soft text-success-soft-foreground"
                        : "bg-muted text-muted-foreground",
                    )}
                    aria-hidden
                  >
                    {has ? <CheckCircle2 className="size-4" /> : <FileText className="size-4" />}
                  </span>
                  <div className="min-w-0">
                    <p className="text-sm font-medium">{DOCUMENT_TYPE_LABELS[type]}</p>
                    <p
                      className={cn(
                        "text-xs",
                        has
                          ? "text-success-soft-foreground"
                          : isRequired
                            ? "text-warning-soft-foreground font-medium"
                            : "text-muted-foreground",
                      )}
                    >
                      {has
                        ? `Terunggah · ${Math.ceil((docs[0]?.sizeBytes ?? 0) / 1024)} KB`
                        : isRequired
                          ? "Belum diunggah"
                          : "Belum diunggah (boleh dilewati)"}
                    </p>
                  </div>
                </div>
                <span
                  className={cn(
                    "shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium",
                    isRequired ? "bg-foreground text-background" : "bg-muted text-muted-foreground",
                  )}
                >
                  {isRequired ? "Wajib" : "Opsional"}
                </span>
              </div>
              <div className="mt-auto flex items-center justify-between gap-2">
                <div className="flex items-center gap-1">
                  {docs.map((d) => (
                    <span key={d.id} className="flex items-center gap-1">
                      {d.url ? (
                        <Button variant="ghost" size="sm" className="h-8 px-2" asChild>
                          <a href={d.url} target="_blank" rel="noreferrer">
                            <ExternalLink /> Lihat ({Math.ceil(d.sizeBytes / 1024)} KB)
                          </a>
                        </Button>
                      ) : null}
                      {d.removable ? (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="text-destructive h-8 px-2"
                          aria-label={`Hapus ${DOCUMENT_TYPE_LABELS[type]}`}
                          onClick={() =>
                            setConfirmDelete({ id: d.id, label: DOCUMENT_TYPE_LABELS[type] })
                          }
                        >
                          <Trash2 />
                        </Button>
                      ) : null}
                    </span>
                  ))}
                </div>
                <label
                  className={cn(
                    "hover:bg-accent inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md border px-3 text-sm font-medium transition-colors",
                    !has && isRequired && "border-foreground",
                    busyType && "pointer-events-none opacity-60",
                  )}
                >
                  <Upload className="size-4" aria-hidden />
                  {busyType === type ? "Mengunggah…" : has ? "Ganti" : "Unggah"}
                  <input
                    type="file"
                    className="sr-only"
                    aria-label={`Unggah ${DOCUMENT_TYPE_LABELS[type]}`}
                    accept=".pdf,.jpg,.jpeg,.png"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) void onFile(type, file);
                      e.target.value = "";
                    }}
                  />
                </label>
              </div>
            </li>
          );
        })}
      </ul>
      <div className="-mx-5 flex items-center justify-between gap-2 border-t px-5 pt-4 sm:-mx-6 sm:px-6">
        <div className="flex items-center gap-1">
          {stepButton}
          <Button type="button" variant="ghost" onClick={onBack}>
            Kembali
          </Button>
        </div>
        <Button
          type="button"
          variant="brand"
          disabled={busy}
          onClick={() => (credentialsFlush.current ? credentialsFlush.current(onDone) : onDone())}
        >
          Lanjut <ArrowRight />
        </Button>
      </div>
      <Dialog open={confirmDelete !== null} onOpenChange={(o) => !o && setConfirmDelete(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Hapus {confirmDelete?.label}?</DialogTitle>
            <DialogDescription>
              File yang sudah diunggah akan dihapus. Anda perlu mengunggah ulang bila dokumen ini
              wajib.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setConfirmDelete(null)}>
              Batal
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={remove.isPending}
              onClick={() => {
                if (!confirmDelete) return;
                remove.mutate(confirmDelete.id, {
                  onSuccess: () => setConfirmDelete(null),
                  onError: (error) => toast.error(errorMessage(error)),
                });
              }}
            >
              Hapus
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

// ── Langkah 7: ringkasan & kirim ───────────────────────────────────────────────────────────────

const ADDRESS_PARTS = [
  ["Address", "jalan/RT/RW"],
  ["Village", "kelurahan/desa"],
  ["District", "kecamatan"],
  ["City", "kabupaten/kota"],
  ["Province", "provinsi"],
] as const;

/**
 * UX audit #8: kekurangan alamat (jalan + 4 tingkat wilayah, KTP & domisili) tidak lagi 10 baris terpisah,
 * tetapi satu baris per alamat: "Alamat KTP: kelurahan/desa, kecamatan belum diisi." Butir lain tidak berubah.
 */
function compactAddresses(items: MyOnboarding["missing"]): MyOnboarding["missing"] {
  const out: MyOnboarding["missing"] = [];
  for (const [prefix, title] of [
    ["ktp", "Alamat KTP"],
    ["domicile", "Alamat domisili"],
  ] as const) {
    const parts = ADDRESS_PARTS.filter(([key]) =>
      items.some((m) => m.section === "personal" && m.field === `${prefix}${key}`),
    );
    if (parts.length > 0)
      out.push({
        section: "personal",
        field: `${prefix}Address`,
        message: `${title}: ${parts.map(([, label]) => label).join(", ")} belum diisi.`,
      });
  }
  const isAddress = (m: MyOnboarding["missing"][number]) =>
    m.section === "personal" &&
    /^(ktp|domicile)(Address|Village|District|City|Province)$/.test(m.field);
  const first = items.findIndex(isAddress);
  if (first < 0) return items;
  const rest = items.filter((m) => !isAddress(m));
  // Baris alamat tetap di posisi butir alamat pertama (urutan kolom form).
  const before = items.slice(0, first).filter((m) => !isAddress(m));
  return [...before, ...out, ...rest.slice(before.length)];
}

function SummaryStep({
  data,
  onBack,
  onGoTo,
  stepOf,
  beforeSubmit,
}: {
  data: MyOnboarding;
  onBack: () => void;
  onGoTo: (step: StepKey) => void;
  stepOf: (m: MyOnboarding["missing"][number]) => string;
  /** W2c: tunggu simpan otomatis selesai; hasil = label langkah yang masih punya isian belum tersimpan. */
  beforeSubmit: () => Promise<string[]>;
}) {
  const submit = useSubmitOnboarding();
  const stepButton = useContext(StepButtonContext);
  const [agreed, setAgreed] = useState(false);
  // ONB W3: koreksi data kerja yang diketik tetapi belum disimpan menahan Kirim.
  const [workPending, setWorkPending] = useState(false);
  useEffect(() => setAgreed(false), []);
  const labelOf = (section: string) => STEPS.find((s) => s.key === section)?.label ?? "Dokumen";
  const groups = Object.entries(
    data.missing.reduce<Record<string, typeof data.missing>>((acc, m) => {
      const key = stepOf(m);
      acc[key] = [...(acc[key] ?? []), m];
      return acc;
    }, {}),
  ).map(([section, items]) => [section, compactAddresses(items)] as const);
  const total = groups.reduce((sum, [, items]) => sum + items.length, 0);
  return (
    <div className="space-y-4">
      {data.missing.length > 0 ? (
        <div className="border-warning/40 bg-warning-soft/60 rounded-xl border">
          <div className="text-warning-soft-foreground flex items-center gap-2 border-b border-warning/30 px-4 py-3">
            <TriangleAlert className="size-4 shrink-0" aria-hidden />
            <p className="font-medium">Masih perlu dilengkapi ({total})</p>
          </div>
          <ul className="divide-warning/20 divide-y">
            {groups.map(([section, items]) => (
              <li
                key={section}
                className="flex flex-col gap-2 px-4 py-3 text-sm sm:flex-row sm:items-start sm:justify-between"
              >
                <div className="min-w-0">
                  <p className="font-medium">
                    {labelOf(section)}{" "}
                    <span className="text-warning-soft-foreground font-normal">
                      · {items.length} belum lengkap
                    </span>
                  </p>
                  <ul className="text-muted-foreground mt-1 list-disc space-y-0.5 pl-4 text-xs">
                    {items.map((m) => (
                      <li key={m.field}>{m.message}</li>
                    ))}
                  </ul>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="bg-background h-8 shrink-0 self-start"
                  onClick={() => onGoTo(section as StepKey)}
                >
                  Buka {labelOf(section)} <ArrowRight />
                </Button>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <div className="border-success/40 bg-success-soft text-success-soft-foreground flex items-center gap-2 rounded-xl border px-4 py-3 text-sm">
          <CheckCircle2 className="size-4 shrink-0" aria-hidden />
          <p className="font-medium">Semua data wajib sudah lengkap.</p>
        </div>
      )}
      {data.workCheck ? (
        <WorkCheckCard
          check={data.workCheck}
          editable={data.editable}
          onPendingChange={setWorkPending}
        />
      ) : null}
      <label className="flex items-start gap-2.5 rounded-xl border p-4 text-sm">
        <input
          type="checkbox"
          className="accent-brand mt-0.5 size-4"
          checked={agreed}
          onChange={(e) => setAgreed(e.target.checked)}
        />
        Saya menyatakan data dan dokumen yang saya isi benar dan sesuai aslinya.
      </label>
      <div className="-mx-5 flex items-center justify-between gap-2 border-t px-5 pt-4 sm:-mx-6 sm:px-6">
        <div className="flex items-center gap-1">
          {stepButton}
          <Button type="button" variant="ghost" onClick={onBack}>
            Kembali
          </Button>
        </div>
        <Button
          type="button"
          variant="brand"
          disabled={
            !agreed ||
            data.missing.length > 0 ||
            (data.workCheck !== null && (!data.workCheck.checkedAt || workPending)) ||
            submit.isPending
          }
          onClick={async () => {
            try {
              const unsaved = await beforeSubmit();
              if (unsaved.length > 0) {
                toast.error(`Ada isian yang belum tersimpan di: ${unsaved.join(", ")}.`, {
                  description:
                    "Buka langkah itu lalu simpan (atau perbaiki isiannya) sebelum mengirim.",
                });
                return;
              }
              await submit.mutateAsync();
              toast.success("Data terkirim. HR akan memeriksanya.");
            } catch (error) {
              toast.error(errorMessage(error));
            }
          }}
        >
          {submit.isPending ? "Mengirim…" : "Kirim untuk diperiksa HR"}
        </Button>
      </div>
    </div>
  );
}

// ── ONB W3: kartu "Data kerja (dari HR)" di Ringkasan (calon saja) ─────────────────────────────

type WorkCheck = NonNullable<MyOnboarding["workCheck"]>;

function WorkCheckCard({
  check,
  editable,
  onPendingChange,
}: {
  check: WorkCheck;
  editable: boolean;
  onPendingChange: (pending: boolean) => void;
}) {
  const save = useSaveWorkCheck();
  const answered = check.checkedAt !== null;
  const [choice, setChoice] = useState<"correct" | "fix" | null>(
    answered ? (check.note ? "fix" : "correct") : null,
  );
  const [note, setNote] = useState(check.note ?? "");
  const [noteError, setNoteError] = useState<string | null>(null);
  const savedNote = check.note ?? "";
  // Pilihan "dikoreksi" dengan catatan berbeda dari yang tersimpan = belum tersimpan.
  const pending =
    editable && choice === "fix" && (check.note === null || note.trim() !== savedNote);
  useEffect(() => onPendingChange(pending), [pending, onPendingChange]);
  const rows: [string, string][] = [
    ["Perusahaan", check.companyName],
    ["Unit organisasi", check.departmentName],
    ["Jabatan", check.positionName],
    ["Status kepegawaian", check.employmentStatusName],
    ["Tanggal masuk", formatDate(check.joinDate)],
    ["NIP", check.employeeNumber ?? "Ditentukan HR"],
  ];
  const confirm = async () => {
    const previous = choice;
    setChoice("correct");
    setNoteError(null);
    try {
      await save.mutateAsync({ correct: true });
    } catch (error) {
      // Kembalikan pilihan agar radio bisa dipilih ulang (server belum menyimpan jawaban).
      setChoice(previous);
      toast.error(errorMessage(error));
    }
  };
  const saveNote = async () => {
    const value = note.trim();
    if (value.length < 3) {
      setNoteError("Tulis bagian yang perlu dikoreksi.");
      document.getElementById("work-check-note")?.focus();
      return;
    }
    setNoteError(null);
    try {
      await save.mutateAsync({ correct: false, note: value });
      toast.success("Koreksi tersimpan. HR membacanya saat memeriksa data Anda.");
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };
  const status = !answered
    ? null
    : check.note
      ? "Koreksi terkirim ke HR"
      : "Dikonfirmasi sudah benar";
  return (
    <section aria-labelledby="work-check-title" className="rounded-xl border">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
        <h3 id="work-check-title" className="font-medium">
          Data kerja (dari HR)
        </h3>
        {status ? (
          <span className="text-success-soft-foreground bg-success-soft inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs">
            <CheckCircle2 className="size-3.5" aria-hidden /> {status}
          </span>
        ) : (
          <span className="text-warning-soft-foreground text-xs">Belum diperiksa</span>
        )}
      </div>
      <dl className="grid gap-x-6 gap-y-2 px-4 py-3 text-sm sm:grid-cols-2">
        {rows.map(([label, value]) => (
          <div key={label} className="flex justify-between gap-3 sm:block">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="text-right font-medium sm:text-left">{value}</dd>
          </div>
        ))}
      </dl>
      {editable ? (
        <fieldset className="space-y-3 border-t px-4 py-3 text-sm">
          <legend className="sr-only">Apakah data kerja ini sudah benar?</legend>
          <p className="font-medium">Apakah data kerja ini sudah benar?</p>
          <div className="flex flex-col gap-2 sm:flex-row sm:gap-6">
            <label className="flex items-center gap-2">
              <input
                type="radio"
                name="work-check"
                className="accent-brand size-4"
                checked={choice === "correct"}
                disabled={save.isPending}
                onChange={confirm}
              />
              Sudah benar
            </label>
            <label className="flex items-center gap-2">
              <input
                type="radio"
                name="work-check"
                className="accent-brand size-4"
                checked={choice === "fix"}
                disabled={save.isPending}
                onChange={() => setChoice("fix")}
              />
              Ada yang perlu dikoreksi
            </label>
          </div>
          {choice === "fix" ? (
            <div className="space-y-2">
              <Label htmlFor="work-check-note">Tulis yang perlu dikoreksi</Label>
              <Textarea
                id="work-check-note"
                rows={3}
                maxLength={ONBOARDING_WORK_NOTE_MAX}
                placeholder="Contoh: tanggal masuk saya 1 Desember 2026."
                value={note}
                aria-invalid={noteError ? true : undefined}
                aria-describedby={noteError ? "work-check-note-error" : undefined}
                onChange={(e) => {
                  setNote(e.target.value);
                  setNoteError(null);
                }}
              />
              {noteError ? (
                <p id="work-check-note-error" className="text-destructive text-sm">
                  {noteError}
                </p>
              ) : null}
              {pending ? (
                <p className="text-warning-soft-foreground text-xs">
                  Simpan koreksi dulu sebelum mengirim data.
                </p>
              ) : null}
              <div className="flex items-center justify-between gap-2">
                <span className="text-muted-foreground text-xs tabular-nums">
                  {note.length}/{ONBOARDING_WORK_NOTE_MAX}
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={save.isPending || (answered && note.trim() === savedNote)}
                  onClick={saveNote}
                >
                  {save.isPending ? "Menyimpan…" : "Simpan koreksi"}
                </Button>
              </div>
            </div>
          ) : null}
          <p className="text-muted-foreground text-xs">
            Anda tidak mengubah data ini sendiri; HR memperbaikinya saat memeriksa data Anda.
          </p>
        </fieldset>
      ) : check.note ? (
        <p className="border-t px-4 py-3 text-sm">
          <span className="text-muted-foreground">Koreksi Anda: </span>
          {check.note}
        </p>
      ) : null}
    </section>
  );
}
