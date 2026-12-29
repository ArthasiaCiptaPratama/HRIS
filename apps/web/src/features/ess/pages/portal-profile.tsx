import {
  ChevronRight,
  CircleUser,
  ClipboardList,
  ExternalLink,
  FileText,
  KeyRound,
  LogOut,
  Monitor,
  Package,
  ShieldAlert,
} from "lucide-react";
import type { ReactNode } from "react";
import { Link, Navigate, useParams, useSearchParams } from "react-router";
import { FEATURES } from "@/app/feature-flags";
import { useAuth } from "@/features/auth/auth-provider";
import { tmAccess } from "@/features/time-management/access";
import { useMobileApp } from "@/features/time-management/pages/absen-page";
import { webLinkClick } from "@/lib/standalone";
import { PortalCard } from "../components/portal-ui";
import { PORTAL_OLD_TABS } from "../portal";
import { EssPage, type EssSection, MyDataChangeRequests } from "./ess-page";

const ROLE_TEXT: Record<string, string> = {
  SUPER_ADMIN: "Super Admin",
  HR_ADMIN: "HR Admin",
  HR_PERSONNEL: "HR Kepegawaian",
  MANAGER: "Manager",
  EMPLOYEE: "Karyawan",
};
// S-9: nama zona untuk karyawan, bukan nama IANA.
const ZONE_TEXT: Record<string, string> = {
  "Asia/Jakarta": "WIB",
  "Asia/Pontianak": "WIB",
  "Asia/Makassar": "WITA",
  "Asia/Jayapura": "WIT",
};
const SECTIONS: { key: EssSection; label: string; icon: typeof CircleUser; on: boolean }[] = [
  { key: "data", label: "Data saya", icon: CircleUser, on: true },
  { key: "documents", label: "Dokumen saya", icon: FileText, on: true },
  { key: "assets", label: "Aset saya", icon: Package, on: FEATURES.assets },
  { key: "sp", label: "Surat peringatan", icon: ShieldAlert, on: FEATURES.discipline },
];

function Row({
  to,
  icon,
  children,
  external,
  onClick,
}: {
  to: string;
  icon: ReactNode;
  children: ReactNode;
  external?: boolean;
  onClick?: (e: React.MouseEvent<HTMLAnchorElement>) => void;
}) {
  return (
    <Link
      to={to}
      onClick={onClick}
      className="hover:bg-muted flex min-h-12 items-center gap-3 px-4 py-3 text-sm transition"
    >
      <span className="text-muted-foreground">{icon}</span>
      <span className="flex-1">{children}</span>
      {external ? (
        <ExternalLink className="text-muted-foreground size-4" aria-hidden />
      ) : (
        <ChevronRight className="text-muted-foreground size-4" aria-hidden />
      )}
    </Link>
  );
}

/**
 * Tab Profil (ESS-D1, dirapikan S-9 audit 2026-12-01): kartu identitas, daftar bagian yang membuka layar sendiri
 * (`/absen/profil/:bagian`), tautan web, lalu Keluar di paling bawah. Riwayat pengajuan ada di tab Pengajuan (ESS-D17).
 */
export function PortalProfilePage() {
  const { me, data } = useMobileApp();
  const { signOut } = useAuth();
  const [params] = useSearchParams();
  const old = params.get("tab");
  // Tautan lama `?tab=` (notifikasi SP ARS-D13, ubin "Ubah Data", rincian slip) tetap berlaku.
  if (old && PORTAL_OLD_TABS[old]) return <Navigate to={PORTAL_OLD_TABS[old]} replace />;
  const absenHome = tmAccess.absenHome(me);
  const zone = data?.timezone ? (ZONE_TEXT[data.timezone] ?? data.timezone) : null;
  return (
    <>
      <PortalCard className="flex items-center gap-3 p-4">
        <span className="bg-brand-soft text-brand-soft-foreground grid size-12 place-items-center rounded-full text-lg font-semibold">
          {(data?.employee.fullName ?? me.email).charAt(0).toUpperCase()}
        </span>
        <div className="min-w-0">
          <p className="truncate font-semibold">{data?.employee.fullName ?? me.email}</p>
          <p className="text-muted-foreground truncate text-xs">
            <span className="font-mono">{data?.employee.employeeNumber ?? "—"}</span> ·{" "}
            {ROLE_TEXT[me.role] ?? me.role}
          </p>
          <p className="text-muted-foreground truncate text-xs">
            {data?.anywhere ? "Bebas lokasi" : (data?.location?.name ?? "—")}
            {zone ? ` · ${zone}` : ""}
          </p>
        </div>
      </PortalCard>
      <PortalCard className="divide-y p-0">
        {SECTIONS.filter((s) => s.on).map((s) => (
          <Row key={s.key} to={`/absen/profil/${s.key}`} icon={<s.icon className="size-4" />}>
            {s.label}
          </Row>
        ))}
        {FEATURES.appraisal ? (
          <Row to="/absen/profil/penilaian" icon={<ClipboardList className="size-4" />}>
            Penilaian Kinerja Saya
          </Row>
        ) : null}
      </PortalCard>
      <PortalCard className="divide-y p-0">
        <Row
          to="/profil"
          onClick={webLinkClick("/profil")}
          icon={<KeyRound className="size-4" />}
          external
        >
          {absenHome ? "Akun Saya (versi web)" : "Akun & keamanan (versi web)"}
        </Row>
        {/* #102: bagi karyawan "/" kembali ke absen — tautan versi web hanya untuk role lain. */}
        {absenHome ? null : (
          <Row to="/" onClick={webLinkClick("/")} icon={<Monitor className="size-4" />} external>
            Buka HRIS versi web
          </Row>
        )}
      </PortalCard>
      <button
        type="button"
        className="text-destructive flex min-h-12 items-center justify-center gap-2 text-sm font-medium"
        onClick={() => void signOut()}
      >
        <LogOut className="size-4" /> Keluar
      </button>
    </>
  );
}

/** Satu bagian Profil sebagai layar sendiri (judul + tombol kembali dari bingkai HP). */
export function PortalProfileSectionPage() {
  const { section = "" } = useParams();
  const known = SECTIONS.find((s) => s.key === section && s.on);
  if (!known) return <Navigate to="/absen/profil" replace />;
  return (
    <>
      <h2 className="text-lg font-semibold">{known.label}</h2>
      <EssPage embedded only={known.key} />
    </>
  );
}

/** Pengajuan › Ubah data: riwayat & batal pengajuan perubahan data (dulu tab Profil "Riwayat pengajuan"). */
export function PortalDataChangesPage() {
  return (
    <>
      <h2 className="text-lg font-semibold">Pengajuan ubah data</h2>
      <MyDataChangeRequests />
    </>
  );
}
