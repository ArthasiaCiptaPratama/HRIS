import { MobileProfilePage } from "@/features/time-management/pages/mobile-pages";
import { EssPage } from "./ess-page";

/** Tab Profil (ESS-D1): identitas & akun + isi Layanan Mandiri lama (data diri, dokumen, aset, SP, pengajuan). */
export function PortalProfilePage() {
  return (
    <>
      <MobileProfilePage />
      <EssPage embedded />
    </>
  );
}
