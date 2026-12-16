import { TEMPLATE_CODES } from "@hris/shared";
import { z } from "zod";

// Prototipe (PK-D1): data hanya di localStorage peramban, bukan database. Kunci diberi versi;
// isi divalidasi saat dibaca supaya data rusak tidak membuat halaman error.
export const STORAGE_KEY = "hris.appraisalPrototype.v1";

const person = z.object({
  id: z.string().nullable(),
  name: z.string(),
  position: z.string().nullable(),
});
export type Person = z.infer<typeof person>;

export const appraisalSchema = z.object({
  id: z.string().min(1),
  employeeId: z.string().min(1),
  employee: z.object({
    name: z.string(),
    position: z.string().nullable(),
    grade: z.string().nullable(),
    department: z.string().nullable(),
  }),
  templateCode: z.enum(TEMPLATE_CODES as ["G12", "G3"]),
  templateRevision: z.string(),
  period: z.object({
    semester: z.enum(["S1", "S2"]),
    year: z.number().int().min(2000).max(2100),
  }),
  scores: z.record(z.string(), z.number().int().min(1).max(4)),
  appraiser: person.nullable(),
  superior: person.nullable(),
  notes: z.string(),
  developmentAreas: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Appraisal = z.infer<typeof appraisalSchema>;

const envelopeSchema = z.object({ version: z.literal(1), items: z.array(z.unknown()) });

export function loadAppraisals(storage: Pick<Storage, "getItem"> = localStorage): Appraisal[] {
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const envelope = envelopeSchema.safeParse(JSON.parse(raw));
    if (!envelope.success) return [];
    // Rekaman rusak dilewati satu per satu; yang valid tetap tampil.
    return envelope.data.items.flatMap((item) => {
      const parsed = appraisalSchema.safeParse(item);
      return parsed.success ? [parsed.data] : [];
    });
  } catch {
    return [];
  }
}

/** Mengembalikan false bila penyimpanan penuh/dinonaktifkan. */
export function saveAppraisals(
  items: readonly Appraisal[],
  storage: Pick<Storage, "setItem"> = localStorage,
): boolean {
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify({ version: 1, items }));
    return true;
  } catch {
    return false;
  }
}
