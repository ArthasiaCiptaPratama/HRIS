import { z } from "@hono/zod-openapi";
import { EMPLOYEE_POPULATIONS } from "@hris/shared";
import { listEmployeesQuerySchema } from "./employee.schema.ts";

export const employeeExportSectionSchema = z.enum([
  "identity",
  "contact",
  "personal",
  "bank",
  "family",
  "education",
  "training",
  "experience",
  "employment",
]);
export type EmployeeExportSection = z.infer<typeof employeeExportSectionSchema>;

const exportFilterSchema = listEmployeesQuerySchema
  .omit({ page: true, pageSize: true, active: true })
  .extend({ active: z.literal(true).default(true) })
  .strict();
const sectionsSchema = z.array(employeeExportSectionSchema).max(9).default([]);
// EMP-D13: enum bernama (MOB-D9) supaya klien hasil generate tidak membuat enum bernomor.
export const employeePopulationRefSchema = z
  .enum(EMPLOYEE_POPULATIONS)
  .openapi("EmployeePopulation", {
    description:
      "EMPLOYEE = karyawan aktif tanpa magang; INTERNSHIP = peserta magang saja (EMP-D13).",
  });
const populationSchema = employeePopulationRefSchema.default("EMPLOYEE").openapi({
  description:
    "EMP-D13: EMPLOYEE (bawaan) selalu tanpa kategori Magang; INTERNSHIP hanya kategori Magang. " +
    "Berlaku di mode filter maupun employeeIds (ID di luar populasi diabaikan). Filter kategori/grup " +
    "yang bertentangan dengan populasi (mis. category=INTERNSHIP pada EMPLOYEE) menghasilkan 0 baris.",
});

// Dua objek strict membuat pilihan eksklusif juga terbaca di kontrak OpenAPI.
export const employeeExportBodySchema = z
  .union([
    z
      .object({
        filter: exportFilterSchema,
        sections: sectionsSchema,
        population: populationSchema,
      })
      .strict(),
    z
      .object({
        employeeIds: z.array(z.uuid()).min(1).max(5000),
        sections: sectionsSchema,
        population: populationSchema,
      })
      .strict(),
  ])
  .openapi({ description: "Pilih tepat salah satu: filter halaman atau daftar ID karyawan." });
export type EmployeeExportInput = z.infer<typeof employeeExportBodySchema>;

export const employeeExportFileSchema = z
  .object({
    fileName: z.string(),
    rows: z.number().int(),
    contentBase64: z.string(),
  })
  .openapi("EmployeeExportFile");
