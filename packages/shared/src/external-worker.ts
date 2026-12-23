import { z } from "zod";
import { genderSchema } from "./employee.ts";
import { profilePersonalInputSchema } from "./employee-profile.ts";
import { EXTERNAL_WORKER_TYPES, type ExternalWorkerType } from "./import/external.ts";
import { jakartaToday } from "./onboarding.ts";

// EXT-D5/D6: isian tenaga Vendor/Outsourcing. Wajib hanya nama, NIK, vendor, jabatan, dan tanggal masuk.

export const externalWorkerTypeSchema = z.enum(EXTERNAL_WORKER_TYPES);
export const EXTERNAL_WORKER_TYPE_LABELS: Record<ExternalWorkerType, string> = {
  VENDOR: "Vendor",
  OUTSOURCING: "Outsourcing",
};

const p = profilePersonalInputSchema.shape;
const isoDate = z.iso.date("Isi tanggal yang benar.");
const required = (max: number, message: string) => z.string().trim().min(1, message).max(max);
const note = z.string().trim().max(300, "Maksimal 300 karakter.");

/** Isian pribadi: butuh `employee.personal.read` untuk dilihat, `employee.personal.write` untuk diubah. */
export const externalWorkerPersonalSchema = z.object({
  nationalId: z
    .string()
    .trim()
    .regex(/^\d{16}$/, "NIK harus 16 angka."),
  email: p.personalEmail,
  phoneNumber: p.emergencyContact2Phone,
  birthPlace: p.birthPlace,
  birthDate: p.birthDate,
  gender: genderSchema.nullable().optional(),
  domicileAddress: p.domicileAddress,
  domicileVillage: p.domicileVillage,
  domicileDistrict: p.domicileDistrict,
  domicileCity: p.domicileCity,
  domicileProvince: p.domicileProvince,
  ktpAddress: p.ktpAddress,
  ktpVillage: p.ktpVillage,
  ktpDistrict: p.ktpDistrict,
  ktpCity: p.ktpCity,
  ktpProvince: p.ktpProvince,
  emergencyContactName: p.emergencyContact2Name,
  emergencyContactRelationship: p.emergencyContact2Relationship,
  emergencyPhone: p.emergencyContact2Phone,
});
export type ExternalWorkerPersonal = z.infer<typeof externalWorkerPersonalSchema>;
export const EXTERNAL_PERSONAL_KEYS = Object.keys(
  externalWorkerPersonalSchema.shape,
) as (keyof ExternalWorkerPersonal)[];

/** Vendor yang sudah ada, atau nama baru (nama baku yang sama tetap memakai vendor lama). */
export const externalVendorRefSchema = z.union([
  z.object({ id: z.uuid() }),
  z.object({ name: required(150, "Perusahaan vendor wajib diisi.") }),
]);

const placement = {
  type: externalWorkerTypeSchema,
  companyId: z.uuid("Pilih PT tempat bertugas."),
  vendor: externalVendorRefSchema,
};
const work = {
  fullName: required(150, "Nama wajib diisi."),
  jobTitle: required(100, "Jabatan wajib diisi."),
  joinDate: isoDate,
};

export const externalWorkerCreateSchema = externalWorkerPersonalSchema.extend({
  ...placement,
  ...work,
});
export type ExternalWorkerCreate = z.infer<typeof externalWorkerCreateSchema>;

/** Hanya isian yang dikirim yang diubah. Vendor, PT, dan jenis diubah lewat Pindahkan. */
export const externalWorkerUpdateSchema = externalWorkerPersonalSchema.extend(work).partial();
export type ExternalWorkerUpdate = z.infer<typeof externalWorkerUpdateSchema>;

export const externalWorkerTransferSchema = z.object({
  ...placement,
  // PT langsung berubah saat disimpan, termasuk hak akses KTP-nya; jadi tidak bisa dijadwalkan.
  effectiveDate: isoDate.refine(
    (date) => date <= jakartaToday(),
    "Tanggal pindah tidak boleh setelah hari ini.",
  ),
  reason: note.min(1, "Alasan wajib diisi."),
});
export type ExternalWorkerTransfer = z.infer<typeof externalWorkerTransferSchema>;

export const externalWorkerDeactivateSchema = z.object({
  endDate: isoDate,
  note: note.optional(),
});
export type ExternalWorkerDeactivate = z.infer<typeof externalWorkerDeactivateSchema>;

export const externalWorkerReactivateSchema = z.object({ note: note.optional() });
