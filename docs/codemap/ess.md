# Codemap — Portal Karyawan (ESS) + modul `request` — E0 web ✔ lokal, E1–E3 **RENCANA**

> **Belum ada kode** (2026-11-30). Isi file ini = struktur **usulan** dari [features/ess/design.md](../features/ess/design.md) §7, §9, §11; diperbarui menjadi peta nyata saat E0–E3 dikerjakan. Struktur standar modul: [CODEMAP §4](../CODEMAP.md#4-struktur-standar-modul-appsapisrcmodulesmodul) · peta modul: [CODEMAP §5](../CODEMAP.md#5-peta-modul). Fitur pemakai: [ess](../features/ess/README.md). Slip gaji (E1) ada di [codemap payroll](payroll.md).

## Web — Portal Karyawan (E0)

| Lokasi (usulan) | Isi |
|---|---|
| `apps/web/src/features/ess/` | shell portal + bottom nav (Beranda/Absen/Pengajuan/Slip/Profil), Beranda, hub Pengajuan, tab Slip (E1), Profil (isi `pages/ess-page.tsx` lama) |
| `apps/web/src/app/router.tsx` | rute `/absen/*` disusun ulang (index = Beranda; layar absen `/absen/kehadiran`, usulan); `/ess` → `/absen/profil`; alamat lama dialihkan |
| `apps/web/src/features/time-management/` | **tetap** (halaman absen, cuti, koreksi, lembur milik Mat dipasang ke portal, tidak dipindah; ESS-D5) |
| `apps/web/src/app/feature-flags.ts` | saklar baru (ESS-D8: `essPortal`, `reimbursement`, `adminRequests`; `payslip` di payroll) |
| `apps/web/src/features/request/` | admin antrean reimbursement & form administrasi + master kategori/jenis (E2–E3) |

Yang ada sekarang (dasar E0): `apps/web/src/features/ess/pages/ess-page.tsx` (Layanan Mandiri `/ess`, saklar `selfService`, D-054), PWA `/absen` di `router.tsx` (`tmAccess.punch`, `pages.mobileShell`), beranda absen TM-D30.

## API — modul `request` (E2–E3; nama usulan)

| Lapisan | File (usulan) |
|---|---|
| Routes / contract | `apps/api/src/modules/request/request.routes.ts`, `request.contract.ts` (skema bernama untuk app, MOB-D7/D17) |
| Policy | `request.policy.ts` (murni; test dulu: pemilik, atasan, HR PT, HR_PERSONNEL untuk form administrasi, SA, bukan milik sendiri) |
| Service | `reimbursement.service.ts`, `admin-request.service.ts`, `approval-handler.ts` (subjek `REIMBURSEMENT`, `afterCommit` notifikasi) |
| Repository | `request.repository.ts` |
| Index | `index.ts` |
| Shared | `packages/shared/src/request/` (input, label status) |

## Tabel (skema `request`, usulan)

| Tabel | Isi penting |
|---|---|
| `reimbursement_categories` | nama, aktif, urutan |
| `reimbursements` | karyawan, PT, keperluan, status, total, approval, dibayar (tanggal, oleh, bukti transfer) |
| `reimbursement_items` | tanggal, kategori, keterangan, nominal `Decimal(15,2)`, bukti (path, mime, ukuran) |
| `reimbursement_events` | riwayat transisi append-only |
| `admin_request_types` | jenis form administrasi (bawaan: SKK, Permintaan Dokumen, Lainnya) |
| `admin_requests` | karyawan, PT, jenis, keperluan, lampiran, status, penangan, dokumen balasan, alasan tolak |

Approval: nilai enum `ApprovalSubjectType.REIMBURSEMENT` (skema `approval`). Storage: bucket private usulan `ess-attachments` (ESS-D9).

## Peta nyata E1c (2026-12-01)

- Tab Slip `/absen/slip` = `features/ess/pages/portal-payslip.tsx` (`PortalPayslipPage`, `downloadMyPdf`); rincian
  `/absen/slip/:periodId` = `portal-payslip-detail.tsx` (`PortalPayslipDetailPage`, juga tujuan notifikasi slip); kartu
  Beranda `LatestSlipTile` di `portal-home.tsx`. Data: `features/payroll/api.ts` `useMyPayslips`/`useMyPayslip`
  (`GET /payslips/me`, `/payslips/me/{periodId}`, PDF `/payslips/me/{periodId}/pdf`), tampilan `SlipDetails` (template).
  Test `tests/ess-payslip.test.tsx`, mock `tests/ess-portal-backend.ts` (`payslips`, `pdfAvailable`).

## Peta nyata E0 (2026-11-30)

| File | Isi |
|---|---|
| `apps/web/src/features/ess/portal.ts` | `portalOn()` = `FEATURES.essPortal && tmOn("tmAbsen")` |
| `apps/web/src/features/ess/pages/ess-entry.tsx` | `EssEntry` (`/ess`): akun `tmAccess.punch` + portal → layar bagian Profil (`PORTAL_OLD_TABS[?tab]`, bawaan `/absen/profil/data`); lainnya `EssPage` |
| `apps/web/src/features/ess/pages/portal-home.tsx` | `PortalHomePage` (Beranda, ESS-D16): `TodaySummary` (sapaan + `todayStatus(data, now)` satu kalimat status + satu tombol `startPunch` IN/OUT; istirahat/OFF → "Buka Absen"), `ActionCard` "Perlu tindakan (n)" (`useActionRows`: Lengkapi data, Alpha bisa dikoreksi dari `useMyAttendanceRecord`, `usePersonalTasks` tanpa Clock In/Out & tanpa antrean `/time/*`, "n keputusan menunggu Anda" dari `useTimeQueue`, "Perlu saya nilai/setujui (n)" dari `useAppraisalTasks`, lihat [codemap appraisal](appraisal.md)), `LeaveBalanceTile`, slip terakhir (`payslip`). Hanya mengimpor TM, tidak mengubahnya |
| `apps/web/src/components/form-screen.tsx` | `FormScreen` (ESS-D19): < 768 px layar penuh (‹ Judul, isi gulir, kaki tetap [Kirim]); ≥ 768 px dialog tengah kepala/kaki tetap. Dipakai `data-changes/components/change-dialog.tsx` |
| `apps/web/src/components/file-picker.tsx` | `FilePicker` (ESS-D19): "Pilih foto/berkas", nama + ukuran, Ganti/Hapus; input asli tersembunyi bertaut `id` |
| `apps/web/src/features/ess/pages/portal-requests.tsx` | `PortalRequestsPage` (Pengajuan): `DecisionsCard`, ubin Cuti/Koreksi/Lembur/Reimbursement/Form Administrasi/Ubah Data, `MyRequestsCard` |
| `apps/web/src/features/ess/pages/portal-payslip.tsx` | `PortalPayslipPage` (Slip; E0 = "segera hadir") |
| `apps/web/src/features/ess/pages/portal-profile.tsx` | `PortalProfilePage` (kartu identitas + daftar bagian + tautan web + Keluar, S-9), `PortalProfileSectionPage` (`/absen/profil/:section` → `EssPage embedded only`), `PortalDataChangesPage` (`/absen/pengajuan/ubah-data`, ESS-D17); baris "Penilaian Kinerja Saya" (saklar `appraisal`) → `/absen/profil/penilaian`, halamannya di fitur [appraisal](appraisal.md) |
| `apps/web/src/features/ess/portal.ts` | `portalOn`, `prefersPortal` (ESS-D18: < 768 px / standalone), `PORTAL_OLD_TABS` (tautan `?tab=` lama) |
| `apps/web/src/features/ess/components/my-requests.tsx` | `MyRequestsCard` "Pengajuan saya": `useMyLeave().requests`, `useCorrections("mine")`, `useOvertimeClaims({scope:"me"})` 30 hari, `useMyDataChanges` → urut `createdAt` turun, 10 teratas |
| `apps/web/src/features/time-management/components/home-insights.tsx` | + `LeaveBalanceTile` (saldo cuti bersama beranda absen & Beranda portal) |
| `apps/web/src/features/ess/components/portal-ui.tsx` | `PortalCard`, `PortalTile` (tanpa `to` = "Segera"), `DecisionsCard` (`useTimeQueue`) |
| `apps/web/src/features/ess/pages/ess-page.tsx` | + prop `embedded` (sembunyikan judul halaman web) |
| `apps/web/src/features/time-management/pages/absen-page.tsx` | `MobileShell` bercabang `portalOn()`: `PortalBottomNav`, `PORTAL_TAB_ROOTS` (judul tanpa Kembali), ekspor `TodayPanel`, `portalTabFor`; `AbsenHome`/`MenuGrid` prop `portal` |
| `apps/web/src/app/router.tsx`, `route-preload.ts` | `/absen` index → Beranda portal, `kehadiran`, `pengajuan`, `slip`, `profil` portal; `/ess` → `essEntry` |
| `apps/web/src/app/feature-flags.ts` | `essPortal`, `payslip`, `reimbursement`, `adminRequests` (ESS-D8) |
| Test | `apps/web/tests/ess-portal.test.tsx`, `ess-portal-off.test.tsx`, `ess-portal-backend.ts` (backend palsu), `employee-absen-home.test.tsx` |
