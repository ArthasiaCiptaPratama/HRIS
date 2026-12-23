import { createHash } from "node:crypto";
import {
  EXTERNAL_PERSONAL_KEYS,
  type ExternalImportRow,
  externalFieldLabel,
  externalIssueMessage,
  findSimilarMaster,
  type ImportFieldKey,
  type ImportRowIssue,
  normalizeExternalRow,
  normalizeVendorName,
} from "@hris/shared";
import { type Actor, isCompanyInScope, isInCompanyScope } from "../../core/access/index.ts";
import { writeAudit } from "../../core/audit.ts";
import { ConflictError } from "../../core/errors.ts";
import { lockNationalIds } from "../../core/national-id-lock.ts";
import { findActiveNationalIdOwners } from "../employee/index.ts";
import * as policy from "./external-worker.policy.ts";
import * as repository from "./external-worker.repository.ts";
import type {
  CommitBody,
  CommitResult,
  ImportBody,
  ImportPreview,
} from "./external-worker.schema.ts";
import {
  assertCanAdd,
  assertTargetCompany,
  auditBase,
  iso,
  NIK_INTERNAL_ACTIVE,
  NIK_REGISTERED,
  type RequestContext,
  toColumns,
  toDate,
} from "./external-worker.service.ts";

// EXT-D3: import hanya menambah (CREATE), melewati (SKIP), atau menahan (HOLD) — tidak pernah mengubah data lama.
// Semua dihitung ulang di server; browser hanya mengirim baris yang sudah dipetakan.

const MESSAGES = {
  NIK_REGISTERED,
  NIK_INTERNAL_ACTIVE,
  INACTIVE: "Orang ini sudah terdaftar tetapi nonaktif. Buka datanya lalu Aktifkan kembali.",
  DIFFERENT_PLACEMENT:
    "Orang ini sudah terdaftar dengan vendor, PT, atau jenis berbeda. Buka datanya lalu Pindahkan.",
  DUPLICATE_CONFLICT:
    "NIK yang sama muncul lebih dari sekali dengan isi berbeda. Sisakan satu yang benar.",
  VENDOR_CHOICE_REQUIRED: "Pilih dulu: pakai vendor yang sudah ada atau buat baru.",
  DUPLICATE_IN_FILE: "Baris yang sama sudah ada di atas.",
} as const;

type Issue = ImportPreview["rows"][number]["issues"][number];
type Vendor = ImportPreview["vendors"][number];

interface Plan {
  sourceRow: number;
  row: ExternalImportRow;
  vendorKey: string;
  action: "CREATE" | "SKIP" | "HOLD";
  issues: Issue[];
}

const toIssue = (i: ImportRowIssue): Issue => ({
  field: i.field as Issue["field"],
  code: i.code,
  severity: i.severity,
  message: externalIssueMessage(i.code),
});

type VendorTarget = { id: string } | { createKey: string } | null;

/** Nama vendor di file → vendor lama, vendor baru, atau menunggu pilihan HR (tidak pernah digabung otomatis). */
function resolveVendors(
  names: Map<string, { name: string; rowCount: number }>,
  existing: Awaited<ReturnType<typeof repository.listVendors>>,
  choices: ImportBody["vendorChoices"],
) {
  const vendors: Vendor[] = [];
  const targets = new Map<string, VendorTarget>();
  const seen: { key: string; name: string }[] = [];
  for (const [key, { name, rowCount }] of names) {
    const exact = existing.find((v) => v.normalizedName === key);
    const choice = choices[key];
    const known = existing.find((v) => choice && "vendorId" in choice && v.id === choice.vendorId);
    const other = choice && "sameAs" in choice ? targets.get(choice.sameAs) : undefined;
    const match = findSimilarMaster(name, existing);
    const inFile = match ? null : findSimilarMaster(name, seen);
    const similar = match
      ? { id: match.id, key: match.normalizedName, name: match.name }
      : inFile && { id: null, key: inFile.key, name: inFile.name };

    let target: VendorTarget = null;
    if (exact) target = { id: exact.id };
    else if (known) target = { id: known.id };
    else if (other) target = other;
    else if (!similar || (choice && "create" in choice)) target = { createKey: key };

    targets.set(key, target);
    seen.push({ key, name });
    vendors.push({
      key,
      name,
      rowCount,
      status: !target ? "CHOICE_REQUIRED" : "id" in target ? "EXISTING" : "NEW",
      similar: exact ? null : similar,
    });
  }
  return { vendors, targets };
}

/** Nama isian yang berbeda dari data tersimpan (tanpa nilai), sebatas yang boleh dilihat aktor. */
function differingFields(
  row: ExternalImportRow,
  saved: Awaited<ReturnType<typeof repository.findByNationalIds>>[number],
  canReadPersonal: boolean,
): string[] {
  const labels: Partial<Record<keyof ExternalImportRow, ImportFieldKey>> = {
    jobTitle: "positionName",
    email: "personalEmail",
  };
  const keys = [
    "fullName",
    "jobTitle",
    "joinDate",
    ...(canReadPersonal ? EXTERNAL_PERSONAL_KEYS : []),
  ] as const;
  return keys
    .filter((key) => {
      const value = saved[key];
      return row[key] !== undefined && row[key] !== (value instanceof Date ? iso(value) : value);
    })
    .map((key) => externalFieldLabel(labels[key] ?? (key as ImportFieldKey)));
}

