import { FilePenLine, FileText, Plane, Receipt, Timer, UserPen } from "lucide-react";
import { FEATURES, tmOn } from "@/app/feature-flags";
import { useMobileApp } from "@/features/time-management/pages/absen-page";
import { MyRequestsCard } from "../components/my-requests";
import { DecisionsCard, PortalCard, PortalTile } from "../components/portal-ui";

/**
 * Tab Pengajuan (ESS-D1): satu pintu untuk semua pengajuan karyawan. Cuti/koreksi/lembur memakai halaman TM
 * yang ada tanpa perubahan logika (ESS-D5); Reimbursement (E2) & Form Administrasi (E3) muncul saat saklarnya aktif
 * (ESS-D21, sebelumnya ubin "Segera" ESS-D8).
 */
export function PortalRequestsPage() {
  const { me } = useMobileApp();
  return (
    <>
      <DecisionsCard me={me} />
      <PortalCard>
        <h2 className="mb-2 px-1 text-sm font-semibold">Ajukan</h2>
        <div className="grid grid-cols-3 gap-1">
          {tmOn("tmLeave") ? (
            <PortalTile to="/absen/cuti" icon={Plane} label="Cuti & Izin" />
          ) : null}
          {tmOn("tmCorrections") ? (
            <PortalTile to="/absen/koreksi" icon={FilePenLine} label="Koreksi Absen" />
          ) : null}
          <PortalTile to="/absen/lembur" icon={Timer} label="Ajukan Lembur" />
          {/* ESS-D21: fitur yang belum aktif tidak ditampilkan (bukan ubin "Segera"). */}
          {FEATURES.reimbursement ? (
            <PortalTile to="/absen/pengajuan/reimburse" icon={Receipt} label="Reimbursement" />
          ) : null}
          {FEATURES.adminRequests ? (
            <PortalTile to="/absen/pengajuan/form" icon={FileText} label="Form Administrasi" />
          ) : null}
          {FEATURES.selfService ? (
            <PortalTile to="/absen/profil/data" icon={UserPen} label="Ubah Data" />
          ) : null}
        </div>
      </PortalCard>
      <MyRequestsCard />
    </>
  );
}
