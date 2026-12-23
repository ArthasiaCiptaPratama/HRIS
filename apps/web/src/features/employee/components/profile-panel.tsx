import { ArrowLeft, CircleUser, Lock } from "lucide-react";
import type { ReactNode } from "react";
import { useSearchParams } from "react-router";
import { EmptyState } from "@/components/empty-state";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { TabsList } from "@/components/ui/tabs";
import { errorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";

// Bagian presentasi detail orang: dipakai detail karyawan dan detail tenaga eksternal (EXT-D10). Tanpa
// pengetahuan tentang datanya; masing-masing detail mengisi header, tab, dan aksinya sendiri.

/** Kolom isi detail: lebar baca terbatas & di tengah layar. */
const CONTAINER = "mx-auto w-full max-w-5xl px-4 sm:px-8";

/** Detail dibuka lewat ?<param>=<id>: bisa dibagikan, tombol Back menutup panel. */
export function useDetailParam(param: string) {
  const [params, setParams] = useSearchParams();
  return {
    openId: params.get(param),
    open: (id: string) =>
      setParams((prev) => {
        const next = new URLSearchParams(prev);
        next.set(param, id);
        return next;
      }),
    close: () =>
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.delete(param);
          return next;
        },
        { replace: true },
      ),
  };
}

/** Tombol "Kembali" di kiri atas panel detail (menutup sheet; Esc juga menutup). */
function BackButton({ className }: { className?: string }) {
  return (
    <SheetClose asChild>
      <Button
        size="sm"
        variant="ghost"
        className={cn(
          "bg-background/80 text-foreground hover:bg-accent absolute top-1 left-3 z-20 font-semibold lg:top-4 lg:left-4",
          className,
        )}
      >
        <ArrowLeft strokeWidth={2.5} /> Kembali
      </Button>
    </SheetClose>
  );
}

/** Panel layar penuh terasa seperti halaman, termasuk keadaan memuat & galat. */
export function ProfileSheet({
  open,
  onClose,
  subject,
  loading,
  error,
  children,
  dialogs,
}: {
  open: boolean;
  onClose: () => void;
  /** "karyawan" / "tenaga eksternal" untuk judul dan pesan. */
  subject: string;
  loading: boolean;
  error: unknown;
  /** Isi detail; null = gagal dimuat. */
  children: ReactNode;
  dialogs?: ReactNode;
}) {
  return (
    <Sheet open={open} onOpenChange={(next) => !next && onClose()}>
      {/* Layar penuh: isi dipusatkan dengan lebar baca terbatas supaya tetap nyaman di layar lebar. */}
      <SheetContent className="border-l-0 sm:max-w-none" aria-describedby={undefined} hideClose>
        {/* Saat detail tampil, tombol Kembali ada di dalam area gulir ProfileLayout (ikut tergulir bersama
            banner, tidak menimpa bar tab); di sini hanya saat memuat / galat. */}
        {loading || !children ? <BackButton /> : null}
        {loading ? (
          <DetailSkeleton subject={subject} />
        ) : (
          (children ?? (
            <div className="p-6 pt-16">
              <SheetTitle className="sr-only">Detail {subject}</SheetTitle>
              <EmptyState
                icon={CircleUser}
                title={`Data ${subject} tidak dapat ditampilkan`}
                description={errorMessage(error)}
              />
            </div>
          ))
        )}
      </SheetContent>
      {dialogs}
    </Sheet>
  );
}

function DetailSkeleton({ subject }: { subject: string }) {
  return (
    <div className={cn(CONTAINER, "space-y-8 py-10")}>
      <SheetTitle className="sr-only">Memuat detail {subject}</SheetTitle>
      <div className="flex flex-col items-center gap-3">
        <Skeleton className="size-24 rounded-full sm:size-28" />
        <Skeleton className="h-6 w-56" />
        <Skeleton className="h-3.5 w-72 max-w-full" />
      </div>
      <Skeleton className="h-9 w-full" />
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-3">
        {Array.from({ length: 8 }, (_, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: kerangka statis
          <Skeleton key={i} className="h-10" />
        ))}
      </div>
    </div>
  );
}

/** Satu area gulir: header & tombol Kembali ikut tergulir, baris tab menempel di atas (sticky). */
export function ProfileLayout({
  title,
  companyName,
  header,
  children,
}: {
  title: string;
  companyName: string | null;
  header: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="relative h-full min-h-0 overflow-y-auto">
      <BackButton />
      <ProfileBanner title={title} companyName={companyName} />
      <header className={cn(CONTAINER, "-mt-12 pb-6")}>{header}</header>
      {children}
    </div>
  );
}

