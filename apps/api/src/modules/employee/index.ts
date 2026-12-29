// Interface publik modul employee (PLAN §3.2.5): hanya file ini yang boleh di-import dari luar modul.

// TM-D47/D51: rantai atasan approval berjenjang cuti/izin (snapshot saat pengajuan, TM-D54).
export { resolveApprovalChain } from "./approval-chain.ts";
// KTR-D5/D6 (K2): pengingat kontrak/masa percobaan untuk cron `contract-daily`.
export { remindContracts } from "./contract-reminder.service.ts";
export {
  type AnalyticsEmployeeBrief,
  type EmployeeBrief,
  type ExitedEmployeeBrief,
  findPayslipCandidates,
  getCandidateEmployeeIds,
  getEmployeeBriefs,
  getEmployeeDocumentRef,
  getEmployeeExitStatuses,
  getEmployeePhotoUrls,
  getPayslipHeaders,
  listActiveEmployeeIds,
  listActiveEmployeeJoinDates,
  listAnalyticsEmployees,
  listEmployeeBriefs,
  listExitedEmployees,
  listPayslipEmployees,
} from "./directory.service.ts";
export { remindExpiringDocuments } from "./document.service.ts";
// EXT-D7: satu orang hanya aktif di satu tempat (karyawan ↔ tenaga eksternal).
export { findActiveNationalIdOwners } from "./employee.repository.ts";
export { type EmployeeRouteDeps, registerEmployeeRoutes } from "./employee.routes.ts";
export type { EmployeeDetail, EmployeeListItem } from "./employee.schema.ts";
export {
  correctEmployeeContract,
  createEmployeeContract,
  employeeLoginDirectory,
  employeeMasterDataSupport,
  employeeScopeForIam,
  endEmployeeContract,
  extendEmployeeContract,
  getEmployeeContracts,
  promoteEmployee,
  registerRosterCoverage,
  scopeRequestActor,
  setEmployeeDailyWage,
  withEmployeeCompanyScope,
} from "./employee.service.ts";
export { configureEmployee } from "./external-worker-guard.ts";
// EMP-D6: homebase per tanggal untuk payroll (tanpa FK lintas modul).
export { getHomebasesOn, type HomebaseOnDate } from "./homebase.service.ts";
// EXT-D9: olah & periksa berkas yang sama untuk tenaga eksternal.
export {
  type PreparedFile,
  prepareDocument,
  preparePhoto,
  SOURCE_MAX_BYTES,
  sniffMime,
} from "./import-attachment-files.ts";
export { processInvitations as processOnboardingInvitations } from "./onboarding.service.ts";
export { registerOnboardingLinkRoutes } from "./onboarding-link.routes.ts";
export {
  purgeCancelledCandidates,
  purgeStaleLinkRegistrations,
  remindStaleInvitations,
} from "./onboarding-maintenance.service.ts";
export {
  listBirthdaysInMonth,
  listCompletenessFacts,
  listDataChangeFacts,
  listDemographicFacts,
  listExpiringDocuments,
  listMovements,
  listReportEmployees,
  listRequiredDocumentTypes,
  type ReportCompletenessFacts,
  type ReportDataChange,
  type ReportDemographicFacts,
  type ReportEmployee,
  type ReportEmployeeFilter,
  type ReportExpiringDocument,
  type ReportMovement,
  type RequiredDocumentType,
} from "./report-data.service.ts";
export {
  DOCUMENT_MAX_PIXELS,
  documentUploadRules,
  imageDimensions,
  PHOTO_MAX_PIXELS,
  removeQuietly,
  sanitizeUpload,
  UPLOAD_EXTENSION,
  type UploadRules,
} from "./upload-sanitize.ts";