function readRows(actor: Actor, body: ImportBody) {
  const skippedFields: ImportPreview["skippedFields"] = [];
  if (!policy.canWriteExternalFile(actor, "KTP") && body.rows.some((r) => r.raw.attachKtp))
    skippedFields.push("attachKtp");
  const plans = body.rows.map(({ sourceRow, raw }): Plan => {
    const { row, issues } = normalizeExternalRow(raw);
    // Tanpa izin dokumen, ID Drive KTP tidak dibaca lebih jauh dan tidak disimpan.
    if (skippedFields.length > 0) delete row.ktpFileIds;
    return {
      sourceRow,
      row,
      vendorKey: normalizeVendorName(row.vendorName ?? ""),
      action: issues.some((i) => i.severity === "ERROR") ? "HOLD" : "CREATE",
      issues: issues.map(toIssue),
    };
  });
  return { plans, skippedFields };
}

/** Menilai semua baris terhadap isi DB. Saat Simpan dijalankan di bawah kunci NIK. */
async function analyze(
  tx: repository.ExternalTx,
  actor: Actor,
  body: ImportBody,
  { plans, skippedFields }: ReturnType<typeof readRows>,
) {
  const mark = (
    plan: Plan,
    action: Plan["action"],
    code: keyof typeof MESSAGES,
    field?: Issue["field"],
  ) => {
    plan.action = action;
    plan.issues.push({
      field: field ?? "ktpNumber",
      code,
      severity: action === "HOLD" ? "ERROR" : "WARNING",
      message: MESSAGES[code],
    });
  };

  const byNik = new Map<string, Plan[]>();
  for (const plan of plans) {
    const nik = plan.row.nationalId;
    if (nik) byNik.set(nik, [...(byNik.get(nik) ?? []), plan]);
  }
  for (const group of byNik.values()) {
    const content = ({ row, vendorKey }: Plan) => JSON.stringify({ ...row, vendorName: vendorKey });
    const [first, ...rest] = group as [Plan, ...Plan[]];
    if (rest.every((p) => content(p) === content(first)))
      for (const p of rest) mark(p, "SKIP", "DUPLICATE_IN_FILE");
    else for (const p of group) mark(p, "HOLD", "DUPLICATE_CONFLICT");
  }

  const niks = [...byNik.keys()];
  const saved = new Map(
    (await repository.findByNationalIds(tx, niks)).map((w) => [w.nationalId, w]),
  );
  const internal = new Map(
    (await findActiveNationalIdOwners(tx, niks)).map((o) => [o.nationalId, o]),
  );

  const candidates: Plan[] = [];
  for (const plan of plans.filter((p) => p.action === "CREATE")) {
    const nik = plan.row.nationalId as string;
    const worker = saved.get(nik);
    const owner = internal.get(nik);
    if (worker && !isCompanyInScope(actor, worker.companyId)) mark(plan, "HOLD", "NIK_REGISTERED");
    // Sebelum INACTIVE: mengaktifkan kembali akan ditolak selama ia masih karyawan aktif.
    else if (owner)
      mark(plan, "HOLD", isInCompanyScope(actor, owner) ? "NIK_INTERNAL_ACTIVE" : "NIK_REGISTERED");
    else if (worker && !worker.isActive) mark(plan, "HOLD", "INACTIVE");
    else if (worker && (worker.companyId !== body.companyId || worker.type !== body.type))
      mark(plan, "HOLD", "DIFFERENT_PLACEMENT");
    else candidates.push(plan);
  }

  const names = new Map<string, { name: string; rowCount: number }>();
  for (const { vendorKey, row } of candidates) {
    const entry = names.get(vendorKey) ?? { name: row.vendorName as string, rowCount: 0 };
    names.set(vendorKey, { ...entry, rowCount: entry.rowCount + 1 });
  }
  const { vendors, targets } = resolveVendors(
    names,
    await repository.listVendors(tx),
    body.vendorChoices,
  );
  const canReadPersonal = policy.canReadExternalPersonal(actor);
  for (const plan of candidates) {
    const target = targets.get(plan.vendorKey);
    const worker = saved.get(plan.row.nationalId as string);
    if (!target) mark(plan, "HOLD", "VENDOR_CHOICE_REQUIRED", "companyCode");
    else if (worker && !("id" in target && target.id === worker.vendorId))
      mark(plan, "HOLD", "DIFFERENT_PLACEMENT");
    else if (worker) {
      plan.action = "SKIP";
      const fields = differingFields(plan.row, worker, canReadPersonal);
      plan.issues = [
        {
          field: "ktpNumber",
          code: "ALREADY_REGISTERED",
          severity: "WARNING",
          message: fields.length
            ? `Sudah terdaftar. Isi file berbeda pada: ${fields.join(", ")}. Data lama tidak diubah.`
            : "Sudah terdaftar.",
        },
      ];
    }
  }

  const count = (action: Plan["action"]) => plans.filter((p) => p.action === action).length;
  const result = {
    counts: {
      total: plans.length,
      create: count("CREATE"),
      skip: count("SKIP"),
      hold: count("HOLD"),
    },
    rows: plans.map(({ sourceRow, action, issues }) => ({ sourceRow, action, issues })),
    vendors,
    skippedFields,
  };
  // Berubah bila isi baris, pilihan, atau data terkait di sistem berubah sejak pratinjau.
  const previewHash = createHash("sha256")
    .update(
      JSON.stringify([
        body.type,
        body.companyId,
        result,
        plans.map((p) => p.row),
        [...targets],
        [...saved.values()].map((w) => `${w.id}:${w.updatedAt.toISOString()}`).sort(),
      ]),
    )
    .digest("hex");
  return { preview: { ...result, previewHash } satisfies ImportPreview, plans, targets };
}

