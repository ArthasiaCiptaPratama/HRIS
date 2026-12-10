import { DATA_CHANGE_SECTION_LABELS, type DataChangeSection } from "@hris/shared";
import {
  CircleUser,
  Clock,
  FileText,
  HeartHandshake,
  History,
  Landmark,
  Package,
  Pencil,
  Phone,
  ShieldAlert,
} from "lucide-react";
import {
  type ComponentProps,
  lazy,
  type ReactNode,
  Suspense,
  useEffect,
  useRef,
  useState,
} from "react";
import { useSearchParams } from "react-router";
import { toast } from "sonner";
import { FEATURES } from "@/app/feature-flags";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { MyAssets } from "@/features/assets/components/holdings";
import { useCancelDataChange, useMyData, useMyDataChanges } from "@/features/data-changes/api";
import { StatusBadge } from "@/features/data-changes/components/change-comparison";
import { FIELD_LABELS, formatValue, memberLine } from "@/features/data-changes/labels";
import type { MyData } from "@/features/data-changes/schemas";
import { MyWarningLetters } from "@/features/discipline/components/letter-list";
import { useEmployeeDocuments } from "@/features/documents/api";
import { ExpiryBadge, openDocument } from "@/features/documents/components/documents-tab";
import { errorMessage } from "@/lib/errors";
import { formatDate, formatDateTime } from "@/lib/format";

// D-045 c + D-054 / OD-6 (Arsip 1c): Layanan Mandiri — data diri & pengajuan perubahan (berlaku setelah
// disetujui HR), dokumen saya, riwayat pengajuan. Absensi, cuti, slip gaji menyusul (Fase 5–6).

const PERSONAL_SHOWN = [
  "ktpNumber",
  "kkNumber",
  "birthPlace",
  "birthDate",
  "religion",
  "maritalStatus",
  "ktpAddress",
  "domicileAddress",
  "originCity",
  "phoneNumber",
  "npwpNumber",
  "bpjsEmploymentNumber",
  "bpjsHealthNumber",
];

// Dialog ubah data menarik FormScreen, DatePicker (react-day-picker), dan FilePicker: dimuat saat pertama kali dibuka
// supaya chunk /ess tetap ringan (CI rilis gel. 45 timeout menunggu muat /ess). Setelah dibuka tetap terpasang
// agar animasi tutup tidak berubah. Chunk-nya dimuat di latar begitu data siap, supaya klik pertama tidak
// menunggu (flake CI 47059666938: dialog belum muncul 1 dtk setelah klik saat mesin sibuk).
const loadDataChangeDialog = () => import("@/features/data-changes/components/change-dialog");
const DataChangeDialog = lazy(() =>
  loadDataChangeDialog().then((m) => ({ default: m.DataChangeDialog })),
);
function LazyDataChangeDialog(props: ComponentProps<typeof DataChangeDialog>) {
  const opened = useRef(false);
  if (props.section) opened.current = true;
  if (!opened.current) return null;
  return (
    <Suspense fallback={null}>
      <DataChangeDialog {...props} />
    </Suspense>
  );
}

export type EssSection = "data" | "documents" | "assets" | "sp";

/**
 * `embedded` = di dalam Profil portal (ESS-D1): judul halaman web disembunyikan. `only` = satu bagian tanpa tab
 * (Profil portal membuka tiap bagian sebagai layar sendiri, ESS-D17/S-9); web `/ess` tetap memakai tab.
 */
