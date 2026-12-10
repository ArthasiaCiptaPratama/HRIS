import { describe, expect, test } from "bun:test";
import {
  annualShortfall,
  DEFAULT_TIME_SETTINGS,
  isLeaveYearExpired,
  LEAVE_CARRY_UNTIL_MARCH,
  LEAVE_LOCATION_STATUS_LABELS,
  leaveBalanceLastDay,
  leaveCompensation,
  leaveExpireFrom,
  leaveLocationPhotoInputSchema,
  leaveRequestInputSchema,
  leaveResubmitDeadline,
  leaveShortfallMessage,
  leaveTypeInputSchema,
  timeSettingsSchema,
} from "../src/index.ts";

// TM-D9 (grill pemilik projek 2026-10-21) + TM-D104 (hangus 31 Maret berikutnya), ajukan ulang ≤ 6 bulan, uang pengganti.
describe("hangus saldo cuti", () => {
  test("TM-D104: semua saldo (termasuk 2026) masih berlaku s.d. 31 Maret tahun berikutnya", () => {
    expect(leaveBalanceLastDay(2026)).toBe("2027-03-31");
    expect(leaveBalanceLastDay(2025)).toBe("2026-03-31");
    expect(isLeaveYearExpired(2026, "2027-01-01")).toBe(false);
    expect(isLeaveYearExpired(2026, "2027-03-31")).toBe(false);
    expect(isLeaveYearExpired(2026, "2027-04-01")).toBe(true);
    expect(isLeaveYearExpired(2025, "2026-03-31")).toBe(false);
    expect(isLeaveYearExpired(2025, "2026-04-01")).toBe(true);
  });
  test("TM-D108: satu saklar; mati → kembali ke hangus 31 Desember tahunnya (TM-D9)", () => {
    expect(LEAVE_CARRY_UNTIL_MARCH).toBe(true);
    expect(leaveExpireFrom()).toBe("04-01");
    expect(leaveBalanceLastDay(2026, false)).toBe("2026-12-31");
    expect(isLeaveYearExpired(2026, "2026-12-31", false)).toBe(false);
    expect(isLeaveYearExpired(2026, "2027-01-01", false)).toBe(true);
    expect(leaveExpireFrom(false)).toBe("01-01");
  });
});

describe("batas pengajuan ulang 6 bulan", () => {
  test.each([
    ["2026-10-21", "2027-04-21"],
    ["2026-08-31", "2027-02-28"],
    ["2027-08-31", "2028-02-29"],
    ["2026-01-15", "2026-07-15"],
    ["2026-12-31", "2027-06-30"],
  ])("ditolak %s → paling lambat %s", (rejected, deadline) => {
    expect(leaveResubmitDeadline(rejected)).toBe(deadline);
  });
});

describe("uang penggantian hak cuti", () => {
  test("8 hari × 7,2 jt ÷ 21 (5 hari) dan ÷ 25 (6 hari); minus → 0", () => {
    expect(leaveCompensation(8, 5_700_000, 1_500_000, "FIVE_DAY")).toBe(2_742_857);
    expect(leaveCompensation(8, 5_700_000, 1_500_000, "SIX_DAY")).toBe(2_304_000);
    expect(leaveCompensation(-2, 5_700_000, 1_500_000, "SIX_DAY")).toBe(0);
  });
});

