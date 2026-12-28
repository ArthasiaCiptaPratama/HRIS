import { ARCHIVE_SECTIONS } from "@hris/shared";
import {
  ArrowLeftRight,
  Award,
  Bell,
  BookOpen,
  BriefcaseBusiness,
  Building2,
  CalendarCheck,
  CalendarClock,
  CalendarCog,
  CalendarDays,
  CalendarRange,
  ChartColumn,
  ClipboardCheck,
  Clock,
  Contact,
  FileClock,
  FilePen,
  FilePenLine,
  FileText,
  FileUp,
  FolderArchive,
  GraduationCap,
  HeartHandshake,
  History,
  IdCard,
  KeyRound,
  Landmark,
  LayoutDashboard,
  type LucideIcon,
  MapPinned,
  Network,
  Package,
  Plane,
  RefreshCcw,
  Repeat,
  Scale,
  Settings2,
  Sheet,
  Smartphone,
  Timer,
  TriangleAlert,
  UserPlus,
  UserRound,
  UserRoundCheck,
  Users,
  UserX,
  Wallet,
  Workflow,
} from "lucide-react";
import type { Me } from "@/features/auth/schemas";
import {
  ACTIVE_BASE,
  type ActiveFilter,
  type ActiveView,
  ALL_ACTIVE_VIEW,
  INTERNSHIP_VIEW,
  SIDEBAR_ACTIVE_GROUPS,
} from "@/features/employee/active-views";
import { MASTER_DATA_BASE, MASTER_DATA_PAGES } from "@/features/organization/config";
import { tmAccess } from "@/features/time-management/access";
import type { TimeQueueKey } from "@/features/time-management/queue-api";
import { access } from "@/lib/access";
import { FEATURES, tmOn } from "./feature-flags";

// D-035: kelompok besar (top nav) → kelompok kecil (judul seksi sidebar) → isi (item sidebar).
// Satu sumber untuk top nav, sidebar, breadcrumb, pencarian cepat (Ctrl+K), dan guard route.

/** Sumber angka badge: filter daftar aktif (D-038) atau jumlah nonaktif. */
export type SummaryKey = ActiveFilter | "INACTIVE" | "CONTRACTS_ENDING";

export interface NavItem {
  id: string;
  label: string;
  to: string;
  icon: LucideIcon;
  visible?: (me: Me) => boolean;
  /** Halaman belum dikerjakan → tampil "Maintenance". */
  maintenance?: boolean;
  /** Angka badge dari GET /employees/summary. */
  summaryKey?: SummaryKey;
  /** Angka antrean keputusan dari GET /time/queue (tampil bila > 0); beberapa kunci dijumlahkan. */
  queueKey?: TimeQueueKey | TimeQueueKey[];
  children?: NavItem[];
  keywords?: string;
}

export interface NavSection {
  id: string;
  label: string;
  items: NavItem[];
}

export interface NavGroup {
  id: string;
  label: string;
  shortLabel?: string;
  icon: LucideIcon;
  /** Tujuan saat tab kelompok diklik. */
  to: string;
  match: (pathname: string) => boolean;
  visible: (me: Me) => boolean;
  /** false = tidak tampil di top nav (mis. Akun Saya, dibuka dari menu profil). */
  inTopNav: boolean;
  /** false = tanpa sidebar desktop (kelompok 1 halaman: Dashboard, Absen); drawer HP tetap. */
  sidebar?: false;
  sections: NavSection[];
}

const activeItem = (view: ActiveView, icon: LucideIcon = Users): NavItem => ({
  id: `active-${view.slug}`,
  label: view.label,
  to: `${ACTIVE_BASE}/${view.slug}`,
  icon,
  summaryKey: view.filter,
});

const GROUP_ICONS: Record<string, LucideIcon> = {
  INTERNAL: BriefcaseBusiness,
  INTERNSHIP: GraduationCap,
  EXTERNAL: Building2,
};

const manage = access.manageEmployees;
// IAM-D1: HR Kepegawaian tidak membuka Arsip (bukan data kerja).
const archiveReader = access.readArchive;