/** Kartu header di atas pita banner (2026-10-15): pas foto | "Label : nilai" dua kolom | aksi. */
export function ProfileCard({
  photo,
  left,
  right,
  actions,
  description,
}: {
  photo: ReactNode;
  left: ReactNode;
  right: ReactNode;
  actions?: ReactNode;
  /** Hanya untuk pembaca layar. */
  description: string;
}) {
  return (
    <div className="bg-card relative rounded-xl border p-5 shadow-sm sm:p-6">
      <div className="flex flex-col items-center gap-6 sm:flex-row sm:items-start">
        {photo}
        {/* Tombol aksi sejajar dengan kolom info (bukan di bawah foto). */}
        <div className="w-full min-w-0 flex-1">
          <div className="grid gap-x-8 gap-y-2.5 md:grid-cols-2">
            <dl className="space-y-2.5">{left}</dl>
            <dl className="space-y-2.5">{right}</dl>
          </div>
          {actions ? (
            <div className="mt-5 flex flex-wrap justify-center gap-2 border-t pt-4 sm:justify-start">
              {actions}
            </div>
          ) : null}
        </div>
      </div>
      <SheetDescription className="sr-only">{description}</SheetDescription>
    </div>
  );
}

/** Nama orang di kartu header = judul panel. */
export function ProfileName({ children }: { children: ReactNode }) {
  return (
    <SheetTitle className="text-logo-green dark:text-foreground text-lg leading-snug font-semibold break-words">
      {children}
    </SheetTitle>
  );
}

/** Bar tab menempel & opak: isi yang tergulir tidak tembus. */
export function ProfileTabBar({ children }: { children: ReactNode }) {
  return (
    <div className="bg-background sticky top-0 z-10 border-b">
      <TabsList
        className={cn(
          CONTAINER,
          "justify-center-safe border-b-0 [&_[data-state=active]]:after:bg-logo-leaf",
        )}
      >
        {children}
      </TabsList>
    </div>
  );
}

export function ProfileTabBody({ children }: { children: ReactNode }) {
  return <div className={cn(CONTAINER, "py-8 pb-16")}>{children}</div>;
}

/** Tetesan api (bentuk dari logo Arthasia) untuk pola banner; titik pusat (x, y), skala, putaran. */
const FLAMES: {
  x: number;
  y: number;
  s: number;
  r: number;
  o: number;
  fill: boolean;
  /** Api tengah: disembunyikan di layar < sm (SVG terpotong ke tengah → jatuh di belakang teks). */
  mid?: boolean;
}[] = [
  // Ruang kosong tengah-atas (di atas kartu, jauh dari teks banner di kanan).
  { mid: true, x: 520, y: 34, s: 0.5, r: -14, o: 0.55, fill: true },
  { mid: true, x: 610, y: 58, s: 0.3, r: 20, o: 0.45, fill: false },
  { mid: true, x: 705, y: 26, s: 0.38, r: 8, o: 0.4, fill: false },
  { mid: true, x: 800, y: 52, s: 0.6, r: -6, o: 0.5, fill: true },
  { mid: true, x: 905, y: 30, s: 0.28, r: 28, o: 0.4, fill: false },
  // Tepi kanan (di luar kolom teks) & kiri.
  { x: 1300, y: 40, s: 0.45, r: 14, o: 0.45, fill: false },
  { x: 1380, y: 92, s: 0.7, r: -10, o: 0.4, fill: true },
  { x: 150, y: 96, s: 0.32, r: -26, o: 0.35, fill: false },
  { x: 60, y: 40, s: 0.26, r: 16, o: 0.3, fill: true },
];
/** Tetesan api: lengkung bawah bulat, ujung atas meruncing ke kanan (siluet api logo). */
const FLAME_PATH =
  "M0 -26 C10 -14 18 -4 18 8 C18 20 9 28 0 28 C-9 28 -18 20 -18 8 C-18 -6 -6 -14 0 -26 Z";

/**
 * Pita banner warna logo Arthasia di atas kartu header (2026-10-15). Pola dari logo: garis cakrawala
 * hijau daun, tetesan api oranye, tekstur titik, watermark logo. Blok warna solid tanpa gradien (D-035),
 * statis tanpa animasi (permintaan pemilik projek).
 */
