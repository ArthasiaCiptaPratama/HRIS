// PK-D2: templat Penilaian Kinerja disalin apa adanya dari formulir kertas RDA-FRM-HMC-06 Rev 00
// (skala 1–4, 1 terendah, tanpa bobot). Perubahan isi formulir = revisi baru + ubah `TEMPLATE_REVISION`.

export const TEMPLATE_REVISION = "RDA-FRM-HMC-06 Rev 00";
export const SCORE_VALUES = [1, 2, 3, 4] as const;
export const MAX_SCORE = 4;

export const TEMPLATE_CODES = ["G12", "G3"] as const;
export type TemplateCode = (typeof TEMPLATE_CODES)[number];

export const APPRAISAL_RATINGS = ["POOR", "AVERAGE", "GOOD", "EXCELLENT"] as const;
export type AppraisalRating = (typeof APPRAISAL_RATINGS)[number];
export const APPRAISAL_RATING_LABELS: Record<AppraisalRating, string> = {
  POOR: "Poor",
  AVERAGE: "Average",
  GOOD: "Good",
  EXCELLENT: "Excellent",
};

type Descriptors = readonly [string, string, string, string];

export interface Criterion {
  code: string;
  title: string;
  /** Uraian per nilai: indeks 0 = nilai 1 … indeks 3 = nilai 4. */
  descriptors: Descriptors;
}

export interface Band {
  rating: AppraisalRating;
  min: number;
  max: number;
}

export interface AppraisalTemplate {
  code: TemplateCode;
  label: string;
  criteria: readonly Criterion[];
  bands: readonly Band[];
}

const KNOWLEDGE: Criterion = {
  code: "KNOWLEDGE",
  title: "PENGETAHUAN",
  descriptors: [
    "Tidak cukup pengetahuan. Tidak mengerti banyak hal tentang Pekerjaan. Sering tidak mampu menjawab",
    "Cukup berpengetahuan. Dapat mengerjakan sebagian dari tugas dan mengerti kemana harus bertanya",
    "Cakap. Mengerti hampir seluruh pekerjaan. Jarang harus bertanya",
    "Memuaskan. Mengerti seluruh aspek pekerjaan yang ditentukan",
  ],
};
const PRODUCTIVITY: Criterion = {
  code: "PRODUCTIVITY",
  title: "PRODUKTIVITAS",
  descriptors: [
    "Tidak memenuhi standar pekerjaan minimum. Cukup hanya memenuhi waktu kerja.",
    "Terkadang memenuhi standar pekerjaan minimum. Sering dibawah yang diharapkan.",
    "Rajin bekerja. Melakukan pekerjaan dengan hasil sesuai yang diharapkan",
    "Selalu melakukan pekerjaan melebihi standar produktivitas kerja.",
  ],
};
const WORK_QUALITY: Criterion = {
  code: "WORK_QUALITY",
  title: "MUTU KERJA",
  descriptors: [
    "Ceroboh. Berulang kali melakukan kesalahan. Jarang memenuhi standar mutu kerja",
    "Dasarnya benar. Terkadang membuat kesalahan yang kecil.",
    "Teliti. Sudah memenuhi mutu dan standar kerja.",
    "Hampir selalu sempurna pada semua tingkatkan pekerjaan. Menghasilkan mutu kerja yang baik",
  ],
};
const COMMUNICATION: Criterion = {
  code: "COMMUNICATION",
  title: "KOMUNIKASI",
  descriptors: [
    "Membuat jarak, pasif. Mengabaikan perintah. Sulit berkomunikasi dengan teman kerja dan atasan.",
    "Dapat menjalin hubungan, bisa mengerti dan mendengarkan. Bisa berkomunikasi dengan teman kerja, tidak dengan atasan.",
    "Menyenangkan. Selalu sopan dan siap membantu. Memperhatikan dan bisa berkomunikasi baik dengan teman dan atasan",
    "Mampu menjadi contoh yang lain untuk selalu sopan dan menyenangkan. Empati terhadap orang lain.",
  ],
};
const INITIATIVE: Criterion = {
  code: "INITIATIVE",
  title: "INISIATIF",
  descriptors: [
    "Tidak punya inisiatif. Perlu dorongan yang kuat. Nampak tidak punya semangat dan tujuan yang jelas.",
    "Cukup punya inisiatif. Ada dorongan untuk menyelesaikan pekerjaan dan berusaha mencapai tujuan.",
    "Berinisiatif, punya keinginan keras untuk menyelesaikan pekerjaan dan mencapai tujuan",
    "Mendorong diri sendiri untuk mencapai tujuan. Selalu konsisten melampaui tujuan pekerjaan.",
  ],
};
const STABILITY: Criterion = {
  code: "STABILITY",
  title: "KESTABILAN",
  descriptors: [
    "Tidak bisa bekerja dengan beban yang banyak. Cepat menjadi gugup.",
    "Cukup tenang, tapi terkadang tidak sabar menghadapi tekanan.",
    "Mampu menghadapi tekanan dan berusaha mencari jalan keluar masalah yang dihadapi",
    "Konsisten. Menyelesaikan masalah dengan tenang",
  ],
};
const EFFICIENCY: Criterion = {
  code: "EFFICIENCY",
  title: "EFISIENSI",
  descriptors: [
    "Sering terlambat menyelesaikan pekerjaan. Boros menggunakan alat-alat kerja",
    "Terkadang pekerjaan dapat diselesaikan tepat pada waktunya, namun masih banyak menghabiskan alat kerja",
    "Menyelesaikan pekerjaan tepat waktu bahkan lebih awal. Menggunakan sedikit alat-alat kerja.",
    "Selalu cepat menyelesaikan pekerjaan dan mengoptimalkan alat-alat kerja untuk hasil yang lebih besar.",
  ],
};
const TEAMWORK: Criterion = {
  code: "TEAMWORK",
  title: "KERJASAMA",
  descriptors: [
    "Berpengaruh negatif. Sumber dari perselisihan.",
    "Tidak merugikan pihak lain.",
    "Sebagai unsur positif dalam tim dan hubungan kerja. Selalu membantu",
    "Dihargai dan dihormati. Menawarkan bantuan bahkan sebelum diminta",
  ],
};
const ATTENDANCE: Criterion = {
  code: "ATTENDANCE",
  title: "KEHADIRAN",
  descriptors: [
    "Sering tidak hadir",
    "Sering hadir. Namun terkadang terlambat.",
    "Sering hadir. Hampir selalu tepat waktu.",
    "Selalu datang tepat waktu. Meluangkan waktu untuk bersiap di tempat kerja.",
  ],
};
const QUADRANT =
  "Mengetahui 4 Quadran (Penting Mendesak, Penting Tidak Mendesak, Mendesak Tidak Penting, Tidak Penting Tidak Mendesak)";