// TM-D50: hutang cuti baru tidak dibolehkan.
describe("saldo cuti tidak cukup", () => {
  test("kekurangan = pemotongan − saldo positif; hutang dihitung 0", () => {
    expect(annualShortfall(3, 5)).toBe(0);
    expect(annualShortfall(3, 3)).toBe(0);
    expect(annualShortfall(3, 1)).toBe(2);
    expect(annualShortfall(2, -2)).toBe(2);
    expect(annualShortfall(0, -2)).toBe(0);
  });

  test("pesan cuti tahunan & kelebihan izin; saldo minus ditulis (hutang)", () => {
    expect(
      leaveShortfallMessage({ category: "ANNUAL", year: 2098, available: 1, required: 3 }),
    ).toBe(
      "Saldo cuti tahunan 2098 tidak cukup: sisa 1 hari, dibutuhkan 3 hari. Kurangi jumlah hari atau pilih jenis lain.",
    );
    expect(
      leaveShortfallMessage({ category: "ANNUAL", year: 2098, available: -2, required: 1 }),
    ).toContain("sisa -2 hari (hutang)");
    // TM-D104: memakai sisa tahun lalu → kedua tahun disebut.
    expect(
      leaveShortfallMessage({
        category: "ANNUAL",
        year: 2099,
        fromYear: 2098,
        available: 2,
        required: 3,
      }),
    ).toStartWith("Saldo cuti tahunan 2098 + 2099 tidak cukup: sisa 2 hari");
    expect(
      leaveShortfallMessage({
        category: "PERMIT",
        year: 2098,
        available: 0,
        required: 2,
        maxDaysPerRequest: 1,
      }),
    ).toBe(
      "Izin melebihi jatah 1 hari; kelebihan 2 hari memotong cuti tahunan, tetapi sisa saldo 2098 hanya 0 hari.",
    );
  });
});

// TM-D65–D73: lampiran wajib, Izin keluar kota (jatah 0), foto lokasi, saklar server.
describe("foto lokasi & Izin keluar kota", () => {
  test("izin jatah 0: pesan saldo kurang menyebut seluruh hari memotong cuti tahunan", () => {
    expect(
      leaveShortfallMessage({
        category: "PERMIT",
        year: 2098,
        available: 1,
        required: 3,
        maxDaysPerRequest: 0,
        typeName: "Izin keluar kota",
      }),
    ).toBe(
      "Izin keluar kota memotong cuti tahunan untuk seluruh harinya (3 hari), tetapi sisa saldo 2098 hanya 1 hari.",
    );
  });

  test("Master Cuti menerima jatah 0 (tidak minus); requiresLocationPhoto opsional", () => {
    const base = {
      code: "IZIN_KELUAR_KOTA",
      name: "Izin keluar kota",
      category: "PERMIT",
      documentRequiredAfterDays: 0,
      isActive: true,
    };
    expect(leaveTypeInputSchema.safeParse({ ...base, maxDaysPerRequest: 0 }).success).toBe(true);
    expect(leaveTypeInputSchema.safeParse({ ...base, maxDaysPerRequest: -1 }).success).toBe(false);
    expect(
      leaveTypeInputSchema.safeParse({ ...base, maxDaysPerRequest: 0, requiresLocationPhoto: true })
        .data?.requiresLocationPhoto,
    ).toBe(true);
  });

  test("saklar kewajiban foto lokasi bawaan MATI; pengaturan lama tanpa kunci tetap valid", () => {
    expect(DEFAULT_TIME_SETTINGS.leaveLocationPhotoRequired).toBe(false);
    const { leaveLocationPhotoRequired: _omit, ...old } = DEFAULT_TIME_SETTINGS;
    expect(timeSettingsSchema.parse(old).leaveLocationPhotoRequired).toBe(false);
  });

  test("input foto: koordinat & akurasi divalidasi; waktu tidak dikirim klien", () => {
    const ok = {
      photoPath: "dev/leave-location/x/abc.jpg",
      latitude: -3.3,
      longitude: 114.6,
      accuracyM: 12,
    };
    expect(leaveLocationPhotoInputSchema.safeParse(ok).success).toBe(true);
    expect(leaveLocationPhotoInputSchema.safeParse({ ...ok, latitude: 91 }).success).toBe(false);
    expect(leaveLocationPhotoInputSchema.safeParse({ ...ok, accuracyM: -1 }).success).toBe(false);
    expect(
      leaveRequestInputSchema.safeParse({
        leaveTypeId: crypto.randomUUID(),
        startDate: "2098-01-01",
        endDate: "2098-01-01",
        reason: "Uji foto",
        locationPhoto: ok,
      }).success,
    ).toBe(true);
    expect(LEAVE_LOCATION_STATUS_LABELS).toMatchObject({
      PENDING: "Belum",
      PRESENT: "Ada",
      MISSING: "Tidak ada",
    });
  });
});