// D-054 (Arsip 1a): menu yang sudah aktif terbuka juga untuk MANAGER (tim, kolom kerja); sisanya
// Maintenance & hanya SA/HR sampai gelombangnya dikerjakan.
const ARCHIVE_READY = new Set(ARCHIVE_SECTIONS.map((section) => section.slug));
// D-054 / OD-6 (Arsip 1c): Keluarga & Bank = data sensitif → hanya SA / pemegang grant baca.
const ARCHIVE_GRANTED: Record<string, (me: Me) => boolean> = {
  keluarga: access.readFamilyArchive,
  bank: access.readBankArchive,
};
/** Item halaman master data dari konfigurasi organisasi (D-049). */
const masterPage = (kind: (typeof MASTER_DATA_PAGES)[number]["kind"]): NavItem => {
  const page = MASTER_DATA_PAGES.find((p) => p.kind === kind);
  if (!page) throw new Error(`Halaman master data tidak dikenal: ${kind}`);
  return {
    id: `master-${page.kind}`,
    label: page.label,
    to: `${MASTER_DATA_BASE}/${page.slug}`,
    icon: page.icon,
    visible: access.viewMasterData,
    keywords: "master data organisasi",
  };
};

/** Induk berlipat master data; tujuan induk = anak pertama. */
const masterFolder = (
  id: string,
  label: string,
  icon: LucideIcon,
  children: NavItem[],
): NavItem => ({
  id,
  label,
  to: children[0]?.to ?? MASTER_DATA_BASE,
  icon,
  children,
});

const archive = (id: string, label: string, icon: LucideIcon, keywords = ""): NavItem =>
  // D-057, ARS-D7–D13: Riwayat Peringatan punya halaman & saklar sendiri (FEATURES.discipline).
  id === "peringatan"
    ? {
        id,
        label,
        to: "/personal/arsip/peringatan",
        icon,
        visible: FEATURES.discipline ? access.viewWarningLetters : manage,
        maintenance: !FEATURES.discipline,
        keywords,
      }
    : // ARS-D1–D6: Data Assets punya halaman & saklar sendiri (FEATURES.assets).
      id === "aset"
      ? {
          id,
          label,
          to: "/personal/arsip/aset",
          icon,
          visible: FEATURES.assets ? access.viewAssets : manage,
          maintenance: !FEATURES.assets,
          keywords,
        }
      : {
          id,
          label,
          to: `/personal/arsip/${id}`,
          icon,
          visible: !ARCHIVE_READY.has(id) ? manage : (ARCHIVE_GRANTED[id] ?? archiveReader),
          maintenance: !FEATURES.archive || !ARCHIVE_READY.has(id),
          keywords,
        };

