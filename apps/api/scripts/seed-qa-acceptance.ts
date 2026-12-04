// Skenario UAT Time Management untuk Rina (karyawan), Joko (jetty/JT), atasan Budi, & HR — HANYA DB & Auth
// LOKAL (guard-local-db di script package + assertLocal di bawah).
//
//   bun run --cwd apps/api db:seed:acceptance              reset lingkup sendiri + isi ulang relatif ke hari ini
//   bun run --cwd apps/api db:seed:acceptance -- --reset   hanya reset lingkup sendiri lalu berhenti
//
// Prasyarat: db:seed (jabatan bagan ACP), db:seed:time -- --demo --accounts & db:seed:qa (karyawan TMDEMO-*,
// akun lokal, lokasi demo).
// Lingkup reset (baris lain TIDAK disentuh): data transaksi karyawan TMDEMO-EMP (Rina), TMDEMO-MGR (Budi),
//   TMDEMO-JT (Joko) — absen/punch, lembur (usulan/perintah/klaim), koreksi, pernyataan, tukar shift, edit
//   roster, cuti/lapor cepat/saldo, roster, crew member, approval yang mereka ajukan; notifikasi & layout
//   dashboard 6 akun skenario (EMAILS); shift/pola/crew/tanggal merah bernama "… (Uji QA)". Tidak ada lagi
//   hapus "yatim" se-DB. Akun, user Auth, karyawan (termasuk TMDEMO-JT), grant, audit tetap.
// Mengubah master bersama di DB lokal: upah grade Staf/Staf Senior/Supervisor/Manajer/Direktur, serta jabatan
//   (positionId, lewat kunci pos/unit eksplisit; orgPostId tidak disentuh) & grade TMDEMO-EMP/JT/LAP/EXIT/MGR
//   (tidak dikembalikan oleh --reset).
// Isi: tanggal merah H-3 & H+4; Rina shift UQA 08–17 (Mulai istirahat 12–13), riwayat H-8..H-1 (telat,
//   pulang darurat, lembur hari OFF, tanggal merah, hari kerja, istirahat lebih), hari ini OFF, cuti H+6..H+7;
//   Joko shift UJT 07–15 aturan JT (lembur rutin 60 mnt, istirahat dibayar, Mulai istirahat 11–12), kerja
//   H-5..H-1 pulang 15.00 (1 j lembur rutin/hari; H-3 tanggal merah), hari ini kerja. Semua approval menunggu.
// Password akun baru (jetty.lokal, hr.kepegawaian) = password karyawan.lokal (hash disalin di Auth lokal, tidak
// pernah dibaca/dicetak); bila karyawan.lokal tidak ada di Auth lokal, pakai env DEV_ACCOUNT_PASSWORD (≥ 12).
// Email/push TIDAK dikirim: createApp dipasang dengan pengirim log, push & Drive nonaktif. Storage = Supabase
// Storage LOKAL (selfie diunggah sungguhan; objek menumpuk di prefix lokal, tidak dihapus reset).
import { createClient } from "@supabase/supabase-js";
import { SQL } from "bun";
import { createApp } from "../src/app.ts";
import { disconnectPrisma, getPrisma } from "../src/core/db.ts";
import { createLogSender } from "../src/core/email.ts";
import { UNCONFIGURED_DRIVE } from "../src/core/google-drive.ts";
import { createLogger } from "../src/core/logger.ts";
import { UNCONFIGURED_PUSH } from "../src/core/push.ts";
import { createSupabaseStorage } from "../src/core/storage.ts";
import { createSupabaseAdmin } from "../src/core/supabase-admin.ts";
import { createSelfieUpload, punch } from "../src/modules/attendance/attendance.service.ts";
import { offsetMinutes } from "../src/modules/attendance/attendance-engine.ts";
import { readTimeSettings } from "../src/modules/attendance/calendar.service.ts";
import { withEmployeeCompanyScope } from "../src/modules/employee/index.ts";
import { loadActor, provisionAccount } from "../src/modules/iam/index.ts";
import { createAttachmentUpload, createLeaveRequest } from "../src/modules/leave/leave.service.ts";
import { hostOf, isRemoteUrl } from "./db-target.ts";

