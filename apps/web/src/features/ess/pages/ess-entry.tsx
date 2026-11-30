import { Navigate, useLocation } from "react-router";
import { useMe } from "@/features/auth/api";
import type { Me } from "@/features/auth/schemas";
import { tmAccess } from "@/features/time-management/access";
import { portalOn } from "../portal";
import { EssPage } from "./ess-page";

/**
 * `/ess` (ESS-D1): akun yang bisa membuka portal dialihkan ke `/absen/profil` (query `?tab=` ikut, mis. tautan
 * notifikasi `/ess?tab=sp`); akun lain tetap melihat halaman web Layanan Mandiri.
 */
export function EssEntry() {
  const me = useMe().data as Me;
  const { search } = useLocation();
  if (portalOn() && tmAccess.punch(me)) return <Navigate to={`/absen/profil${search}`} replace />;
  return <EssPage />;
}