export const NAV_GROUPS: NavGroup[] = [
  {
    id: "dashboard",
    label: "Dashboard",
    icon: LayoutDashboard,
    to: "/",
    match: (p) => p === "/",
    visible: (me) => !tmAccess.absenHome(me),
    inTopNav: true,
    sidebar: false,
    sections: [
      {
        id: "overview",
        label: "Ringkasan",
        items: [{ id: "dashboard", label: "Dashboard", to: "/", icon: LayoutDashboard }],
      },
    ],
  },
  {
    // #102 (TM-D30): pengganti Dashboard + Time Management untuk karyawan — semua menu absen,
    // cuti, koreksi, roster, dan lembur ada di halaman absen (/absen/*).
    id: "absen",
    label: "Absen",
    icon: Smartphone,
    to: "/absen",
    match: (p) => p.startsWith("/absen"),
    visible: tmAccess.absenHome,
    inTopNav: true,
    sidebar: false,
    sections: [
      {
        id: "absen",
        label: "Absen",
        items: [
          {
            id: "absen-home",
            label: "Absen",
            to: "/absen",
            icon: Smartphone,
            keywords: "absen masuk pulang selfie cuti izin koreksi roster lembur",
          },
        ],
      },
    ],
  },
  {
    id: "personal",
    // Nama menu tetap "Personal Management" di semua lebar layar (permintaan pengguna 2026-12-01) — jangan disingkat/diterjemahkan.
    label: "Personal Management",
    icon: Users,
    to: `${ACTIVE_BASE}/semua`,
    match: (p) => p.startsWith("/personal"),
    visible: access.personalMenu,
    inTopNav: true,
    sections: [
      {
        // D-038: semua → grup (Internal / Magang / Eksternal) → kategori.
        id: "active",
        label: "Data Karyawan Aktif",
        items: [
          { ...activeItem(ALL_ACTIVE_VIEW), keywords: "karyawan pegawai daftar direktori" },
          ...SIDEBAR_ACTIVE_GROUPS.map(
            (group): NavItem => ({
              id: `group-${group.group.toLowerCase()}`,
              label: group.label,
              to: group.to,
              icon: GROUP_ICONS[group.group] ?? Users,
              ...(group.group === "EXTERNAL" ? { visible: access.viewExternalWorkers } : {}),
              children: group.views.map((view) => activeItem(view)),
            }),
          ),
        ],
      },
      {
        id: "employment",
        label: "Pengelolaan Karyawan",
        items: [
          {
            id: "change-status",
            maintenance: !FEATURES.changeStatus,
            label: "Ubah Status Karyawan",
            to: "/personal/ubah-status",
            icon: ArrowLeftRight,
            visible: manage,
            keywords: "resign phk nonaktifkan pkwt tetap",
          },
          {
            id: "import",
            label: "Import Data Karyawan",
            to: "/personal/import",
            icon: FileUp,
            visible: manage,
            keywords: "unggah excel csv xlsx impor massal",
          },
          {
            id: "activation",
            maintenance: !FEATURES.activation,
            label: "Pengaktifan Karyawan",
            to: "/personal/pengaktifan",
            icon: UserRoundCheck,
            visible: manage,
            keywords: "aktifkan kembali rehire",
          },
          {
            id: "contract-expiring",
            maintenance: !FEATURES.contractExpiring,
            label: "Kontrak Akan Habis",
            to: "/personal/kontrak-akan-habis",
            icon: CalendarClock,
            visible: manage,
            summaryKey: "CONTRACTS_ENDING",
            keywords: "pkwt masa percobaan kontrak habis berakhir perpanjang lewat",
          },
          // PK-D1: prototipe dev-only; saat saklar mati item tidak ada (bukan "Segera").
          ...(FEATURES.appraisalPrototype
            ? [
                {
                  id: "appraisal",
                  label: "Penilaian Kinerja",
                  to: "/personal/penilaian-kinerja",
                  icon: ClipboardCheck,
                  visible: manage,
                  keywords: "penilaian kinerja appraisal evaluasi nilai predikat semester",
                },
              ]
            : []),
          {
            id: "inactive",
            maintenance: !FEATURES.inactiveEmployees,
            label: "Data Karyawan Tidak Aktif",
            to: "/personal/pegawai-tidak-aktif",
            icon: UserX,
            visible: access.viewInactiveEmployees,
            summaryKey: "INACTIVE",
            keywords: "arsip resign keluar",
          },
          {
            id: "structure",
            maintenance: !FEATURES.orgStructure,
            label: "Struktur Organisasi",
            to: "/personal/struktur-organisasi",
            icon: Network,
            keywords: "bagan departemen jabatan atasan",
          },
        ],
      },
      {
        id: "archive",
        label: "Arsip",
        items: [
          // EMP-D12: magang tidak dihitung di Semua Karyawan Aktif; daftarnya di sini (rute tetap di ACTIVE_BASE).
          {
            ...activeItem(INTERNSHIP_VIEW, GraduationCap),
            id: "archive-magang",
            keywords: "magang intern program magang peserta",
          },
          {
            id: "import-magang",
            label: "Import Data Magang",
            to: "/personal/import-magang",
            icon: FileUp,
            visible: manage,
            keywords: "unggah excel csv xlsx impor massal magang intern peserta",
          },
          archive("kontak", "Data Kontak", Contact, "telepon alamat darurat"),
          archive("keluarga", "Data Keluarga", HeartHandshake, "pasangan anak"),
          archive("pendidikan", "Data Pendidikan", GraduationCap, "sekolah kuliah"),
          archive("riwayat-jabatan", "Riwayat Jabatan", History, "mutasi promosi"),
          archive("pelatihan", "Data Pelatihan", Award, "training sertifikat"),
          archive("riwayat-kerja", "Data Riwayat Kerja", BriefcaseBusiness, "pengalaman"),
          archive(
            "aset",
            "Data Assets",
            Package,
            "inventaris aset laptop hp radio kendaraan apd helm seragam bast",
          ),
          archive("file", "Data File", FolderArchive, "dokumen berkas"),
          archive("bank", "Data Bank", Landmark, "rekening"),
          archive(
            "peringatan",
            "Riwayat Peringatan",
            TriangleAlert,
            "sp surat peringatan sp1 sp2 sp3 pelanggaran mangkir disiplin",
          ),
        ],
      },
      {
        id: "reports",
        label: "Laporan & Rekap",
        items: [
          {
            id: "report",
            label: "Laporan",
            to: "/personal/laporan",
            icon: ChartColumn,
            // ARS-D16: batch 1 (headcount & turnover, dokumen kedaluwarsa, kelengkapan, SP aktif).
            visible: FEATURES.reports ? access.viewReports : manage,
            maintenance: !FEATURES.reports,
            keywords:
              "rekap export laporan headcount turnover karyawan keluar dokumen kedaluwarsa kelengkapan data sp",
          },
        ],
      },
    ],
  },
  {
    // D-067–D-071: Time Management (absen PWA, approval hari absen, roster tambang).
    id: "time",
    // Nama menu tetap "Time Management" di semua lebar layar (permintaan pengguna 2026-12-01) — jangan disingkat/diterjemahkan.
    label: "Time Management",
    icon: CalendarClock,
    to: "/time/roster",
    match: (p) => p.startsWith("/time") || p.startsWith("/absen"),
    visible: (me) => tmAccess.viewRoster(me) && !tmAccess.absenHome(me),
    inTopNav: true,
    sections: [
      {
        id: "attendance",
        label: "Absensi",
        items: [
          {
            id: "absen",
            maintenance: !tmOn("tmAbsen"),
            label: "Absen (HP)",
            to: "/absen",
            icon: Smartphone,
            visible: tmAccess.punch,
            keywords: "absen masuk pulang selfie gps kehadiran pwa mobile",
          },
          {
            id: "attendance-days",
            maintenance: !tmOn("tmAttendanceDays"),
            label: "Data Absen Harian",
            to: "/time/absen-harian",
            queueKey: "attendance",
            icon: ClipboardCheck,
            visible: tmAccess.reviewDays,
            keywords: "approval persetujuan absensi kehadiran harian telat label",
          },
          {
            id: "corrections-statements",
            maintenance: !tmOn("tmCorrections"),
            label: "Koreksi & Pernyataan",
            to: "/time/pernyataan",
            queueKey: "corrections",
            icon: FilePenLine,
            visible: tmAccess.correctionsStatements,
            keywords: "koreksi absensi lupa absen surat pernyataan alpha",
          },
          {
            id: "recap",
            maintenance: !tmOn("tmRecap"),
            label: "Rekap & Tutup Periode",
            to: "/time/rekap",
            icon: Sheet,
            visible: tmAccess.viewRecap,
            keywords: "rekap bulanan tutup periode alpha payroll csv",
          },
          {
            // TM-D6: usulan lembur otomatis + persetujuan Atasan & HR + rekap.
            id: "overtime",
            maintenance: !tmOn("tmOvertime"),
            label: "Lembur",
            to: "/time/lembur",
            // TM-D27: usulan lembur (approval) + pengajuan lembur karyawan (diputus HR).
            queueKey: ["overtime", "overtimeClaims"],
            icon: Timer,
            visible: tmAccess.overtime,
            keywords: "lembur overtime jam setara upah rekap persetujuan regular",
          },
        ],
      },
      {
        id: "roster",
        label: "Jadwal",
        items: [
          {
            id: "roster-grid",
            maintenance: !tmOn("tmRoster"),
            label: "Jadwal Bulanan",
            to: "/time/roster",
            icon: CalendarRange,
            keywords: "jadwal shift crew roster tambang",
          },
          {
            id: "roster-changes",
            maintenance: !tmOn("tmRosterChanges"),
            label: "Perubahan Jadwal",
            to: "/time/perubahan-roster",
            queueKey: "rosterChanges",
            icon: Repeat,
            visible: tmAccess.rosterChanges,
            keywords: "tukar shift ganti jadwal swap",
          },
          {
            id: "roster-setup",
            maintenance: !tmOn("tmRosterSetup"),
            label: "Shift, Pola & Crew",
            to: "/time/roster/pengaturan",
            icon: CalendarCog,
            visible: tmAccess.manageRoster,
            keywords: "master shift pola siklus crew anggota import jadwal roster",
          },
          {
            // TM-D28: Pola Kerja = siklus kerja–libur (office 5/2, lapangan non-lokal 13/1 + time off, lokal 6/1).
            id: "work-roster",
            maintenance: !tmOn("tmWorkRoster"),
            label: "Pola Kerja",
            to: "/time/pola-kerja",
            icon: RefreshCcw,
            visible: tmAccess.manageRoster,
            keywords:
              "pola kerja office kantor roster siklus kerja libur time off lokal non-lokal lapangan homebase 13/1 6/1 5/2",
          },
          {
            id: "attendance-locations",
            maintenance: !tmOn("tmAttendanceLocations"),
            label: "Lokasi Absen",
            to: "/time/lokasi-absen",
            icon: MapPinned,
            visible: tmAccess.manageAttendanceLocations,
            keywords: "lokasi absen site geofence radius bebas lokasi karyawan",
          },
        ],
      },
      {
        // D-072: cuti tahunan, izin, sakit.
        id: "leave",
        label: "Cuti & Izin",
        items: [
          {
            id: "leave-mine",
            maintenance: !tmOn("tmLeave"),
            label: "Cuti, Izin & Sakit",
            to: "/time/cuti",
            icon: Plane,
            visible: tmAccess.requestLeave,
            keywords: "cuti tahunan izin sakit pengajuan saldo surat dokter",
          },
          {
            id: "leave-approvals",
            maintenance: !tmOn("tmLeaveApprovals"),
            label: "Persetujuan Cuti",
            to: "/time/persetujuan-cuti",
            queueKey: "leave",
            icon: CalendarCheck,
            visible: tmAccess.decideLeave,
            keywords: "approval persetujuan cuti izin sakit",
          },
          {
            id: "leave-balances",
            maintenance: !tmOn("tmLeaveBalances"),
            label: "Saldo Cuti",
            to: "/time/saldo-cuti",
            icon: Scale,
            visible: tmAccess.manageLeaveBalances,
            keywords: "saldo cuti hutang penyesuaian import",
          },
          {
            id: "leave-master",
            maintenance: !tmOn("tmLeaveMaster"),
            label: "Master Cuti",
            to: "/time/master-cuti",
            icon: BookOpen,
            visible: tmAccess.viewLeaveMaster,
            keywords: "kuota cuti tahunan jenis izin sakit",
          },
        ],
      },
      {
        id: "time-settings",
        label: "Pengaturan",
        items: [
          {
            id: "holidays",
            maintenance: !tmOn("tmHolidays"),
            label: "Kalender Libur",
            to: "/time/kalender",
            icon: CalendarDays,
            keywords: "tanggal merah libur nasional cuti bersama",
          },
          {
            id: "time-config",
            maintenance: !tmOn("tmSettings"),
            label: "Pengaturan",
            to: "/time/pengaturan",
            icon: Settings2,
            visible: tmAccess.viewSettings,
            keywords: "gps akurasi selfie retensi zona waktu",
          },
          {
            // TM-D6: upah per grade (SA ubah; HR ber-grant Biaya lihat).
            id: "grade-wages",
            maintenance: !tmOn("tmGradeWages"),
            label: "Upah Grade",
            to: "/time/upah-grade",
            icon: Wallet,
            visible: tmAccess.viewGradeWages,
            keywords: "upah grade gaji pokok tunjangan tetap lembur per jam biaya",
          },
        ],
      },
    ],
  },
  {
    id: "payroll",
    label: "Payroll",
    icon: Wallet,
    to: "/payroll/slip",
    match: (p) => p === "/payroll" || p.startsWith("/payroll/"),
    visible: (me) => FEATURES.payslip && access.managePayslips(me),
    inTopNav: true,
    sections: [
      {
        id: "payslips",
        label: "Slip Gaji",
        items: [
          {
            id: "payslip-periods",
            label: "Periode Slip Gaji",
            to: "/payroll/slip",
            icon: FileText,
            visible: access.managePayslips,
          },
        ],
      },
    ],
  },
  {
    id: "admin",
    label: "Administrasi",
    icon: KeyRound,
    to: "/akun",
    match: (p) =>
      ["/akun", "/grant", "/audit", "/master-data", "/penerimaan", "/pengajuan-data"].some((base) =>
        p.startsWith(base),
      ),
    visible: access.listAccounts,
    inTopNav: true,
    sections: [
      {
        id: "access",
        label: "Akses & Keamanan",
        items: [
          { id: "accounts", label: "Akun", to: "/akun", icon: Users, visible: access.listAccounts },
          {
            id: "grants",
            label: "Grant izin",
            to: "/grant",
            icon: KeyRound,
            visible: access.manageGrants,
          },
          {
            id: "audit",
            label: "Audit log",
            to: "/audit",
            icon: FileClock,
            visible: access.readAuditLogs,
          },
        ],
      },
      {
        // D-045: penerimaan karyawan baru (SA & HR).
        id: "recruitment",
        label: "Penerimaan",
        items: [
          {
            id: "onboarding",
            maintenance: !FEATURES.onboarding,
            label: "Penerimaan Karyawan Baru",
            to: "/penerimaan",
            icon: UserPlus,
            visible: access.runOnboarding,
            keywords: "onboarding calon karyawan undangan aktivasi impor portal maganghub",
          },
          {
            // D-054 / OD-6: pengajuan perubahan data diri (ESS) menunggu persetujuan.
            id: "data-changes",
            maintenance: !FEATURES.selfService,
            label: "Pengajuan Perubahan Data",
            to: "/pengajuan-data",
            icon: FilePen,
            visible: access.reviewDataChanges,
            keywords: "pengajuan perubahan data ess persetujuan rekening keluarga alamat dokumen",
          },
        ],
      },
      {
        // D-049: master data organisasi (SA kelola, HR lihat). Temuan 2026-10-19: dikelompokkan bab → sub
        // seperti Personal Management (induk berlipat; `to` induk = anak pertama).
        id: "master-data",
        label: "Master Data",
        items: [
          masterFolder("master-group-org", "Organisasi", Building2, [
            masterPage("companies"),
            masterPage("departments"),
            masterPage("positions"),
            {
              // D-051: kursi di bagan organisasi (atasan, garis fungsional, slot).
              id: "master-org-posts",
              label: "Pos jabatan",
              to: `${MASTER_DATA_BASE}/pos-jabatan`,
              icon: Workflow,
              visible: access.viewMasterData,
              keywords: "pos jabatan bagan org chart slot vacant kosong atasan fungsional",
            },
            masterPage("work-locations"),
            // EMP-D6: Homebase / Point of Hire.
            masterPage("homebases"),
          ]),
          masterFolder("master-group-employment", "Kepegawaian", IdCard, [
            masterPage("employment-statuses"),
            {
              // ORG-D8: Grade = Level (level karyawan ikut jabatan; baca saja).
              id: "master-levels",
              label: "Level",
              to: `${MASTER_DATA_BASE}/level`,
              icon: Award,
              visible: access.viewMasterData,
              keywords: "level grade golongan kode hr jabatan",
            },
          ]),
          masterFolder("master-group-archive", "Arsip & Disiplin", FolderArchive, [
            {
              // D-055: katalog jenis dokumen karyawan (masa berlaku, sensitif, wajib).
              id: "master-document-types",
              maintenance: !FEATURES.archive,
              label: "Jenis dokumen",
              to: `${MASTER_DATA_BASE}/jenis-dokumen`,
              icon: FileText,
              visible: access.viewMasterData,
              keywords: "jenis dokumen berkas file sertifikat masa berlaku kedaluwarsa",
            },
            {
              // ARS-D1/D5/D6: kategori aset per unit & jenis APD/seragam.
              id: "master-assets",
              maintenance: !FEATURES.assets,
              label: "Aset & APD",
              to: `${MASTER_DATA_BASE}/aset`,
              icon: Package,
              visible: access.viewMasterData,
              keywords: "kategori aset jenis apd helm sepatu safety seragam masa ganti",
            },
            {
              // ARS-D8/D12: jenis pelanggaran SP + masa berlaku bawaan.
              id: "master-violation-types",
              maintenance: !FEATURES.discipline,
              label: "Jenis Pelanggaran",
              to: `${MASTER_DATA_BASE}/jenis-pelanggaran`,
              icon: TriangleAlert,
              visible: FEATURES.discipline ? access.viewDisciplineMasters : access.viewMasterData,
              keywords: "jenis pelanggaran surat peringatan sp masa berlaku mangkir",
            },
          ]),
        ],
      },
    ],
  },
  {
    id: "me",
    label: "Akun Saya",
    icon: UserRound,
    to: "/profil",
    match: (p) => p.startsWith("/profil") || p.startsWith("/notifikasi") || p.startsWith("/ess"),
    visible: () => true,
    inTopNav: false,
    sections: [
      {
        id: "me",
        label: "Akun Saya",
        items: [
          { id: "profile", label: "Profil", to: "/profil", icon: UserRound },
          { id: "notifications", label: "Notifikasi", to: "/notifikasi", icon: Bell },
          {
            id: "ess",
            maintenance: !FEATURES.selfService,
            label: "Layanan Mandiri",
            to: "/ess",
            icon: Clock,
            keywords:
              "ess absensi cuti slip gaji data diri pengajuan perubahan rekening keluarga dokumen",
          },
        ],
      },
    ],
  },
];

