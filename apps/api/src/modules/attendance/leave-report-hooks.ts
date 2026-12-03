import type { Prisma } from "../../generated/prisma/client.ts";

// TM-D38/D41: titik sambung lapor cepat (modul leave) ke Alpha harian & Tutup Periode. Leave mendaftarkan
// implementasinya saat wiring; attendance tidak meng-import leave (arah dependensi tetap leave → attendance).
// Tanpa pendaftaran, attendance berperilaku seperti sebelumnya. Sengaja tanpa import modul lain (tanpa siklus).

type Tx = Prisma.TransactionClient;
type AfterCommit = (task: () => Promise<unknown>) => void;

/** Laporan yang hasil otomatisnya diterapkan lebih awal saat Tutup Periode (TM-D41). */
export interface QuickReportCloseItem {
  reportId: string;
  employeeId: string;
  /** Hari kerja laporan (yang akan dicatat cuti). */
  dates: string[];
  /** Jenis yang berlaku saat diputus otomatis (TM-D42). */
  typeName: string;
  /** UNCOMPLETED = belum ada alasan; PENDING_DECISION = sudah dilengkapi, belum diputus. */
  source: "UNCOMPLETED" | "PENDING_DECISION";
}

export interface LeaveReportHooks {
  /**
   * Hari yang tidak boleh menjadi Alpha: laporan "Menunggu alasan" atau yang pengajuannya masih menunggu
   * keputusan (keputusan otomatis hari ke-7 pasti menyelesaikannya). Kunci `employeeId|YYYY-MM-DD`.
   */
  excludedDates(input: { employeeIds?: string[]; from: string; to: string }): Promise<Set<string>>;
  /** Pratinjau Tutup Periode: laporan PT ini yang menyentuh rentang dan akan diputus otomatis. */
  previewBeforeClose(companyId: string, from: string, to: string): Promise<QuickReportCloseItem[]>;
  /** Di transaksi Tutup Periode: terapkan keputusan otomatis lebih awal. Mengembalikan jumlah laporan. */
  applyBeforeClose(
    tx: Tx,
    input: { companyId: string; from: string; to: string; now: Date; afterCommit: AfterCommit },
  ): Promise<number>;
}

let hooks: LeaveReportHooks | null = null;

/** Dipanggil modul leave saat wiring (registerLeaveIntegrations). */
export function registerLeaveReportHooks(next: LeaveReportHooks) {
  hooks = next;
}

export const leaveReportHooks = (): LeaveReportHooks | null => hooks;
