# Codemap — Portal Karyawan (ESS) + modul `request` — **RENCANA**

> **Belum ada kode** (2026-11-30). Isi file ini = struktur **usulan** dari [features/ess/design.md](../features/ess/design.md) §7, §9, §11; diperbarui menjadi peta nyata saat E0–E3 dikerjakan. Struktur standar modul: [CODEMAP §4](../CODEMAP.md#4-struktur-standar-modul-appsapisrcmodulesmodul) · peta modul: [CODEMAP §5](../CODEMAP.md#5-peta-modul). Fitur pemakai: [ess](../features/ess/README.md). Slip gaji (E1) ada di [codemap payroll](payroll.md).

## Web — Portal Karyawan (E0)

| Lokasi (usulan) | Isi |
|---|---|
| `apps/web/src/features/ess/` | shell portal + bottom nav (Beranda/Absen/Pengajuan/Slip/Profil), Beranda, hub Pengajuan, tab Slip (E1), Profil (isi `pages/ess-page.tsx` lama) |
| `apps/web/src/app/router.tsx` | rute `/absen/*` disusun ulang (index = Beranda; layar absen `/absen/kehadiran`, usulan); `/ess` → `/absen/profil`; alamat lama dialihkan |
| `apps/web/src/features/time-management/` | **tetap** (halaman absen, cuti, koreksi, lembur milik Mat dipasang ke portal, tidak dipindah; ESS-D5) |
| `apps/web/src/app/feature-flags.ts` | saklar baru (ESS-OD2, usulan `essPortal`, `reimbursement`, `adminRequests`; `payslip` di payroll) |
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

Approval: nilai enum `ApprovalSubjectType.REIMBURSEMENT` (skema `approval`). Storage: bucket private usulan `ess-attachments` (ESS-OD3).
