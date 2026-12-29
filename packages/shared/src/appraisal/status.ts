export const APPRAISAL_STATUSES = [
  "DRAFT",
  "AWAITING_APPRAISER",
  "AWAITING_SUPERIOR",
  "APPROVED",
] as const;
export type AppraisalStatus = (typeof APPRAISAL_STATUSES)[number];

export const APPRAISAL_STATUS_LABELS: Record<AppraisalStatus, string> = {
  DRAFT: "Draf",
  AWAITING_APPRAISER: "Menunggu Penilai",
  AWAITING_SUPERIOR: "Menunggu Superior",
  APPROVED: "Disetujui",
};

/** 409 `CONFLICT` `details[0].reason`: penilaian berubah sejak dibaca klien (muat ulang). */
export const APPRAISAL_STALE = "APPRAISAL_STALE";
/** 409 `CONFLICT` `details[0].reason`: karyawan sudah punya penilaian aktif di periode itu. */
export const APPRAISAL_PERIOD_EXISTS = "APPRAISAL_PERIOD_EXISTS";

export const APPRAISAL_EVENT_ACTIONS = [
  "CREATE",
  "SEND_TO_APPRAISER",
  "SUBMIT",
  "APPROVE",
  "REJECT",
  "REOPEN",
  "REASSIGN_APPRAISER",
  "REASSIGN_SUPERIOR",
  "DELETE",
] as const;
export type AppraisalEventAction = (typeof APPRAISAL_EVENT_ACTIONS)[number];

export const APPRAISAL_EVENT_LABELS: Record<AppraisalEventAction, string> = {
  CREATE: "Draf dibuat",
  SEND_TO_APPRAISER: "Dikirim ke Penilai",
  SUBMIT: "Diajukan",
  APPROVE: "Disetujui",
  REJECT: "Ditolak",
  REOPEN: "Dibuka ulang",
  REASSIGN_APPRAISER: "Penilai diganti",
  REASSIGN_SUPERIOR: "Superior diganti",
  DELETE: "Dihapus",
};

interface AppraisalTransition {
  readonly fromStatus: AppraisalStatus | null;
  readonly toStatus: AppraisalStatus | null;
  readonly noteRequired: boolean;
  readonly revisionIncrement: 0 | 1;
}

// Rancangan §2.2, PK-OD15 b dan PK-OD21 a. Tiap transisi menghasilkan satu event.
export const APPRAISAL_TRANSITIONS: Readonly<
  Record<AppraisalEventAction, readonly AppraisalTransition[]>
> = {
  CREATE: [{ fromStatus: null, toStatus: "DRAFT", noteRequired: false, revisionIncrement: 0 }],
  SEND_TO_APPRAISER: [
    {
      fromStatus: "DRAFT",
      toStatus: "AWAITING_APPRAISER",
      noteRequired: false,
      revisionIncrement: 0,
    },
  ],
  SUBMIT: [
    {
      fromStatus: "AWAITING_APPRAISER",
      toStatus: "AWAITING_SUPERIOR",
      noteRequired: false,
      revisionIncrement: 0,
    },
  ],
  APPROVE: [
    {
      fromStatus: "AWAITING_SUPERIOR",
      toStatus: "APPROVED",
      noteRequired: false,
      revisionIncrement: 0,
    },
  ],
  REJECT: [
    {
      fromStatus: "AWAITING_SUPERIOR",
      toStatus: "AWAITING_APPRAISER",
      noteRequired: true,
      revisionIncrement: 0,
    },
  ],
  REOPEN: [
    {
      fromStatus: "APPROVED",
      toStatus: "AWAITING_APPRAISER",
      noteRequired: true,
      revisionIncrement: 1,
    },
  ],
  REASSIGN_APPRAISER: [
    {
      fromStatus: "AWAITING_APPRAISER",
      toStatus: "AWAITING_APPRAISER",
      noteRequired: true,
      revisionIncrement: 0,
    },
  ],
  REASSIGN_SUPERIOR: [
    {
      fromStatus: "AWAITING_APPRAISER",
      toStatus: "AWAITING_APPRAISER",
      noteRequired: true,
      revisionIncrement: 0,
    },
    {
      fromStatus: "AWAITING_SUPERIOR",
      toStatus: "AWAITING_SUPERIOR",
      noteRequired: true,
      revisionIncrement: 0,
    },
  ],
  DELETE: [
    { fromStatus: "DRAFT", toStatus: null, noteRequired: false, revisionIncrement: 0 },
    { fromStatus: "AWAITING_APPRAISER", toStatus: null, noteRequired: true, revisionIncrement: 0 },
  ],
};
