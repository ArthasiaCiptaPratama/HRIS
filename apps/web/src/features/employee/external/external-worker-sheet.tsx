import { EXTERNAL_WORKER_TYPE_LABELS, GENDER_LABELS, type Gender } from "@hris/shared";
import {
  ArrowLeftRight,
  BriefcaseBusiness,
  CircleUser,
  FolderArchive,
  Pencil,
  Power,
  RotateCcw,
} from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsTrigger } from "@/components/ui/tabs";
import { formatDate } from "@/lib/format";
import {
  addressText,
  Field,
  FieldGrid,
  Locked,
  ProfileCard,
  ProfileLayout,
  ProfileName,
  ProfileRow,
  ProfileSheet,
  ProfileTabBar,
  ProfileTabBody,
  SectionTitle,
  useDetailParam,
} from "../components/profile-panel";
import { tenure } from "../labels";
import { type ExternalWorkerDetail, useExternalWorker } from "./api";
import { WorkerFiles, WorkerPhoto } from "./worker-files";
import {
  DeactivateWorkerDialog,
  EditWorkerDialog,
  ReactivateWorkerDialog,
  TransferWorkerDialog,
} from "./worker-form";

// EXT-D10: detail tenaga eksternal memakai panel yang sama dengan detail karyawan, dengan tab dan data
// seperlunya. Dibuka lewat ?tenaga=<id>.

export const useExternalSheet = () => useDetailParam("tenaga");

const ACTION_DIALOGS = {
  edit: EditWorkerDialog,
  transfer: TransferWorkerDialog,
  deactivate: DeactivateWorkerDialog,
  reactivate: ReactivateWorkerDialog,
};
type Action = keyof typeof ACTION_DIALOGS;

export function ExternalWorkerSheet() {
  const { openId, close } = useExternalSheet();
  const { data: worker, isPending, error } = useExternalWorker(openId);
  const [action, setAction] = useState<Action | null>(null);
  const ActionDialog = action ? ACTION_DIALOGS[action] : null;
  return (
    <ProfileSheet
      open={openId !== null}
      onClose={close}
      subject="tenaga eksternal"
      loading={isPending}
      error={error}
      dialogs={
        ActionDialog && worker ? (
          <ActionDialog worker={worker} onClose={() => setAction(null)} />
        ) : null
      }
    >
      {worker ? <DetailBody key={worker.id} worker={worker} onAction={setAction} /> : null}
    </ProfileSheet>
  );
}

function DetailBody({
  worker,
  onAction,
}: {
  worker: ExternalWorkerDetail;
  onAction: (action: Action) => void;
}) {
  const { manage } = worker.can;
  const type = EXTERNAL_WORKER_TYPE_LABELS[worker.type];
  return (
    <ProfileLayout
      title="Profil Tenaga Eksternal"
      companyName={worker.company.name}
      header={
        <ProfileCard
          photo={<WorkerPhoto worker={worker} className="shrink-0 sm:-mt-14" />}
          left={
            <>
              <ProfileRow label="Nama">
                <ProfileName>{worker.fullName}</ProfileName>
              </ProfileRow>
              <ProfileRow label="Perusahaan Vendor">{worker.vendor.name}</ProfileRow>
              <ProfileRow label="Jabatan">{worker.jobTitle}</ProfileRow>
              <ProfileRow label="Jenis">{type}</ProfileRow>
            </>
          }
          right={
            <>
              <ProfileRow label="PT Bertugas" narrow>
                {worker.company.name}
              </ProfileRow>
              <ProfileRow label="Tanggal Masuk" narrow>
                {formatDate(worker.joinDate)}
              </ProfileRow>
              <ProfileRow label="Masa Kerja" narrow>
                {tenure(worker.joinDate, worker.endDate)}
              </ProfileRow>
              <ProfileRow label="Status" narrow>
                {worker.isActive ? (
                  "Masih bekerja"
                ) : (
                  <span className="text-muted-foreground">
                    Sudah keluar · {formatDate(worker.endDate)}
                  </span>
                )}
              </ProfileRow>
            </>
          }
          actions={
            !manage ? null : worker.isActive ? (
              <>
                <Button size="sm" variant="outline" onClick={() => onAction("edit")}>
                  <Pencil /> Ubah data
                </Button>
                <Button size="sm" variant="outline" onClick={() => onAction("transfer")}>
                  <ArrowLeftRight /> Pindahkan
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="text-destructive"
                  onClick={() => onAction("deactivate")}
                >
                  <Power /> Nonaktifkan
                </Button>
              </>
            ) : (
              <Button size="sm" variant="brand" onClick={() => onAction("reactivate")}>
                <RotateCcw /> Aktifkan kembali
              </Button>
            )
          }
          description={[type, worker.vendor.name, worker.jobTitle].join(" · ")}
        />
      }
    >
      <Tabs defaultValue="work" className="gap-0">
        <ProfileTabBar>
          <TabsTrigger value="work">
            <BriefcaseBusiness /> Kepegawaian
          </TabsTrigger>
          {/* HR Kepegawaian hanya melihat data kerja (IAM-D1). */}
          {manage ? (
            <>
              <TabsTrigger value="personal">
                <CircleUser /> Data Pribadi
              </TabsTrigger>
              <TabsTrigger value="documents">
                <FolderArchive /> Dokumen
              </TabsTrigger>
            </>
          ) : null}
        </ProfileTabBar>
        <ProfileTabBody>
          <TabsContent value="work">
            <WorkTab worker={worker} />
          </TabsContent>
          {manage ? (
            <>
              <TabsContent value="personal">
                {worker.personal ? (
                  <PersonalTab personal={worker.personal} />
                ) : (
                  <Locked what="Data pribadi" audited={false} />
                )}
              </TabsContent>
              <TabsContent value="documents">
                <WorkerFiles worker={worker} />
              </TabsContent>
            </>
          ) : null}
        </ProfileTabBody>
      </Tabs>
    </ProfileLayout>
  );
}

