import { Navigate, useLocation } from "react-router";
import { useMe } from "@/features/auth/api";
import type { Me } from "@/features/auth/schemas";
import { tmAccess } from "@/features/time-management/access";
import { PORTAL_OLD_TABS, portalOn } from "../portal";
import { EssPage } from "./ess-page";

/**
 * `/ess` (ESS-D1): akun yang bisa membuka portal dialihkan ke layar bagian Profil yang setara (`?tab=` lama, mis.
 * tautan notifikasi `/ess?tab=sp` → `/absen/profil/sp`; tanpa tab → Data saya); akun lain tetap melihat halaman web
 * Layanan Mandiri.
 */
export function EssEntry() {
  const me = useMe().data as Me;
  const { search } = useLocation();
  if (portalOn() && tmAccess.punch(me)) {
    const tab = new URLSearchParams(search).get("tab") ?? "data";
    return <Navigate to={PORTAL_OLD_TABS[tab] ?? "/absen/profil/data"} replace />;
  }
  return <EssPage />;
}
