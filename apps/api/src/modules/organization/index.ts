// Interface publik modul organization (PLAN §3.2.5): hanya file ini yang boleh di-import dari luar modul.

// TM-D47/D52: tingkat atasan approval cuti/izin efektif (dipakai resolver rantai di modul employee).
export { getEffectiveApprovalLevels } from "./approval-levels.service.ts";
export {
  companyExists,
  type GradeBrief,
  getEmploymentStatusCategories,
  getWorkLocationBriefs,
  listActiveGrades,
  listActiveWorkLocations,
  listGeofencedWorkLocations,
  type WorkLocationBrief,
} from "./directory.service.ts";
export {
  auditOrgChartBatch,
  createChartPosition,
  getOrgChartRevision,
  type OrgChartEditTx,
  withOrgChartEdit,
} from "./org-chart-edit.service.ts";
export {
  archivePostInTransaction,
  createPostInTransaction,
  getOrgChartPostsSnapshot,
  listOrgPosts,
  type OrgPostNode,
  updatePostInTransaction,
} from "./org-post.service.ts";
export { canManageOrgPost, canManageOrgStructure } from "./organization.policy.ts";
export { type OrganizationRouteDeps, registerOrganizationRoutes } from "./organization.routes.ts";
export type {
  CompanyDto,
  DepartmentDto,
  EmploymentStatusDto,
  GradeDto,
  HomebaseDto,
  PositionDto,
  WorkLocationDto,
} from "./organization.schema.ts";
export {
  archivedMasterIndex,
  createMissingMasterData,
  fillEmptyPositionLevels,
  getMasterLookup,
  type MasterDataNames,
  type MasterLookup,
  masterIndex,
  masterKey,
  missingMasterData,
  positionAllowedForCompany,
  positionIdsInDepartment,
  positionKey,
  positionsForCompany,
  statusIdsForCategories,
} from "./organization.service.ts";
export {
  configureOrganization,
  type EmployeeMasterDataSupport,
} from "./organization-support.ts";