function ProfileBanner({ title, companyName }: { title: string; companyName: string | null }) {
  return (
    <div className="bg-logo-green text-logo-green-foreground relative h-32 overflow-hidden">
      <svg
        aria-hidden
        className="absolute inset-0 size-full"
        viewBox="0 0 1440 128"
        preserveAspectRatio="xMidYMid slice"
      >
        <defs>
          <pattern id="profile-dots" width="18" height="18" patternUnits="userSpaceOnUse">
            <circle cx="2" cy="2" r="1.2" className="fill-logo-green-foreground" opacity="0.09" />
          </pattern>
        </defs>
        <rect width="1440" height="128" fill="url(#profile-dots)" />
        {/* Watermark logo: mangkuk hijau daun + api oranye, besar & samar di kanan. */}
        <g transform="translate(1385 78)" opacity="0.14">
          <path d="M-70 4 A70 70 0 0 0 70 4 Z" className="fill-logo-leaf" />
          <path
            d="M-66 -2 C-66 -60 -20 -84 6 -112 C10 -96 22 -86 14 -70 L28 -84 L36 -74 L24 -58 L46 -74 C64 -52 70 -30 66 -2 Z"
            className="fill-logo-orange"
          />
        </g>
        {/* Garis cakrawala seperti sapuan hijau di logo. */}
        <path
          d="M-20 96 C 260 70, 520 112, 760 92 S 1180 58, 1460 78"
          className="stroke-logo-leaf"
          strokeWidth="2.5"
          fill="none"
          opacity="0.55"
        />
        <path
          d="M-20 110 C 300 92, 560 124, 820 106 S 1220 80, 1460 96"
          className="stroke-logo-leaf"
          strokeWidth="1.2"
          fill="none"
          opacity="0.3"
        />
        <g>
          {FLAMES.map((f) => (
            <path
              key={`${f.x}-${f.y}`}
              d={FLAME_PATH}
              transform={`translate(${f.x} ${f.y}) rotate(${f.r}) scale(${f.s})`}
              fill={f.fill ? undefined : "none"}
              strokeWidth={f.fill ? undefined : 2.5 / f.s}
              opacity={f.o}
              className={cn(
                f.fill ? "fill-logo-orange" : "stroke-logo-orange",
                f.mid && "max-sm:hidden",
              )}
            />
          ))}
        </g>
      </svg>
      <div className={cn(CONTAINER, "relative flex h-full items-start justify-end pt-4")}>
        <div className="text-right">
          <p className="text-[11px] font-semibold tracking-[0.18em] uppercase opacity-80">
            {title}
          </p>
          {companyName ? <p className="text-sm font-medium">{companyName}</p> : null}
          <p className="text-logo-orange text-xs font-medium tracking-wide">
            energy for the future
          </p>
        </div>
      </div>
      <div className="bg-logo-orange absolute inset-x-0 bottom-0 h-1" />
    </div>
  );
}

export function ProfileRow({
  label,
  mono,
  narrow,
  children,
}: {
  label: string;
  mono?: boolean;
  /** Kolom kanan: label lebih pendek → kolom nilai lebih lebar (badge + keterangan satu baris). */
  narrow?: boolean;
  children: ReactNode;
}) {
  const empty = children === null || children === undefined || children === "";
  return (
    <div
      className={cn(
        "grid items-baseline text-sm",
        narrow ? "grid-cols-[7.5rem_0.75rem_1fr]" : "grid-cols-[9.5rem_0.75rem_1fr]",
      )}
    >
      <dt className="text-muted-foreground">{label}</dt>
      <span aria-hidden className="text-muted-foreground">
        :
      </span>
      <dd className={cn("min-w-0 font-medium break-words", mono && "font-mono text-[13px]")}>
        {empty ? <span className="text-muted-foreground font-normal">—</span> : children}
      </dd>
    </div>
  );
}

export function Field({
  label,
  children,
  mono,
}: {
  label: string;
  children: ReactNode;
  mono?: boolean;
}) {
  return (
    <div className="space-y-1">
      <dt className="text-muted-foreground text-xs">{label}</dt>
      <dd className={cn("text-sm font-medium break-words", mono && "font-mono text-[13px]")}>
        {children === null || children === undefined || children === "" ? (
          <span className="text-muted-foreground font-normal">—</span>
        ) : (
          children
        )}
      </dd>
    </div>
  );
}

export function FieldGrid({ children }: { children: ReactNode }) {
  return (
    <dl className="grid grid-cols-1 gap-x-8 gap-y-5 sm:grid-cols-2 lg:grid-cols-3">{children}</dl>
  );
}

export function SectionTitle({ children }: { children: ReactNode }) {
  return (
    <h3 className="text-muted-foreground mb-4 text-[11px] font-medium tracking-wider uppercase">
      {children}
    </h3>
  );
}

export function Locked({ what, audited = true }: { what: string; audited?: boolean }) {
  return (
    <EmptyState
      icon={Lock}
      title={`${what} dilindungi`}
      description={`Data ini sensitif. Hanya Super Admin atau akun yang diberi grant izin yang dapat melihatnya.${audited ? " Setiap akses tercatat di audit log." : ""}`}
    />
  );
}

/** D-061: alamat jalan + rincian wilayah (kelurahan, kecamatan, kab/kota, provinsi) bila ada. */
export function addressText(
  street: string | null | undefined,
  parts: (string | null | undefined)[],
): string | null {
  return [street, ...parts].filter(Boolean).join(", ") || null;
}
