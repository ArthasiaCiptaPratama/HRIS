import { createHash, randomBytes } from "node:crypto";
import {
  canOnboardCategory,
  EXTERNAL_NOT_EMPLOYEE_MESSAGE,
  jakartaToday,
  linkJoinDateRange,
  ONBOARDING_LINK_MAX_DAYS,
  type OnboardingLinkCreateInput,
  type OnboardingLinkRegisterInput,
  type OnboardingLinkState,
  shiftIsoDate,
} from "@hris/shared";
import { writeAudit } from "../../core/audit.ts";
import { runInBackground } from "../../core/background.ts";
import {
  BusinessRuleError,
  ForbiddenError,
  GoneError,
  NotFoundError,
  RateLimitedError,
} from "../../core/errors.ts";
import { accountEmailsInUse } from "../iam/index.ts";
import { getMasterLookup, positionAllowedForCompany } from "../organization/index.ts";
import * as policy from "./employee.policy.ts";
import * as employeeRepo from "./employee.repository.ts";
import * as repo from "./onboarding.repository.ts";
import { type InvitationDeps, type OnboardingContext, sendNow } from "./onboarding.service.ts";
import * as linkRepo from "./onboarding-link.repository.ts";

// ONB-D11 (design §17.3): link pendaftaran publik. HR membuat link (1 PT + 1 status + jabatan bawaan);
// calon mendaftar tanpa login → calon INVITED + antrean undangan. DB hanya menyimpan hash token.

const HOUR_MS = 60 * 60 * 1000;
/** Rate limit rute publik per jam (design §17.3 "Pengaman"). */
/**
 * Rate limit rute publik per jam (keputusan supervisor 2026-12-21, ralat butir 1): satu wifi kantor/site
 * bisa dipakai banyak pendaftar, jadi pendaftaran BERHASIL hanya dibatasi kuota link. Percobaan gagal atau
 * mencurigakan (validasi, isian jebakan) dibatasi per IP+link; semua percobaan per IP hanya rem kasar bot.
 * Email terpakai dihitung seperti pendaftaran berhasil: hitungan berbeda membuat 429 membocorkan email mana
 * yang terdaftar. Token 32 byte → lihat link cukup batas longgar.
 */
export const PUBLIC_LIMITS = {
  viewPerIp: 300,
  registerAttemptsPerIp: 100,
  registerFailuresPerIpLink: 10,
} as const;
/** Pendaftar yang tidak aktivasi dalam 7 hari dihapus permanen (cron `onboarding-maintenance`). */
export const LINK_REGISTRATION_TTL_DAYS = 7;
const INVALID_LINK = "Link pendaftaran ini tidak berlaku. Hubungi HR untuk mendapatkan link baru.";

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

export function linkState(link: linkRepo.LinkRow, now = new Date()): OnboardingLinkState {
  // ONB-D13: link berstatus eksternal dari sebelum aturan ini tidak berlaku lagi.
  if (link.closedAt || !canOnboardCategory(link.employmentStatus.category)) return "CLOSED";
  if (link.expiresAt <= now) return "EXPIRED";
  if (link.registrationCount >= link.maxRegistrations) return "FULL";
  return "ACTIVE";
}

function linkDto(link: linkRepo.LinkRow, now: Date) {
  return {
    id: link.id,
    name: link.name,
    companyId: link.companyId,
    companyName: link.company.name,
    employmentStatusId: link.employmentStatusId,
    employmentStatusName: link.employmentStatus.name,
    positionId: link.positionId,
    positionName: link.position.name,
    defaultJoinDate: link.defaultJoinDate?.toISOString().slice(0, 10) ?? null,
    maxRegistrations: link.maxRegistrations,
    registrationCount: link.registrationCount,
    expiresAt: link.expiresAt.toISOString(),
    closedAt: link.closedAt?.toISOString() ?? null,
    createdAt: link.createdAt.toISOString(),
    state: linkState(link, now),
  };
}

