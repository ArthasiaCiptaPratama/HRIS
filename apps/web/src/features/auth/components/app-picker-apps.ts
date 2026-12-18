// HCS-D1/D7: two apps share a display name and use distinct labels.
export type PickerAppId = "hris" | "hc";

export interface PickerApp {
  id: PickerAppId;
  /** Display name. */
  name: string;
  /** Short app label. */
  label: string;
  /** Feature labels for the inactive card and poster. */
  words: string[];
}

export const PICKER_APPS: PickerApp[] = [
  {
    id: "hris",
    name: "Akselerasi Arthasia",
    label: "HRIS",
    words: ["Karyawan", "Kontrak", "Absensi", "Cuti", "Payroll", "Organisasi"],
  },
  {
    id: "hc",
    name: "Akselerasi Arthasia",
    label: "HC Service",
    words: ["Corporate Secretary", "Rekrutmen", "Arsip", "Meeting", "Pengajuan Dokumen"],
  },
];

/** Poster colors: red-orange for HRIS and light green for HC Service. */
export const POSTER_COLORS: Record<PickerAppId, string> = { hris: "#e8380a", hc: "#8fd694" };