const isVisible = (me: Me, item: { visible?: (me: Me) => boolean }) => item.visible?.(me) ?? true;

/** Kelompok beserta seksi/item yang boleh dilihat akun ini (seksi kosong dibuang). */
export function visibleGroups(me: Me): NavGroup[] {
  return NAV_GROUPS.filter((group) => group.visible(me))
    .map((group) => ({
      ...group,
      sections: group.sections
        .map((section) => ({
          ...section,
          items: section.items
            .filter((item) => isVisible(me, item))
            .map((item) => ({
              ...item,
              ...(item.children
                ? { children: item.children.filter((child) => isVisible(me, child)) }
                : {}),
            }))
            // Induk berlipat yang semua anaknya tersembunyi tidak ditampilkan.
            .filter((item) => !item.children || item.children.length > 0),
        }))
        .filter((section) => section.items.length > 0),
    }))
    .filter((group) => group.sections.length > 0);
}

export function activeGroup(groups: NavGroup[], pathname: string): NavGroup | undefined {
  return groups.find((group) => group.match(pathname));
}

export interface ActiveTrail {
  group: NavGroup;
  section: NavSection;
  item: NavItem;
  child?: NavItem;
}

/** Jejak aktif untuk breadcrumb & penanda sidebar (kecocokan terpanjang). */
export function activeTrail(groups: NavGroup[], pathname: string): ActiveTrail | undefined {
  let best: ActiveTrail | undefined;
  let bestLength = -1;
  const consider = (trail: ActiveTrail, to: string) => {
    const hit = to === "/" ? pathname === "/" : pathname === to || pathname.startsWith(`${to}/`);
    if (hit && to.length > bestLength) {
      best = trail;
      bestLength = to.length;
    }
  };
  for (const group of groups) {
    for (const section of group.sections) {
      for (const item of section.items) {
        // Induk berlipat tidak punya halaman sendiri: `to`-nya = salah satu anak, jadi anak yang dipilih.
        if (!item.children?.length) consider({ group, section, item }, item.to);
        for (const child of item.children ?? [])
          consider({ group, section, item, child }, child.to);
      }
    }
  }
  // Rute turunan tanpa item sendiri (mis. slug tak dikenal) tetap ikut "Semua Karyawan Aktif".
  if (!best && pathname.startsWith(ACTIVE_BASE)) {
    const group = groups.find((g) => g.id === "personal");
    const section = group?.sections.find((s) => s.id === "active");
    const item = section?.items[0];
    if (group && section && item) best = { group, section, item };
  }
  return best;
}

export interface FlatNavEntry {
  group: NavGroup;
  section: NavSection;
  item: NavItem;
  parent?: NavItem;
}

/** Semua tujuan navigasi (untuk pencarian cepat). */
export function flattenNav(groups: NavGroup[]): FlatNavEntry[] {
  const entries: FlatNavEntry[] = [];
  for (const group of groups) {
    for (const section of group.sections) {
      for (const item of section.items) {
        if (item.children?.length) {
          for (const child of item.children)
            entries.push({ group, section, item: child, parent: item });
        } else entries.push({ group, section, item });
      }
    }
  }
  return entries;
}
