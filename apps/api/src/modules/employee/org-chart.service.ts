import { ROLE } from "@hris/shared";
import { isHiddenEmployee } from "../../core/access/index.ts";
import { writeAudit } from "../../core/audit.ts";
import { ForbiddenError, NotFoundError } from "../../core/errors.ts";
import { getEmployeeAccountRefs } from "../iam/index.ts";
import {
  canManageOrgStructure,
  getMasterLookup,
  getOrgChartPostsSnapshot,
  listOrgPosts,
} from "../organization/index.ts";
import * as policy from "./employee.policy.ts";
import { auditBase, type RequestContext, signPhotoUrls } from "./employee.service.ts";
import * as repository from "./org-chart.repository.ts";
import type { ApprovalLine, OrgChart, OrgPersonCard } from "./org-chart.schema.ts";
import { postsAbove } from "./org-post-line.ts";

// D-051/D-052: bagan per PT = pos milik unit PT itu + panel fungsi korporat grup (unit tanpa PT).
// Pemegang pos korporat terlihat oleh semua PT (bagian bagan grup, keputusan 2026-10-05); selain itu
// mengikuti direktori D-040.

export async function getOrgChart(
  ctx: RequestContext,
  query: { companyId?: string | undefined },
): Promise<OrgChart> {
  if (!policy.canReadOrgStructure(ctx.actor)) throw new ForbiddenError();
  const allowed = policy.directoryCompanyIds(ctx.actor);
  const lookup = await getMasterLookup();
  const companies = [...lookup.companies.values()]
    .filter((c) => !c.deleted && (allowed === null || allowed.has(c.id)))
    .map(({ id, code, name }) => ({ id, code, name }))
    .sort((a, b) => a.code.localeCompare(b.code));
  if (companies.length === 0) throw new ForbiddenError();
  const requested = query.companyId ?? null;
  if (requested && !companies.some((c) => c.id === requested)) {
    throw new NotFoundError("Perusahaan tidak ditemukan.");
  }
  const ownCompany = ctx.actor.employeeId
    ? (await repository.findCardRow(ctx.actor.employeeId))?.companyId
    : undefined;
  const company =
    companies.find((c) => c.id === requested) ??
    companies.find((c) => c.id === ownCompany) ??
    companies[0];
  if (!company) throw new ForbiddenError();

  const [snapshot, holders, unplacedCount] = await Promise.all([
    getOrgChartPostsSnapshot(),
    repository.listPostHolders(),
    repository.countUnplaced([company.id], ctx.actor),
  ]);
  const included = snapshot.posts.filter(
    (post) => !post.archived && (post.companyId === company.id || post.companyId === null),
  );
  const ids = new Set(included.map((post) => post.id));
  // Dihitung sebelum penyaringan: kursi terisi oleh orang tersembunyi tidak boleh tampak kosong (dibaca HC).
  const holderCounts = new Map<string | null, number>();
  for (const { orgPostId } of holders)
    holderCounts.set(orgPostId, (holderCounts.get(orgPostId) ?? 0) + 1);
  const visibleHolders = holders.filter(
    (holder) =>
      !isHiddenEmployee(ctx.actor, holder.id) &&
      holder.orgPostId &&
      ids.has(holder.orgPostId) &&
      // Pos PT ini hanya menampilkan karyawan PT ini; pos korporat menampilkan pemegangnya.
      (holder.companyId === company.id ||
        included.find((post) => post.id === holder.orgPostId)?.companyId === null),
  );
  const photos = await signPhotoUrls(
    ctx,
    visibleHolders.map((holder) => holder.photoPath),
  );
  const holdersOf = new Map<string, OrgChart["posts"][number]["holders"]>();
  for (const holder of visibleHolders) {
    const list = holdersOf.get(holder.orgPostId as string) ?? [];
    list.push({
      id: holder.id,
      fullName: holder.fullName,
      photoUrl: holder.photoPath ? (photos.get(holder.photoPath) ?? null) : null,
    });
    holdersOf.set(holder.orgPostId as string, list);
  }
  // Unit yang dipakai pos + leluhurnya (untuk pengelompokan & label).
  const unitIds = new Set<string>();
  for (const post of included) {
    let cursor: string | null = post.departmentId;
    for (let depth = 0; cursor && depth < 50 && !unitIds.has(cursor); depth += 1) {
      unitIds.add(cursor);
      cursor = lookup.departments.get(cursor)?.parentId ?? null;
    }
  }
  return {
    revision: snapshot.revision,
    canEdit: canManageOrgStructure(ctx.actor, company.id),
    canEditCorporate: ctx.actor.role === ROLE.SUPER_ADMIN,
    company,
    companies,
    units: [...unitIds].flatMap((id) => {
      const unit = lookup.departments.get(id);
      return unit
        ? [
            {
              id: unit.id,
              name: unit.name,
              unitType: unit.unitType,
              parentId: unit.parentId,
              corporate: unit.companyId === null,
              zone: unit.zone,
            },
          ]
        : [];
    }),
    posts: included.map((post) => ({
      id: post.id,
      positionName: post.positionName,
      positionId: post.positionId,
      level: post.level,
      departmentId: post.departmentId,
      corporate: post.companyId === null,
      reportsToId: post.reportsToId && ids.has(post.reportsToId) ? post.reportsToId : null,
      functionalReportsToId:
        post.functionalReportsToId && ids.has(post.functionalReportsToId)
          ? post.functionalReportsToId
          : null,
      headcount: post.headcount,
      sortOrder: post.sortOrder,
      holderCount: holderCounts.get(post.id) ?? 0,
      holders: holdersOf.get(post.id) ?? [],
    })),
    unplacedCount,
    canOpenDetail: policy.canManageEmployees(ctx.actor),
    canManage: ctx.actor.role === ROLE.SUPER_ADMIN,
  };
}