const PRIORITY_SCALE: Criterion = {
  code: "PRIORITY_SCALE",
  title: "SKALA PRIORITAS",
  descriptors: [
    `${QUADRANT}, belum menerapkan dalam pekerjaan`,
    `${QUADRANT}, terkadang menerapkan dalam pekerjaan`,
    `${QUADRANT}, sering menerapkan dalam pekerjaan`,
    `${QUADRANT}, selalu menerapkan dalam pekerjaan`,
  ],
};
const LEADERSHIP: Criterion = {
  code: "LEADERSHIP",
  title: "KEPEMIMPINAN",
  descriptors: [
    "Tidak mampu mengambil keputusan",
    "Mampu mengambil keputusan namun masih membutuhkan support dari superior/atasan dalam pendelegasian",
    "Mampu mengambil keputusan dan mampu melakukan pendelegasian",
    "Efektif dalam pengambilan keputusan dan pendelegasian serta mampu memberikan feedback kepada atasan",
  ],
};
const K3L: Criterion = {
  code: "K3L",
  title: "KESELAMATAN KESEHATAN KERJA & LINGKUNGAN (K3L)",
  descriptors: [
    "Belum menerapkan K3L di perusahaan",
    "Menerapkan K3L namun masih terdapat kendala dalam penerapan",
    "Sudah menerapkan keseluruhan prinsip K3L, hampir selalu konsisten",
    "Menerapkan keseluruhan prinsip K3L dengan konsisten",
  ],
};
const FIVE_R: Criterion = {
  code: "FIVE_R",
  title: "5R ( RINGKAS, RAPI, RESIK, RAWAT, RAJIN )",
  descriptors: [
    "Belum menerapkan prinsip 5R dalam aktifitas pekerjaannya",
    "Sudah menerapkan sebagian prinsip 5R dalam aktifitas pekerjaannya",
    "Sudah menerapkan keseluruhan prinsip 5R, hampir selalu konsisten",
    "Menerapkan keseluruhan prinsip 5R dengan konsisten",
  ],
};

const COMMON = [
  KNOWLEDGE,
  PRODUCTIVITY,
  WORK_QUALITY,
  COMMUNICATION,
  INITIATIVE,
  STABILITY,
  EFFICIENCY,
  TEAMWORK,
  ATTENDANCE,
] as const;

// Batas predikat TIDAK proporsional antar templat; disalin persis dari formulir.
export const TEMPLATES: Record<TemplateCode, AppraisalTemplate> = {
  G12: {
    code: "G12",
    label: "Grade 1&2",
    criteria: [...COMMON, K3L, FIVE_R],
    bands: [
      { rating: "POOR", min: 11, max: 20 },
      { rating: "AVERAGE", min: 21, max: 29 },
      { rating: "GOOD", min: 30, max: 37 },
      { rating: "EXCELLENT", min: 38, max: 44 },
    ],
  },
  G3: {
    code: "G3",
    label: "Grade 3",
    criteria: [...COMMON, PRIORITY_SCALE, LEADERSHIP, K3L, FIVE_R],
    bands: [
      { rating: "POOR", min: 13, max: 24 },
      { rating: "AVERAGE", min: 25, max: 35 },
      { rating: "GOOD", min: 36, max: 44 },
      { rating: "EXCELLENT", min: 45, max: 52 },
    ],
  },
};