function WorkTab({ worker }: { worker: ExternalWorkerDetail }) {
  return (
    <section>
      <SectionTitle>Penempatan</SectionTitle>
      <FieldGrid>
        <Field label="Perusahaan vendor">{worker.vendor.name}</Field>
        <Field label="Jenis">{EXTERNAL_WORKER_TYPE_LABELS[worker.type]}</Field>
        <Field label="Jabatan">{worker.jobTitle}</Field>
        <Field label="PT tempat bertugas">
          {[worker.company.code, worker.company.name].filter(Boolean).join(" · ")}
        </Field>
        <Field label="Tanggal masuk">{formatDate(worker.joinDate)}</Field>
        <Field label="Masa kerja">{tenure(worker.joinDate, worker.endDate)}</Field>
        {worker.isActive ? null : (
          <>
            <Field label="Tanggal selesai">{formatDate(worker.endDate)}</Field>
            <Field label="Catatan">{worker.exitNote}</Field>
          </>
        )}
      </FieldGrid>
    </section>
  );
}

function PersonalTab({ personal: p }: { personal: NonNullable<ExternalWorkerDetail["personal"]> }) {
  return (
    <div className="space-y-8">
      <section>
        <SectionTitle>Identitas</SectionTitle>
        <FieldGrid>
          <Field label="NIK KTP" mono>
            {p.nationalId}
          </Field>
          <Field label="Tempat, tanggal lahir">
            {[p.birthPlace, p.birthDate ? formatDate(p.birthDate) : null]
              .filter(Boolean)
              .join(", ")}
          </Field>
          <Field label="Jenis kelamin">{p.gender ? GENDER_LABELS[p.gender as Gender] : null}</Field>
          <Field label="No. HP" mono>
            {p.phoneNumber}
          </Field>
          <Field label="Email">{p.email}</Field>
        </FieldGrid>
      </section>
      <section>
        <SectionTitle>Alamat</SectionTitle>
        <FieldGrid>
          <Field label="Alamat domisili">
            {addressText(p.domicileAddress, [
              p.domicileVillage,
              p.domicileDistrict,
              p.domicileCity,
              p.domicileProvince,
            ])}
          </Field>
          <Field label="Alamat KTP">
            {addressText(p.ktpAddress, [p.ktpVillage, p.ktpDistrict, p.ktpCity, p.ktpProvince])}
          </Field>
        </FieldGrid>
      </section>
      <section>
        <SectionTitle>Kontak darurat</SectionTitle>
        <FieldGrid>
          <Field label="Nama">{p.emergencyContactName}</Field>
          <Field label="Hubungan">{p.emergencyContactRelationship}</Field>
          <Field label="No. HP" mono>
            {p.emergencyPhone}
          </Field>
        </FieldGrid>
      </section>
    </div>
  );
}