function assertCanManage(ctx: OnboardingContext) {
  if (!policy.canRunOnboarding(ctx.actor)) throw new ForbiddenError();
}

// ── HR: kelola link ────────────────────────────────────────────────────────────────────────────

export async function listLinks(ctx: OnboardingContext, now = new Date()) {
  assertCanManage(ctx);
  const scope = ctx.actor.companyIds === null ? null : [...ctx.actor.companyIds];
  return (await linkRepo.listLinks(scope)).map((link) => linkDto(link, now));
}

/** Buat link → DTO + URL berisi token (satu-satunya saat token mentah terlihat). */
export async function createLink(
  ctx: OnboardingContext,
  /** Sudah divalidasi skema rute (`onboardingLinkCreateSchema`). */
  input: OnboardingLinkCreateInput,
  appUrl: string,
  now = new Date(),
) {
  assertCanManage(ctx);
  const lookup = await getMasterLookup();
  const live = (map: Map<string, { deleted: boolean }>, id: string) =>
    map.has(id) && !map.get(id)?.deleted;
  const issues: { path: string; message: string }[] = [];
  if (
    !live(lookup.companies, input.companyId) ||
    !policy.canOnboardInCompany(ctx.actor, input.companyId)
  )
    issues.push({
      path: "companyId",
      message: "Perusahaan tidak ditemukan atau di luar cakupan Anda.",
    });
  if (!live(lookup.statuses, input.employmentStatusId))
    issues.push({
      path: "employmentStatusId",
      message: "Status kepegawaian tidak ditemukan atau diarsipkan.",
    });
  else if (!canOnboardCategory(lookup.statuses.get(input.employmentStatusId)?.category))
    issues.push({ path: "employmentStatusId", message: EXTERNAL_NOT_EMPLOYEE_MESSAGE });
  if (!live(lookup.positions, input.positionId))
    issues.push({ path: "positionId", message: "Jabatan tidak ditemukan atau diarsipkan." });
  // D-052: jabatan unit PT lain tidak boleh jadi jabatan awal (pendaftar mewarisinya).
  else if (!positionAllowedForCompany(lookup, input.positionId, input.companyId))
    issues.push({ path: "positionId", message: "Jabatan ini milik unit perusahaan lain." });
  const today = jakartaToday(now);
  if (input.expiresOn < today || input.expiresOn > shiftIsoDate(today, ONBOARDING_LINK_MAX_DAYS))
    issues.push({
      path: "expiresOn",
      message: `Kedaluwarsa paling cepat hari ini dan paling lambat ${ONBOARDING_LINK_MAX_DAYS} hari lagi.`,
    });
  // Tanggal bawaan diisikan ke form publik → harus lolos rentang yang sama dengan isian calon.
  const joinRange = linkJoinDateRange(now);
  if (
    input.defaultJoinDate &&
    (input.defaultJoinDate < joinRange.min || input.defaultJoinDate > joinRange.max)
  )
    issues.push({
      path: "defaultJoinDate",
      message: `Tanggal masuk bawaan harus antara ${joinRange.min} dan ${joinRange.max}.`,
    });
  if (issues.length > 0) throw new BusinessRuleError("Data link belum valid.", issues);

  const token = randomBytes(32).toString("base64url");
  const link = await employeeRepo.withTransaction(async (tx) => {
    const created = await linkRepo.createLink({
      name: input.name,
      companyId: input.companyId,
      employmentStatusId: input.employmentStatusId,
      positionId: input.positionId,
      defaultJoinDate: input.defaultJoinDate
        ? new Date(`${input.defaultJoinDate}T00:00:00.000Z`)
        : null,
      maxRegistrations: input.maxRegistrations,
      // Berlaku s.d. akhir hari `expiresOn` WIB.
      expiresAt: new Date(`${shiftIsoDate(input.expiresOn, 1)}T00:00:00.000+07:00`),
      tokenHash: sha256(token),
      createdBy: ctx.actor.accountId,
    });
    await writeAudit(
      {
        actorAccountId: ctx.actor.accountId,
        requestId: ctx.requestId ?? null,
        ip: ctx.ip ?? null,
        action: "employee.onboarding_link.create",
        entityType: "employee.onboarding_link",
        entityId: created.id,
        after: { companyId: input.companyId, maxRegistrations: input.maxRegistrations },
      },
      tx,
    );
    return created;
  });
  return { ...linkDto(link, now), url: `${appUrl.replace(/\/+$/, "")}/daftar/${token}` };
}