/** Tautan Drive → antrean; isian yang bukan tautan Drive → dilewati dengan alasan di detail orangnya. */
function queuedFile(
  plan: Plan,
  kind: "KTP" | "PHOTO",
  field: "attachKtp" | "attachPhoto",
  driveFileIds: string[] | undefined,
) {
  if (driveFileIds) return [{ kind, driveFileIds }];
  const issue = plan.issues.find((i) => i.field === field);
  return issue
    ? [{ kind, driveFileIds: [], status: "SKIPPED" as const, reason: issue.message }]
    : [];
}

export async function previewImport(ctx: RequestContext, body: ImportBody): Promise<ImportPreview> {
  assertCanAdd(ctx.actor);
  await assertTargetCompany(ctx.actor, body.companyId);
  const read = readRows(ctx.actor, body);
  return repository.withTransaction(
    async (tx) => (await analyze(tx, ctx.actor, body, read)).preview,
  );
}

export async function commitImport(ctx: RequestContext, body: CommitBody): Promise<CommitResult> {
  assertCanAdd(ctx.actor);
  await assertTargetCompany(ctx.actor, body.companyId);
  const read = readRows(ctx.actor, body);
  const niks = read.plans.flatMap((p) => p.row.nationalId ?? []);
  return repository.withTransaction(async (tx) => {
    await lockNationalIds(tx, niks);
    const { preview, plans, targets } = await analyze(tx, ctx.actor, body, read);
    if (preview.previewHash !== body.previewHash)
      throw new ConflictError("Data berubah sejak pratinjau. Ulangi pratinjau sebelum menyimpan.");

    const creating = plans.filter((p) => p.action === "CREATE");
    const newVendors = new Map<string, { id: string; created: boolean }>();
    const targetOf = (p: Plan) => targets.get(p.vendorKey) as NonNullable<VendorTarget>;
    // Urut nama: dua import bersamaan tidak saling menunggu vendor yang sama.
    const keys = creating.flatMap((p) => {
      const target = targetOf(p);
      return "createKey" in target ? [target.createKey] : [];
    });
    for (const key of [...new Set(keys)].sort()) {
      const name = preview.vendors.find((v) => v.key === key)?.name as string;
      newVendors.set(key, await repository.findOrCreateVendor(tx, name));
    }

    const by = { createdBy: ctx.actor.accountId };
    const workers = creating.map((plan) => {
      const { vendorName: _vendor, ktpFileIds, photoFileIds, ...fields } = plan.row;
      const target = targetOf(plan);
      return {
        files: [
          ...(preview.skippedFields.includes("attachKtp")
            ? []
            : queuedFile(plan, "KTP", "attachKtp", ktpFileIds)),
          ...queuedFile(plan, "PHOTO", "attachPhoto", photoFileIds),
        ],
        data: {
          ...toColumns(fields),
          id: crypto.randomUUID(),
          type: body.type,
          companyId: body.companyId,
          vendorId: "id" in target ? target.id : (newVendors.get(target.createKey)?.id as string),
          fullName: fields.fullName as string,
          nationalId: fields.nationalId as string,
          jobTitle: fields.jobTitle as string,
          joinDate: toDate(fields.joinDate as string),
          ...by,
          updatedBy: ctx.actor.accountId,
        },
      };
    });
    await repository.createMany(
      tx,
      workers.map((w) => w.data),
    );
    await repository.createFiles(
      tx,
      workers.flatMap(({ data, files }) =>
        files.map((file) => ({ externalWorkerId: data.id, ...file, ...by })),
      ),
    );
    const vendorsCreated = [...newVendors.values()].filter((v) => v.created).length;
    await writeAudit(
      {
        ...auditBase(ctx),
        action: "external_worker.import.completed",
        entityType: "external_worker.import",
        after: {
          type: body.type,
          companyId: body.companyId,
          counts: preview.counts,
          vendorsCreated,
          skippedFields: preview.skippedFields,
        },
      },
      tx,
    );
    return { counts: preview.counts, vendorsCreated };
  });
}
