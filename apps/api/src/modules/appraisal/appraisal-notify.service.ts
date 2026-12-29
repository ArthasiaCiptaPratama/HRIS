import { periodLabel } from "@hris/shared";
import type { Appraisal } from "../../generated/prisma/client.ts";
import { getEmployeeBriefs } from "../employee/index.ts";
import { getEmployeeAccountStates, listCompanyHrRecipients } from "../iam/index.ts";
import { type NotifyInput, notify, type Recipient } from "../notification/index.ts";
import type { FlowAction } from "./appraisal-flow.service.ts";

// Rancangan PK §9. Dipanggil SETELAH commit dan tidak pernah melempar. Isi hanya periode + ajakan: tanpa
// skor, predikat, persen, nama karyawan yang dinilai, catatan, atau alasan. Tanpa push dan `target` (PK-D14).

/** Penilaian setelah transisi + id event-nya (kunci anti-ganda). */
export type SentAppraisal = { row: Appraisal; eventId: string };
type Notice = Pick<NotifyInput, "type" | "title" | "body" | "link" | "email">;

const portal = (id: string) => `/absen/penilaian/${id}`;
// Untuk penerima yang (belum) boleh membuka rinciannya: Superior sebelum diajukan (PK-D17), rekaman terhapus.
const QUEUE = {
  appraiser: "/absen/penilaian?antrean=nilai",
  superior: "/absen/penilaian?antrean=setujui",
};

const period = (row: Appraisal) =>
  periodLabel({ semester: row.periodSemester, year: row.periodYear });
const toAppraise = (row: Appraisal) => ({
  title: "Ada penilaian kinerja untuk Anda isi",
  body: `Periode ${period(row)}. Buka Akselerasi Arthasia untuk mengisinya.`,
  link: portal(row.id),
  email: true,
});
const toApprove = (row: Appraisal) => ({
  title: "Ada penilaian kinerja menunggu persetujuan Anda",
  body: `Periode ${period(row)}. Buka Akselerasi Arthasia untuk menyetujui atau mengembalikannya.`,
  link: portal(row.id),
  email: true,
});

async function quietly(run: () => Promise<unknown>): Promise<void> {
  try {
    await run();
  } catch {
    // Aksinya sudah tersimpan; kegagalan notifikasi tidak membuat respons gagal.
  }
}

const dispatch = (recipients: Recipient[], eventId: string, notice: Notice) =>
  recipients.length
    ? notify({ ...notice, recipients, dedupeKey: `appraisal-event:${eventId}`, push: false })
    : undefined;

/** Yang HO saat ini; yang tidak ditemukan dianggap HO supaya HR yang dibatasi tidak ikut diberi tahu. */
async function headOfficeIds(employeeIds: string[]): Promise<Set<string>> {
  const briefs = await getEmployeeBriefs(employeeIds);
  return new Set(employeeIds.filter((id) => briefs.get(id)?.isHeadOffice ?? true));
}

/**
 * Akun aktif milik `employeeId`. IAM-D3: akun HR yang dibatasi tidak bisa membuka penilaian karyawan HO walau
 * ia Penilai/Superior-nya, jadi baris itu disaring sebelum `noticeOf` menghitung jumlah dan tautannya;
 * hasil miliknya sendiri tetap. Tidak ada yang tersisa = tidak dikirim.
 */
async function deliver(
  employeeId: string | null,
  sent: SentAppraisal[],
  noticeOf: (first: SentAppraisal, count: number) => Notice,
) {
  if (!employeeId) return;
  const accounts = (await getEmployeeAccountStates([employeeId])).filter((a) => a.isActive);
  let visible = sent;
  if (accounts.some((a) => a.restrictHeadOffice)) {
    const headOffice = await headOfficeIds(sent.map(({ row }) => row.employeeId));
    visible = sent.filter(
      ({ row }) => row.employeeId === employeeId || !headOffice.has(row.employeeId),
    );
  }
  const [first] = visible;
  if (first) await dispatch(accounts, first.eventId, noticeOf(first, visible.length));
}

const toPerson = (employeeId: string | null, sent: SentAppraisal, notice: Notice) =>
  deliver(employeeId, [sent], () => notice);

/** HR PT: tanpa HR yang dibatasi HO (karyawan HO) dan tanpa HR yang penilaiannya sendiri. */
async function toCompanyHr({ row, eventId }: SentAppraisal, notice: Notice) {
  const [headOffice, own] = await Promise.all([
    headOfficeIds([row.employeeId]),
    getEmployeeAccountStates([row.employeeId]),
  ]);
  const recipients = await listCompanyHrRecipients(
    row.companyId,
    new Date(),
    headOffice.has(row.employeeId),
  );
  const ownIds = new Set(own.map((a) => a.accountId));
  await dispatch(
    recipients.filter((r) => !ownIds.has(r.accountId)),
    eventId,
    notice,
  );
}