export async function closeLink(ctx: OnboardingContext, id: string, now = new Date()) {
  assertCanManage(ctx);
  const link = await linkRepo.findLink(id);
  if (!link || !policy.canOnboardInCompany(ctx.actor, link.companyId)) throw new NotFoundError();
  if (link.closedAt) return linkDto(link, now);
  const closed = await linkRepo.closeLink(id, now);
  await writeAudit({
    actorAccountId: ctx.actor.accountId,
    requestId: ctx.requestId ?? null,
    ip: ctx.ip ?? null,
    action: "employee.onboarding_link.close",
    entityType: "employee.onboarding_link",
    entityId: id,
  });
  return linkDto(closed, now);
}

// ── Publik (tanpa login) ───────────────────────────────────────────────────────────────────────

/**
 * IP klien untuk rate limit. Di Vercel `x-vercel-forwarded-for`/`x-real-ip` diisi platform; elemen
 * PERTAMA `x-forwarded-for` bisa dikirim klien sendiri, jadi cadangannya elemen TERAKHIR (ditambahkan proxy
 * terdekat).
 */
export function clientIp(header: (name: string) => string | undefined): string {
  const direct = header("x-vercel-forwarded-for") ?? header("x-real-ip");
  if (direct?.trim()) return direct.split(",")[0]?.trim() as string;
  const chain = header("x-forwarded-for")
    ?.split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  return chain?.at(-1) ?? "unknown";
}

const hourAgo = (now: Date) => new Date(now.getTime() - HOUR_MS);

/** Catat percobaan lalu tolak bila sebelumnya sudah `max` dalam sejam. */
async function limit(key: string, max: number, now: Date) {
  const previous = await linkRepo.countHits(sha256(key), hourAgo(now));
  await linkRepo.addHit(sha256(key));
  if (previous >= max) throw new RateLimitedError(HOUR_MS / 1000);
}

// Token (bukan id link) supaya validasi gagal di rute bisa dihitung tanpa membaca DB.
const failureKey = (token: string, ip: string) => sha256(`register-fail:${ip}:${sha256(token)}`);

/** Gerbang awal setiap percobaan daftar: rem kasar per IP + batas percobaan gagal per IP+link. */
async function admitRegistration(token: string, ip: string, now: Date) {
  await limit(`register-ip:${ip}`, PUBLIC_LIMITS.registerAttemptsPerIp, now);
  const failures = await linkRepo.countHits(failureKey(token, ip), hourAgo(now));
  if (failures >= PUBLIC_LIMITS.registerFailuresPerIpLink)
    throw new RateLimitedError(HOUR_MS / 1000);
}

/** Body daftar tidak lolos validasi rute: tetap lewat gerbang, lalu dihitung sebagai percobaan gagal. */
export async function rejectInvalidRegistration(token: string, ip: string, now = new Date()) {
  await admitRegistration(token, ip, now);
  await linkRepo.addHit(failureKey(token, ip));
}

async function openLink(token: string, now: Date) {
  const link = await linkRepo.findLinkByTokenHash(sha256(token));
  if (!link) throw new NotFoundError(INVALID_LINK);
  if (linkState(link, now) !== "ACTIVE") throw new GoneError(INVALID_LINK);
  return link;
}