/** Garis atasan sebuah pos + referensi akun pemegangnya, untuk rute persetujuan di HC. */
export async function getApprovalLine(
  ctx: RequestContext,
  { companyId, postId }: { companyId: string; postId: string },
): Promise<ApprovalLine> {
  if (!policy.canUseApprovalLine(ctx.actor)) throw new ForbiddenError();
  const allowed = policy.directoryCompanyIds(ctx.actor);
  const company = (await getMasterLookup()).companies.get(companyId);
  if (!company || company.deleted || (allowed !== null && !allowed.has(companyId)))
    throw new NotFoundError("Perusahaan tidak ditemukan.");

  const [snapshot, holders] = await Promise.all([
    getOrgChartPostsSnapshot(),
    repository.listPostHolders(),
  ]);
  const posts = new Map(
    snapshot.posts
      .filter((post) => !post.archived && (post.companyId === companyId || !post.companyId))
      .map((post) => [post.id, post]),
  );
  const line = postsAbove(posts, postId);
  const ownPostId = holders.find((holder) => holder.id === ctx.actor.employeeId)?.orgPostId ?? null;
  if (
    !posts.has(postId) ||
    !policy.canReadApprovalLine(
      ctx.actor,
      ownPostId,
      line.map((post) => post.id),
    )
  )
    throw new NotFoundError("Pos jabatan tidak ditemukan.");

  const lineHolders = line.map((post) => {
    const all = holders.filter((holder) => holder.orgPostId === post.id);
    // Aturan tampil sama dengan bagan: IAM-D3, dan pos PT hanya menampilkan karyawan PT itu.
    const visible = all.filter(
      (holder) =>
        !isHiddenEmployee(ctx.actor, holder.id) &&
        (post.companyId === null || holder.companyId === companyId),
    );
    return { post, visible, hiddenHolderCount: all.length - visible.length };
  });
  const employeeIds = lineHolders.flatMap(({ visible }) => visible.map((holder) => holder.id));
  const accounts = new Map(
    (await getEmployeeAccountRefs(employeeIds)).map((account) => [account.employeeId, account]),
  );
  // Seperti account-ref: hanya pembacaan operator (SA/HR) yang dicatat.
  if (policy.canManageEmployees(ctx.actor) && employeeIds.length > 0) {
    await writeAudit({
      ...auditBase(ctx),
      entityType: "organization.org_post",
      entityId: postId,
      action: "organization.approval_line.read",
      after: { companyId, employeeIds },
    });
  }
  return {
    company: { id: companyId },
    revision: snapshot.revision,
    postId,
    line: lineHolders.map(({ post, visible, hiddenHolderCount }) => ({
      postId: post.id,
      positionId: post.positionId,
      positionName: post.positionName,
      level: post.level,
      departmentId: post.departmentId,
      departmentName: post.departmentName,
      corporate: post.companyId === null,
      holders: visible.map(({ id, fullName }) => ({
        employeeId: id,
        fullName,
        authUserId: accounts.get(id)?.authUserId ?? null,
        accountActive: accounts.get(id)?.isActive ?? false,
      })),
      hiddenHolderCount,
    })),
  };
}

/** Kartu profil kerja (kolom direktori) untuk orang yang tampil di bagan aktor. */
export async function getPersonCard(ctx: RequestContext, id: string): Promise<OrgPersonCard> {
  if (!policy.canReadOrgStructure(ctx.actor)) throw new ForbiddenError();
  const [row, lookup, posts] = await Promise.all([
    repository.findCardRow(id),
    getMasterLookup(),
    listOrgPosts(),
  ]);
  const notFound = new NotFoundError("Karyawan tidak ditemukan.");
  if (isHiddenEmployee(ctx.actor, id) || !row?.isActive || row.onboardingStatus !== "APPROVED")
    throw notFound;
  const allowed = policy.directoryCompanyIds(ctx.actor);
  const corporateHolder =
    row.orgPostId !== null &&
    posts.some((post) => post.id === row.orgPostId && !post.archived && post.companyId === null);
  if (allowed !== null && !allowed.has(row.companyId) && !corporateHolder) throw notFound;
  const position = lookup.positions.get(row.positionId);
  const company = lookup.companies.get(row.companyId);
  const photos = await signPhotoUrls(ctx, [row.photoPath]);
  return {
    id: row.id,
    fullName: row.fullName,
    photoUrl: row.photoPath ? (photos.get(row.photoPath) ?? null) : null,
    position: position?.name ?? "—",
    department: position ? (lookup.departments.get(position.departmentId)?.name ?? null) : null,
    company: { code: company?.code ?? "—", name: company?.name ?? "—" },
    workLocation: row.workLocationId
      ? (lookup.locations.get(row.workLocationId)?.name ?? null)
      : null,
    workEmail: row.workEmail,
  };
}