export function EssPage({
  embedded = false,
  only,
}: {
  embedded?: boolean;
  only?: EssSection;
} = {}) {
  const mine = useMyData();
  const [section, setSection] = useState<DataChangeSection | null>(null);
  // Di layar HP daftar tab bergeser horizontal; tab dari tautan (mis. `?tab=sp`) digeser agar terlihat.
  const tabsRef = useRef<HTMLDivElement>(null);
  // Tab mengikuti URL `?tab=` supaya tautan notifikasi (mis. `/ess?tab=sp`, ARS-D13) tetap berpindah tab
  // walau halaman ini sudah terbuka (audit 2026-10-15).
  const [params, setParams] = useSearchParams();
  const tab = params.get("tab") ?? "data";
  const dataReady = Boolean(mine.data);
  useEffect(() => {
    if (dataReady) void loadDataChangeDialog();
  }, [dataReady]);
  useEffect(() => {
    if (!dataReady) return;
    tabsRef.current
      ?.querySelector<HTMLElement>(`[role="tab"][id$="-trigger-${tab}"]`)
      ?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [tab, dataReady]);
  const setTab = (next: string) =>
    setParams(
      (prev) => {
        const p = new URLSearchParams(prev);
        p.set("tab", next);
        return p;
      },
      { replace: true },
    );
  return (
    <div>
      {embedded ? null : (
        <PageHeader
          title="Layanan Mandiri"
          description="Lihat data diri Anda dan ajukan perubahan. Data baru berlaku setelah disetujui HR."
        />
      )}
      {mine.isPending ? (
        <Skeleton className="h-64" />
      ) : mine.isError || !mine.data ? (
        <EmptyState
          icon={CircleUser}
          title="Data karyawan tidak tersedia"
          description={mine.isError ? errorMessage(mine.error) : undefined}
        />
      ) : only ? (
        <div className="space-y-4">
          {only === "data" ? <MyDataCards data={mine.data} onChange={setSection} /> : null}
          {only === "documents" ? (
            <MyDocuments data={mine.data} onUpload={() => setSection("DOCUMENT")} />
          ) : null}
          {only === "assets" && FEATURES.assets ? <MyAssets /> : null}
          {only === "sp" && FEATURES.discipline ? <MyWarningLetters /> : null}
          <LazyDataChangeDialog
            section={section}
            data={mine.data}
            onClose={() => setSection(null)}
          />
        </div>
      ) : (
        <Tabs value={tab} onValueChange={setTab} className="gap-6">
          {/* Portal (layar HP): tab dibungkus ke baris berikut supaya semua terlihat, termasuk "Data saya". */}
          <TabsList ref={tabsRef} className={embedded ? "flex-wrap gap-x-5 gap-y-1" : undefined}>
            <TabsTrigger value="data">
              <CircleUser /> Data saya
            </TabsTrigger>
            <TabsTrigger value="documents">
              <FileText /> Dokumen saya
            </TabsTrigger>
            {FEATURES.assets ? (
              <TabsTrigger value="assets">
                <Package /> Aset saya
              </TabsTrigger>
            ) : null}
            {FEATURES.discipline ? (
              <TabsTrigger value="sp">
                <ShieldAlert /> Surat peringatan
              </TabsTrigger>
            ) : null}
            <TabsTrigger value="requests">
              <History /> Riwayat pengajuan
            </TabsTrigger>
          </TabsList>
          <TabsContent value="data">
            <MyDataCards data={mine.data} onChange={setSection} />
          </TabsContent>
          <TabsContent value="documents">
            <MyDocuments data={mine.data} onUpload={() => setSection("DOCUMENT")} />
          </TabsContent>
          {FEATURES.assets ? (
            <TabsContent value="assets">
              {/* ARS-D2: aset & APD yang diserahkan + konfirmasi "Sudah saya terima". */}
              <MyAssets />
            </TabsContent>
          ) : null}
          {FEATURES.discipline ? (
            <TabsContent value="sp">
              {/* ARS-D9/D13: SP milik sendiri (aktif + riwayat) + konfirmasi "Sudah menerima". */}
              <MyWarningLetters />
            </TabsContent>
          ) : null}
          <TabsContent value="requests">
            <MyDataChangeRequests />
          </TabsContent>
          <LazyDataChangeDialog
            section={section}
            data={mine.data}
            onClose={() => setSection(null)}
          />
        </Tabs>
      )}
    </div>
  );
}

function Card({
  title,
  icon: Icon,
  section,
  data,
  onChange,
  children,
}: {
  title: string;
  icon: typeof CircleUser;
  section: DataChangeSection;
  data: MyData;
  onChange: (section: DataChangeSection) => void;
  children: ReactNode;
}) {
  const pending = data.pendingSections.includes(section);
  return (
    <section className="bg-card @container rounded-xl border p-4">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 font-semibold">
          <Icon className="text-muted-foreground size-4" aria-hidden /> {title}
        </h2>
        {pending ? (
          <Badge variant="warning">
            <Clock /> Menunggu persetujuan
          </Badge>
        ) : (
          <Button
            size="sm"
            variant="outline"
            className="max-md:h-12"
            onClick={() => onChange(section)}
          >
            <Pencil /> Ajukan perubahan
          </Button>
        )}
      </div>
      {children}
    </section>
  );
}

function Fields({ value, keys }: { value: Record<string, unknown>; keys: string[] }) {
  return (
    <dl className="grid gap-x-6 gap-y-3 @md:grid-cols-2">
      {keys.map((key) => (
        <div key={key} className="min-w-0">
          <dt className="text-muted-foreground text-xs">{FIELD_LABELS[key]}</dt>
          <dd className="text-sm break-words">{formatValue(key, value[key])}</dd>
        </div>
      ))}
    </dl>
  );
}

function MyDataCards({
  data,
  onChange,
}: {
  data: MyData;
  onChange: (section: DataChangeSection) => void;
}) {
  return (
    <div className="@container">
      <div className="grid gap-4 @3xl:grid-cols-2">
        <div className="@3xl:col-span-2">
          <Card
            title="Data pribadi"
            icon={CircleUser}
            section="PERSONAL"
            data={data}
            onChange={onChange}
          >
            <Fields value={data.personal} keys={PERSONAL_SHOWN} />
          </Card>
        </div>
        <Card
          title="Kontak darurat"
          icon={Phone}
          section="EMERGENCY"
          data={data}
          onChange={onChange}
        >
          <Fields value={data.emergency} keys={["name", "relationship", "phone"]} />
        </Card>
        <Card title="Rekening bank" icon={Landmark} section="BANK" data={data} onChange={onChange}>
          <Fields value={data.bank} keys={["bankName", "accountNumber", "accountHolder"]} />
          <MyBankBook employeeId={data.employeeId} />
        </Card>
        <div className="@3xl:col-span-2">
          <Card
            title="Keluarga"
            icon={HeartHandshake}
            section="FAMILY"
            data={data}
            onChange={onChange}
          >
            {data.family.length === 0 ? (
              <p className="text-muted-foreground text-sm">Belum ada data keluarga.</p>
            ) : (
              <ul className="divide-y text-sm">
                {data.family.map((m) => (
                  <li key={memberLine(m)} className="py-2">
                    {memberLine(m)}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}

/** Buku tabungan yang tersimpan (diganti lewat pengajuan rekening). */
function MyBankBook({ employeeId }: { employeeId: string }) {
  const docs = useEmployeeDocuments(employeeId);
  const book = docs.data?.documents.find((d) => d.isCurrent && d.documentType.code === "BANK_BOOK");
  return (
    <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t pt-3 text-sm">
      <span className="text-muted-foreground">
        Buku tabungan: {book ? `diunggah ${formatDate(book.uploadedAt.slice(0, 10))}` : "belum ada"}
      </span>
      {book ? (
        <Button size="sm" variant="ghost" onClick={() => void openDocument(employeeId, book.id)}>
          Lihat buku tabungan
        </Button>
      ) : null}
    </div>
  );
}

function MyDocuments({ data, onUpload }: { data: MyData; onUpload: () => void }) {
  const docs = useEmployeeDocuments(data.employeeId);
  const current = (docs.data?.documents ?? []).filter((d) => d.isCurrent);
  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-muted-foreground text-sm">
          Dokumen yang tersimpan di HR. Unggahan Anda diperiksa HR sebelum berlaku.
        </p>
        <Button size="sm" variant="outline" className="max-md:h-12" onClick={onUpload}>
          <FileText /> Ajukan unggah dokumen
        </Button>
      </div>
      {docs.isPending ? (
        <Skeleton className="h-24" />
      ) : current.length === 0 ? (
        <EmptyState icon={FileText} title="Belum ada dokumen" />
      ) : (
        <ul className="divide-y rounded-xl border">
          {current.map((doc) => (
            <li key={doc.id} className="flex items-center gap-3 px-4 py-3">
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-1.5 text-sm font-medium">
                  {doc.documentType.name}
                  <ExpiryBadge state={doc.expiryState} daysLeft={doc.daysLeft} />
                </p>
                <p className="text-muted-foreground text-xs">
                  {[
                    doc.documentNumber,
                    doc.expiresAt ? `berlaku s.d. ${formatDate(doc.expiresAt)}` : null,
                  ]
                    .filter(Boolean)
                    .join(" · ") || "—"}
                </p>
              </div>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => void openDocument(data.employeeId, doc.id)}
                aria-label={`Lihat ${doc.documentType.name}`}
              >
                Lihat
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Riwayat pengajuan perubahan data (lihat rinci, batalkan) — di portal: Pengajuan › Ubah data (ESS-D17). */
export function MyDataChangeRequests() {
  const list = useMyDataChanges();
  const cancel = useCancelDataChange();
  if (list.isPending) return <Skeleton className="h-24" />;
  if (!list.data || list.data.length === 0)
    return <EmptyState icon={History} title="Belum ada pengajuan" />;
  return (
    <ul className="divide-y rounded-xl border">
      {list.data.map((r) => (
        <li key={r.id} className="flex flex-wrap items-start gap-3 px-4 py-3">
          <div className="min-w-0 flex-1">
            <p className="flex flex-wrap items-center gap-1.5 text-sm font-medium">
              {DATA_CHANGE_SECTION_LABELS[r.section]}
              {r.documentType ? ` · ${r.documentType.name}` : ""}
              <StatusBadge status={r.status} />
            </p>
            <p className="text-muted-foreground text-xs">
              Diajukan {formatDateTime(r.createdAt)}
              {r.section !== "DOCUMENT" && r.section !== "FAMILY"
                ? ` · ${r.fields.map((f) => FIELD_LABELS[f] ?? f).join(", ")}`
                : ""}
            </p>
            {r.reviewNote ? (
              <p className="bg-muted/60 mt-1 rounded-md px-2 py-1 text-xs">
                Catatan HR: {r.reviewNote}
              </p>
            ) : null}
          </div>
          {r.status === "PENDING" ? (
            <Button
              size="sm"
              variant="ghost"
              className="text-destructive"
              disabled={cancel.isPending}
              onClick={() =>
                cancel.mutate(r.id, {
                  onSuccess: () => toast.success("Pengajuan dibatalkan."),
                  onError: (error) => toast.error(errorMessage(error)),
                })
              }
            >
              Batalkan
            </Button>
          ) : null}
        </li>
      ))}
    </ul>
  );
}