export async function getPublicLink(token: string, ip: string, now = new Date()) {
  await limit(`view-ip:${ip}`, PUBLIC_LIMITS.viewPerIp, now);
  const link = await openLink(token, now);
  return {
    companyName: link.company.name,
    employmentStatusName: link.employmentStatus.name,
    defaultJoinDate: link.defaultJoinDate?.toISOString().slice(0, 10) ?? null,
  };
}

/**
 * Daftar lewat link. Respons pemanggil selalu sama (202) untuk isian jebakan terisi, email terpakai, maupun
 * berhasil — tidak ada enumerasi email. Galat hanya untuk link tidak berlaku (404/410) dan rate limit (429).
 */
export async function registerViaLink(
  token: string,
  /** Sudah divalidasi & dinormalkan skema rute (`onboardingLinkRegisterSchema`). */
  input: OnboardingLinkRegisterInput,
  ip: string,
  deps: InvitationDeps,
  now = new Date(),
): Promise<void> {
  await admitRegistration(token, ip, now);
  const link = await openLink(token, now);
  if (input.website?.trim()) return linkRepo.addHit(failureKey(token, ip));
  const email = input.personalEmail;
  // Alamat login internal bukan kotak surat; user Auth-nya milik akun lain.
  if (deps.loginEmailDomain && email.endsWith(`@${deps.loginEmailDomain}`)) return;
  const [takenByEmployees, takenByAccounts] = await Promise.all([
    repo.findTakenPersonalEmails([email]),
    accountEmailsInUse([email]),
  ]);
  if (takenByEmployees.length > 0 || takenByAccounts.size > 0) return;

  let employeeId: string;
  try {
    employeeId = await employeeRepo.withTransaction(async (tx) => {
      const locked = await linkRepo.lockLink(tx, link.id);
      if (linkState(locked, now) !== "ACTIVE") throw new GoneError(INVALID_LINK);
      const { id } = await repo.createCandidate(tx, {
        employeeNumber: null,
        fullName: input.fullName,
        personalEmail: email,
        phoneNumber: input.phoneNumber,
        joinDate: new Date(`${input.joinDate}T00:00:00.000Z`),
        companyId: locked.companyId,
        employmentStatusId: locked.employmentStatusId,
        positionId: locked.positionId,
        onboardingStatus: "INVITED",
        onboardingLinkId: locked.id,
      });
      await repo.addEvent(tx, {
        employeeId: id,
        fromStatus: null,
        toStatus: "INVITED",
        actorAccountId: null,
      });
      await repo.queueInvitation(tx, { employeeId: id, email, queuedBy: locked.createdBy });
      await linkRepo.addRegistration(tx, locked.id, 1);
      // Tanpa nama/email/HP calon: cukup rujukan link.
      await writeAudit(
        {
          actorAccountId: null,
          requestId: null,
          ip: null,
          action: "employee.onboarding.self_register",
          entityType: "employee.employee",
          entityId: id,
          after: { linkId: locked.id },
        },
        tx,
      );
      return id;
    });
  } catch (error) {
    // Email yang sama didaftarkan serentak: yang kalah diperlakukan seperti email terpakai.
    if ((error as { code?: string } | null)?.code === "P2002") return;
    throw error;
  }
  // Dikirim sesudah respons: waktu respons tidak boleh membedakan email baru vs terpakai (enumerasi).
  runInBackground("onboarding-link-invite", async () => {
    try {
      await sendNow(employeeId, deps, now);
    } catch (error) {
      // Tetap di antrean; pemroses berikutnya mengirim. Log tanpa data calon.
      deps.logger?.error("onboarding link: send failed after register", {
        employeeId,
        // Nama galat saja: pesan dari Auth bisa memuat alamat email.
        error: error instanceof Error ? error.name : "unknown",
      });
    }
  });
}