const out = (line: string) => process.stdout.write(`${line}\n`);
const prisma = getPrisma();
const RESET_ONLY = process.argv.includes("--reset");

/** TM-D65: lampiran wajib — PDF kecil buatan seed (tanpa data asli), diunggah ke Storage LOKAL. */
const SEED_PDF = new TextEncoder().encode(
  "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n",
);

const TAG = "(Uji QA)";
const D = (iso: string) => new Date(`${iso}T00:00:00Z`);
const addDays = (iso: string, n: number) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const EMAILS = {
  rina: "karyawan.lokal@arthasia.test",
  budi: "manager.lokal@arthasia.test",
  joko: "jetty.lokal@arthasia.test",
  hrPersonnel: "hr.kepegawaian@arthasia.test",
  hr: "hr.lokal@arthasia.test",
  hrCost: "hr.biaya@arthasia.test",
};

function assertLocal() {
  if (process.env.NODE_ENV === "production") throw new Error("Tidak untuk produksi.");
  for (const key of ["DATABASE_URL", "DIRECT_URL", "SUPABASE_URL"] as const) {
    const value = process.env[key];
    if (!value) throw new Error(`${key} kosong.`);
    if (isRemoteUrl(value)) throw new Error(`${key} bukan lokal (${hostOf(value)}) — dibatalkan.`);
  }
  const authDb =
    process.env.LOCAL_SUPABASE_DB_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
  if (isRemoteUrl(authDb)) throw new Error("LOCAL_SUPABASE_DB_URL bukan lokal — dibatalkan.");
  return authDb;
}

// Hanya baris milik karyawan & akun skenario ini (+ master "(Uji QA)"); urutan aman terhadap FK
// (approval_steps & leave_request_nudges ikut terhapus cascade; leave_reports → leave_requests RESTRICT).
async function reset(employeeIds: string[], accountIds: string[]) {
  const where = { employeeId: { in: employeeIds } };
  const counts: [string, number][] = [];
  const del = async (label: string, run: () => Promise<{ count: number }>) => {
    counts.push([label, (await run()).count]);
  };
  await del("approval", () =>
    prisma.approvalRequest.deleteMany({ where: { requesterEmployeeId: { in: employeeIds } } }),
  );
  // TM-D68: foto lokasi → FK RESTRICT ke laporan & pengajuan, dihapus lebih dulu.
  await del("foto lokasi cuti", () => prisma.leaveLocationPhoto.deleteMany({ where }));
  await del("lapor cepat", () => prisma.leaveReport.deleteMany({ where }));
  await del("klaim lembur", () => prisma.overtimeClaim.deleteMany({ where }));
  await del("perintah lembur", () => prisma.overtimeOrder.deleteMany({ where }));
  await del("edit roster", () => prisma.rosterEditRequest.deleteMany({ where }));
  await del("usulan lembur", () => prisma.overtimeRequest.deleteMany({ where }));
  await del("pernyataan", () => prisma.attendanceStatement.deleteMany({ where }));
  await del("koreksi", () => prisma.attendanceCorrection.deleteMany({ where }));
  await del("tukar shift", () => prisma.rosterChangeRequest.deleteMany({ where }));
  await del("hari absen", () => prisma.attendanceDay.deleteMany({ where }));
  await del("ledger cuti", () => prisma.leaveLedger.deleteMany({ where }));
  // TM-D79: draf tanpa FK ke karyawan → dihapus eksplisit per karyawan seed.
  await del("draf cuti", () => prisma.leaveRequestDraft.deleteMany({ where }));
  await del("cuti", () => prisma.leaveRequest.deleteMany({ where }));
  await del("roster", () => prisma.rosterDay.deleteMany({ where }));
  await del("crew member", () => prisma.crewMember.deleteMany({ where }));
  await del("notifikasi", () =>
    prisma.notification.deleteMany({ where: { recipientAccountId: { in: accountIds } } }),
  );
  await del("layout dashboard", () =>
    prisma.dashboardLayout.deleteMany({ where: { accountId: { in: accountIds } } }),
  );
  const tagged = { where: { name: { endsWith: TAG } } };
  await del(`crew ${TAG}`, () => prisma.crew.deleteMany(tagged));
  await del(`pola ${TAG}`, () => prisma.rosterPattern.deleteMany(tagged));
  await del(`shift ${TAG}`, () => prisma.shift.deleteMany(tagged));
  await del(`tanggal merah ${TAG}`, () => prisma.holiday.deleteMany(tagged));
  return counts.map(([label, n]) => `${label} ${n}`).join(", ");
}