const TRANSITION_NOTICES: Record<FlowAction, (sent: SentAppraisal) => Promise<unknown>> = {
  SEND_TO_APPRAISER: (sent) =>
    toPerson(sent.row.appraiserId, sent, {
      type: "appraisal.to_appraise",
      ...toAppraise(sent.row),
    }),
  SUBMIT: (sent) =>
    toPerson(sent.row.superiorId, sent, { type: "appraisal.to_approve", ...toApprove(sent.row) }),
  REJECT: (sent) =>
    toPerson(sent.row.appraiserId, sent, {
      type: "appraisal.returned",
      title: "Penilaian kinerja dikembalikan untuk diperbaiki",
      body: "Lihat catatan Superior di Akselerasi Arthasia.",
      link: portal(sent.row.id),
      email: true,
    }),
  APPROVE: async (sent) => {
    // Terpisah: gagal ke karyawan tidak menghilangkan notifikasi HR.
    await quietly(() =>
      toPerson(sent.row.employeeId, sent, {
        type: "appraisal.result_ready",
        title: "Hasil penilaian kinerja Anda sudah tersedia",
        body: `Periode ${period(sent.row)}. Buka Akselerasi Arthasia untuk melihatnya.`,
        link: portal(sent.row.id),
        email: true,
      }),
    );
    await toCompanyHr(sent, {
      type: "appraisal.approved",
      title: "Penilaian kinerja disetujui",
      body: `Periode ${period(sent.row)}. Lihat rekap di Penilaian Kinerja.`,
      link: `/personal/penilaian-kinerja/${sent.row.id}`,
      email: false,
    });
  },
  // PK-D15: karyawan tidak diberi tahu.
  REOPEN: async (sent) => {
    const notice = {
      type: "appraisal.reopened",
      title: "Penilaian kinerja dibuka ulang",
      body: `Penilaian periode ${period(sent.row)} perlu dinilai dan disetujui ulang.`,
      email: true,
    };
    await quietly(() =>
      toPerson(sent.row.appraiserId, sent, { ...notice, link: portal(sent.row.id) }),
    );
    await toPerson(sent.row.superiorId, sent, { ...notice, link: QUEUE.superior });
  },
  // Draf belum pernah sampai ke Penilai. `row.status` = status sebelum dihapus.
  DELETE: async (sent) => {
    if (sent.row.status !== "AWAITING_APPRAISER") return;
    await toPerson(sent.row.appraiserId, sent, {
      type: "appraisal.cancelled",
      title: "Penilaian kinerja dibatalkan HR",
      body: `Periode ${period(sent.row)}.`,
      link: QUEUE.appraiser,
      email: false,
    });
  },
};

export const notifyTransition = (action: FlowAction, sent: SentAppraisal) =>
  quietly(() => TRANSITION_NOTICES[action](sent));

/** T6: hanya orang baru; orang lama kehilangan akses tanpa pemberitahuan (§7). */
export async function notifyReassigned(
  row: Appraisal,
  eventIds: { appraiser?: string | undefined; superior?: string | undefined },
) {
  const type = "appraisal.assigned";
  const { appraiser, superior } = eventIds;
  if (appraiser) {
    await quietly(() =>
      toPerson(row.appraiserId, { row, eventId: appraiser }, { type, ...toAppraise(row) }),
    );
  }
  if (superior) {
    await quietly(() =>
      toPerson(
        row.superiorId,
        { row, eventId: superior },
        row.status === "AWAITING_SUPERIOR"
          ? { type, ...toApprove(row) }
          : {
              type,
              title: "Anda ditunjuk sebagai Superior penilaian kinerja",
              body: `Periode ${period(row)}. Anda diberi tahu lagi saat penilaiannya siap disetujui.`,
              link: QUEUE.superior,
              email: true,
            },
      ),
    );
  }
}

/** Draf massal + `sendNow`: satu notifikasi per Penilai per permintaan, bukan satu per karyawan. */
export async function notifyBulkSent(sent: SentAppraisal[]) {
  const byAppraiser = new Map<string | null, SentAppraisal[]>();
  for (const item of sent) {
    const group = byAppraiser.get(item.row.appraiserId);
    if (group) group.push(item);
    else byAppraiser.set(item.row.appraiserId, [item]);
  }
  const groups = [...byAppraiser.values()];
  // Beberapa sekaligus, sama dengan pembuatan drafnya: koneksi DB tersisa untuk permintaan lain.
  for (let start = 0; start < groups.length; start += 4) {
    await Promise.all(
      groups.slice(start, start + 4).map((group) =>
        quietly(() =>
          deliver(group[0]?.row.appraiserId ?? null, group, ({ row }, count) => ({
            type: "appraisal.to_appraise",
            ...toAppraise(row),
            ...(count > 1
              ? {
                  title: `Ada ${count} penilaian kinerja untuk Anda isi`,
                  link: QUEUE.appraiser,
                }
              : {}),
          })),
        ),
      ),
    );
  }
}
