// Interface publik modul external-worker (PLAN §3.2.5): hanya file ini yang boleh di-import dari luar modul.

export { findActiveByNationalIds as findActiveExternalByNationalIds } from "./external-worker.repository.ts";
export {
  type ExternalWorkerRouteDeps,
  registerExternalWorkerRoutes,
} from "./external-worker.routes.ts";