// Jabatan demo lewat kunci eksplisit (kode pos bagan / unit + nama), bukan nama jabatan saja: nama yang
// sama ada di beberapa unit (mis. Operations Manager di "Operasional" grup & "Operasional (CD2)").
type PositionKey = { post: string } | { unit: string; position: string };
const JOBS: [employeeNumber: string, key: PositionKey, grade: string][] = [
  ["TMDEMO-EMP", { post: "ACP-GENADM" }, "Staf"], // Rina — General Admin
  ["TMDEMO-JT", { post: "ACP-CKJET1" }, "Staf"], // Joko — Checker Jetty
  ["TMDEMO-LAP", { post: "ACP-HLBOR1" }, "Staf"], // Dimas — Helper Bor I
  ["TMDEMO-EXIT", { unit: "Human Resources & GA", position: "GA Staff" }, "Staf"], // Sari
  ["TMDEMO-MGR", { unit: "Operasional", position: "Operations Manager" }, "Manajer"], // Budi
];

async function resolvePositions() {
  const ids = new Map<string, string>();
  const missing: string[] = [];
  for (const [employeeNumber, key] of JOBS) {
    if ("post" in key) {
      const post = await prisma.orgPost.findFirst({
        where: { code: key.post, deletedAt: null, position: { deletedAt: null } },
        select: { positionId: true },
      });
      if (post) ids.set(employeeNumber, post.positionId);
      else missing.push(`pos ${key.post}`);
    } else {
      const position = await prisma.position.findFirst({
        where: {
          name: key.position,
          deletedAt: null,
          department: { name: key.unit, deletedAt: null },
        },
        select: { id: true },
      });
      if (position) ids.set(employeeNumber, position.id);
      else missing.push(`jabatan "${key.position}" di unit "${key.unit}"`);
    }
  }
  if (missing.length > 0) {
    throw new Error(
      `Jabatan demo tidak ditemukan: ${missing.join("; ")}. Jalankan db:seed (bagan ACP) lalu ulangi.`,
    );
  }
  return ids;
}

async function main() {
  const authDbUrl = assertLocal();
  out(
    `Seed acceptance (DB ${hostOf(process.env.DATABASE_URL)}, Auth/Storage ${hostOf(process.env.SUPABASE_URL)})`,
  );
  const supabaseUrl = process.env.SUPABASE_URL ?? "";
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";
  if (!serviceRoleKey) throw new Error("SUPABASE_SERVICE_ROLE_KEY kosong.");

  const scenario = await prisma.employee.findMany({
    where: { employeeNumber: { in: ["TMDEMO-EMP", "TMDEMO-MGR", "TMDEMO-JT"] } },
    select: { id: true },
  });
  const scenarioAccounts = await prisma.account.findMany({
    where: { email: { in: Object.values(EMAILS) } },
    select: { id: true },
  });
  if (RESET_ONLY) {
    const summary = await reset(
      scenario.map((e) => e.id),
      scenarioAccounts.map((a) => a.id),
    );
    out(`Reset (${scenario.length} karyawan, ${scenarioAccounts.length} akun): ${summary}.`);
    out("Akun, user Auth, karyawan (termasuk TMDEMO-JT), grant & audit tetap.");
    return;
  }

  // Seperti server API (handler approval, integrasi lembur), tanpa email/push/Drive nyata. Storage
  // dibangun eksplisit dari SUPABASE_URL yang sudah dipastikan lokal di atas.
  const logger = createLogger("info");
  createApp({
    logger,
    emailSender: createLogSender(logger),
    pushSender: UNCONFIGURED_PUSH,
    googleDrive: UNCONFIGURED_DRIVE,
    storage: createSupabaseStorage(supabaseUrl, serviceRoleKey),
  });

  const settings = await readTimeSettings();
  const offset = offsetMinutes(settings.timezone);
  const today = new Date(Date.now() + offset * 60_000).toISOString().slice(0, 10);
  const at = (date: string, hhmm: string) =>
    new Date(Date.parse(`${date}T${hhmm}:00.000Z`) - offset * 60_000);
  const day = (n: number) => addDays(today, n);

  const rina = await prisma.employee.findUnique({ where: { employeeNumber: "TMDEMO-EMP" } });
  const budi = await prisma.employee.findUnique({ where: { employeeNumber: "TMDEMO-MGR" } });
  if (!rina || !budi || !rina.workLocationId) {
    throw new Error(
      "Data demo belum ada — jalankan db:seed:time -- --demo --accounts lalu db:seed:qa.",
    );
  }
  const location = await prisma.workLocation.findUniqueOrThrow({
    where: { id: rina.workLocationId },
  });
  if (location.latitude === null || location.longitude === null)
    throw new Error("Lokasi demo tanpa koordinat.");
  const SITE = { latitude: Number(location.latitude), longitude: Number(location.longitude) };
  // Prasyarat dicek sebelum menulis apa pun.
  const positions = await resolvePositions();
  out(`Jabatan demo ditemukan (${positions.size}/${JOBS.length}).`);
  const sa = await prisma.account.findFirst({ where: { role: "SUPER_ADMIN", isActive: true } });
  if (!sa) {
    throw new Error(
      "Belum ada akun SUPER_ADMIN aktif di DB lokal (pencatat upah grade) — buat dulu dengan bootstrap:super-admin.",
    );
  }

  // Joko (jetty) — tim Budi, data induk seperti Rina.
  const joko =
    (await prisma.employee.findUnique({ where: { employeeNumber: "TMDEMO-JT" } })) ??
    (await prisma.employee.create({
      data: {
        companyId: rina.companyId,
        positionId: rina.positionId,
        employmentStatusId: rina.employmentStatusId,
        workLocationId: rina.workLocationId,
        gradeId: rina.gradeId,
        employeeNumber: "TMDEMO-JT",
        fullName: "Joko Jetty (Demo)",
        joinDate: D("2024-03-04"),
        gender: "MALE",
        managerId: budi.id,
      },
    }));

  // Akun uji baru: password = karyawan.lokal (hash disalin di Auth lokal, tidak pernah dibaca/dicetak);
  // tanpa karyawan.lokal di Auth lokal → DEV_ACCOUNT_PASSWORD (≥ 12 karakter).
  const admin = createSupabaseAdmin(supabaseUrl, serviceRoleKey);
  const fallbackPassword = process.env.DEV_ACCOUNT_PASSWORD ?? "";
  const authDb = new SQL(authDbUrl);
  let jokoAccount: string;
  let personnelAccount: string;
  let passwordFrom: "karyawan.lokal" | "DEV_ACCOUNT_PASSWORD";
  try {
    const source = await authDb`select id from auth.users where email = ${EMAILS.rina}`;
    if (source.length === 0 && fallbackPassword.length < 12) {
      throw new Error(
        `${EMAILS.rina} tidak ada di Auth lokal; isi DEV_ACCOUNT_PASSWORD (≥ 12 karakter) lalu ulangi.`,
      );
    }
    passwordFrom = source.length > 0 ? "karyawan.lokal" : "DEV_ACCOUNT_PASSWORD";
    const ensureAccount = async (
      email: string,
      role: "EMPLOYEE" | "HR_PERSONNEL",
      employeeId: string | null,
    ) => {
      const existing = await admin.findUserByEmail(email);
      const user =
        existing ??
        (await admin.createConfirmedUser(
          email,
          source.length > 0 ? crypto.randomUUID() + crypto.randomUUID() : fallbackPassword,
        ));
      if (source.length > 0) {
        await authDb`update auth.users set encrypted_password = src.encrypted_password
          from auth.users src where src.email = ${EMAILS.rina} and auth.users.id = ${user.id}`;
      }
      await provisionAccount({ authUserId: user.id, email, role, employeeId });
      return existing ? "sudah ada" : "dibuat";
    };
    jokoAccount = await ensureAccount(EMAILS.joko, "EMPLOYEE", joko.id);
    // IAM-D1: HR Kepegawaian (lihat data kerja karyawan PT ACP saja).
    personnelAccount = await ensureAccount(EMAILS.hrPersonnel, "HR_PERSONNEL", null);
  } finally {
    await authDb.close();
  }
  const personnel = await prisma.account.findUniqueOrThrow({
    where: { email: EMAILS.hrPersonnel },
  });
  await prisma.accountCompany.upsert({
    where: { accountId_companyId: { accountId: personnel.id, companyId: rina.companyId } },
    create: { accountId: personnel.id, companyId: rina.companyId },
    update: {},
  });

  const accounts = await prisma.account.findMany({
    where: { email: { in: Object.values(EMAILS) } },
  });
  const accountOf = (email: string) => {
    const a = accounts.find((x) => x.email === email);
    if (!a) throw new Error(`Akun ${email} tidak ada — jalankan db:seed:qa.`);
    return a;
  };
  const summary = await reset(
    [rina.id, budi.id, joko.id],
    accounts.map((a) => a.id),
  );
  out(`Reset lingkup sendiri: ${summary}.`);

  // Upah grade mengikuti kisaran umum industri tambang (pokok + tunjangan tetap per bulan); di atas UMSP
  // batubara Kalsel 2026 Rp3,77 jt. Lalu jabatan & grade karyawan demo disesuaikan dengan pekerjaannya.
  // Mengubah master bersama di DB lokal (tidak dikembalikan oleh --reset).
  const WAGES: [grade: string, basePay: number, fixedAllowance: number][] = [
    ["Staf", 5_700_000, 1_500_000],
    ["Staf Senior", 8_000_000, 2_000_000],
    ["Supervisor", 14_000_000, 4_000_000],
    ["Manajer", 30_000_000, 8_000_000],
    ["Direktur", 100_000_000, 25_000_000],
  ];
  const grades = new Map<string, string>();
  for (const [name, basePay, fixedAllowance] of WAGES) {
    const grade =
      (await prisma.grade.findFirst({ where: { name, deletedAt: null } })) ??
      (await prisma.grade.create({ data: { name } }));
    grades.set(name, grade.id);
    await prisma.gradeWage.upsert({
      where: { gradeId: grade.id },
      create: { gradeId: grade.id, basePay, fixedAllowance, updatedByAccountId: sa.id },
      update: { basePay, fixedAllowance, updatedByAccountId: sa.id },
    });
  }
  // Hanya positionId & gradeId; orgPostId tidak disentuh.
  for (const [employeeNumber, , gradeName] of JOBS) {
    await prisma.employee.updateMany({
      where: { employeeNumber },
      data: {
        positionId: positions.get(employeeNumber) as string,
        gradeId: grades.get(gradeName) as string,
      },
    });
  }
  out("Upah grade & jabatan karyawan demo disesuaikan.");

  // Tanggal merah uji & shift.
  await prisma.holiday.createMany({
    data: [
      { date: D(day(-3)), kind: "NATIONAL", name: `Tanggal Merah ${TAG}` },
      { date: D(day(4)), kind: "NATIONAL", name: `Tanggal Merah ${TAG}` },
    ],
  });
  const uqa = await prisma.shift.create({
    data: {
      companyId: rina.companyId,
      code: "UQA",
      name: `Kantor 08–17 ${TAG}`,
      startMinute: 480,
      endMinute: 1020,
      breakMin: 60,
      breakPaid: false,
      breakStartMinute: 720,
      breakEndMinute: 780,
      color: "#0ea5e9",
    },
  });
  const ujt = await prisma.shift.create({
    data: {
      companyId: rina.companyId,
      code: "UJT",
      name: `Jetty Pagi 07–15 ${TAG}`,
      startMinute: 420,
      endMinute: 900,
      breakMin: 60,
      breakPaid: true,
      regularOvertimeMin: 60,
      breakStartMinute: 660,
      breakEndMinute: 720,
      color: "#f59e0b",
    },
  });
  // Pola menentukan rumus lembur (5 hari / 6 hari); hari roster MANUAL tidak ditimpa pola.
  const crewOf = async (name: string, steps: string[]) => {
    const pattern = await prisma.rosterPattern.create({
      data: { companyId: rina.companyId, name: `${name} ${TAG}`, steps },
    });
    return prisma.crew.create({
      data: {
        companyId: rina.companyId,
        workLocationId: location.id,
        name: `${name} ${TAG}`,
        patternId: pattern.id,
        cycleStartDate: D(day(-8)),
      },
    });
  };
  const rinaCrew = await crewOf("Kantor 5+2", ["UQA", "UQA", "UQA", "UQA", "UQA", "OFF", "OFF"]);
  const jokoCrew = await crewOf("Jetty 6+1", ["UJT", "UJT", "UJT", "UJT", "UJT", "UJT", "OFF"]);

  // Roster: Rina OFF H-5, H-4, hari ini, H+2, H+3; Joko kerja H-5..hari ini, OFF H+1.
  const rinaOff = new Set([-5, -4, 0, 2, 3, 9, 10]);
  const jokoOff = new Set([-8, -7, -6, 1, 8]);
  const roster = [];
  for (let n = -8; n <= 14; n++) {
    roster.push(
      {
        employeeId: rina.id,
        workDate: D(day(n)),
        shiftId: rinaOff.has(n) ? null : uqa.id,
        crewId: rinaCrew.id,
        source: "MANUAL" as const,
      },
      {
        employeeId: joko.id,
        workDate: D(day(n)),
        shiftId: jokoOff.has(n) ? null : ujt.id,
        crewId: jokoCrew.id,
        source: "MANUAL" as const,
      },
    );
  }
  await prisma.rosterDay.createMany({ data: roster });

  // Saldo cuti Rina & Joko: jatah 12 hari untuk setiap tahun yang disentuh hari ini & cuti H+6..H+7
  // (saldo per tahun kalender), sehingga cuti 2 hari tidak pernah melebihi saldo walau melewati tahun baru.
  const years = [...new Set([today, day(6), day(7)].map((d) => Number(d.slice(0, 4))))];
  await prisma.leaveLedger.createMany({
    data: [rina, joko].flatMap((e) =>
      years.map((year) => ({
        employeeId: e.id,
        companyId: e.companyId,
        year,
        kind: "GRANT" as const,
        days: 12,
        note: `Jatah uji ${TAG}`,
      })),
    ),
  });

  // Riwayat absen lewat service asli (approval & usulan lembur terbentuk seperti dari HP).
  const ctxOf = async (email: string) => {
    const account = accountOf(email);
    const actor = await loadActor(account.authUserId);
    if (!actor) throw new Error(`Aktor ${email} tidak termuat.`);
    return { actor: await withEmployeeCompanyScope(actor), userAgent: "seed-qa-acceptance" };
  };
  // Klien "HP": unggah selfie ke URL bertanda tangan di Storage lokal (sudah dipastikan oleh assertLocal).
  const storage = createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false } });
  const selfie = await Bun.file(new URL("./assets/qa-selfie.jpg", import.meta.url)).arrayBuffer();
  type Ctx = Awaited<ReturnType<typeof ctxOf>>;
  const punchAt = async (
    ctx: Ctx,
    kind: "IN" | "OUT" | "BREAK_START" | "BREAK_END",
    when: Date,
    extra = {},
  ) => {
    const upload = await createSelfieUpload(ctx, "image/jpeg");
    const { error } = await storage.storage
      .from(upload.bucket)
      .uploadToSignedUrl(upload.path, upload.token, selfie, { contentType: "image/jpeg" });
    if (error) throw new Error(`Unggah selfie gagal: ${error.message}`);
    await punch(
      ctx,
      { kind, ...SITE, accuracyM: 12, selfiePath: upload.path, confirmed: true, ...extra },
      when,
    );
  };
  const workday = async (
    ctx: Ctx,
    date: string,
    times: { in: string; out: string; breakStart?: string; breakEnd?: string },
    reasons: { in?: string; out?: string; offDay?: boolean } = {},
  ) => {
    await punchAt(ctx, "IN", at(date, times.in), {
      ...(reasons.in ? { reason: reasons.in } : {}),
      ...(reasons.offDay ? { offDayOvertime: true } : {}),
    });
    if (times.breakStart) await punchAt(ctx, "BREAK_START", at(date, times.breakStart));
    if (times.breakEnd) await punchAt(ctx, "BREAK_END", at(date, times.breakEnd));
    await punchAt(ctx, "OUT", at(date, times.out), reasons.out ? { reason: reasons.out } : {});
  };

  const rinaCtx = await ctxOf(EMAILS.rina);
  const normal = { breakStart: "12:00", breakEnd: "13:00" };
  await workday(rinaCtx, day(-8), { in: "07:55", out: "17:05", ...normal });
  await workday(
    rinaCtx,
    day(-7),
    { in: "08:40", out: "17:05", ...normal },
    { in: "Ban motor bocor di jalan" },
  );
  await workday(
    rinaCtx,
    day(-6),
    { in: "07:58", out: "14:00", ...normal },
    { out: "Anak sakit, dijemput dari sekolah" },
  );
  await workday(
    rinaCtx,
    day(-5),
    { in: "08:00", out: "13:00" },
    { in: "Lembur hari libur: stok opname gudang", offDay: true },
  );
  await workday(rinaCtx, day(-3), { in: "07:57", out: "17:02", ...normal }, {});
  await workday(rinaCtx, day(-2), { in: "07:56", out: "19:10", ...normal });
  await workday(rinaCtx, day(-1), {
    in: "07:59",
    out: "17:03",
    breakStart: "12:00",
    breakEnd: "13:30",
  });

  // Tepat 07.00–15.00: menit lebih di luar jadwal ikut dibulatkan ke atas per 30 mnt bersama lembur rutin.
  const jokoCtx = await ctxOf(EMAILS.joko);
  for (const n of [-5, -4, -3, -2, -1]) {
    await workday(jokoCtx, day(n), {
      in: "07:00",
      out: "15:00",
      breakStart: "11:00",
      breakEnd: "12:00",
    });
  }

  // Cuti tahunan Rina 2 hari ke depan (menunggu Atasan & HR).
  const annual = await prisma.leaveType.findUniqueOrThrow({ where: { code: "CUTI_TAHUNAN" } });
  const attachment = await createAttachmentUpload(rinaCtx, "application/pdf");
  const { error: attachError } = await storage.storage
    .from(attachment.bucket)
    .uploadToSignedUrl(attachment.path, attachment.token, SEED_PDF, {
      contentType: "application/pdf",
    });
  if (attachError) throw new Error(`Unggah lampiran gagal: ${attachError.message}`);
  await createLeaveRequest(rinaCtx, {
    attachmentPath: attachment.path,
    leaveTypeId: annual.id,
    startDate: day(6),
    endDate: day(7),
    reason: "Acara keluarga di luar kota",
  });

  const overtime = await prisma.overtimeRequest.findMany({
    where: { employeeId: { in: [rina.id, joko.id] } },
    orderBy: [{ employeeId: "asc" }, { workDate: "asc" }],
  });
  out(
    `Selesai (hari ini ${today}, zona ${settings.timezone}). Tanggal merah uji: ${day(-3)}, ${day(4)}.`,
  );
  for (const o of overtime) {
    out(
      `  lembur ${o.employeeId === rina.id ? "Rina" : "Joko"} ${o.workDate.toISOString().slice(0, 10)} ${o.dayType} rutin ${o.regularMin} mnt, usulan ${o.proposedMin} mnt (${Number(o.equivalentHours)} j setara)`,
    );
  }
  out(
    `  Akun jetty.lokal ${jokoAccount}, hr.kepegawaian ${personnelAccount} (password: ${passwordFrom === "karyawan.lokal" ? "sama dengan karyawan.lokal" : "DEV_ACCOUNT_PASSWORD"}).`,
  );
}

try {
  await main();
} catch (error) {
  out(`Gagal: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
} finally {
  await disconnectPrisma();
}
