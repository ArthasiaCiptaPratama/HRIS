-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "appraisal";

-- CreateEnum
CREATE TYPE "appraisal"."AppraisalSemester" AS ENUM ('S1', 'S2');

-- CreateEnum
CREATE TYPE "appraisal"."AppraisalRating" AS ENUM ('POOR', 'AVERAGE', 'GOOD', 'EXCELLENT');

-- CreateEnum
CREATE TYPE "appraisal"."AppraisalStatus" AS ENUM ('DRAFT', 'AWAITING_APPRAISER', 'AWAITING_SUPERIOR', 'APPROVED');

-- CreateEnum
CREATE TYPE "appraisal"."AppraisalEventAction" AS ENUM ('CREATE', 'SEND_TO_APPRAISER', 'SUBMIT', 'APPROVE', 'REJECT', 'REOPEN', 'REASSIGN_APPRAISER', 'REASSIGN_SUPERIOR', 'DELETE');

-- CreateTable
CREATE TABLE "appraisal"."appraisals" (
    "id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "status" "appraisal"."AppraisalStatus" NOT NULL DEFAULT 'DRAFT',
    "revision" SMALLINT NOT NULL DEFAULT 1,
    "template_code" VARCHAR(10) NOT NULL,
    "template_revision" VARCHAR(40) NOT NULL,
    "period_year" SMALLINT NOT NULL,
    "period_semester" "appraisal"."AppraisalSemester" NOT NULL,
    "appraiser_id" UUID,
    "superior_id" UUID,
    "employee_position_name" VARCHAR(100) NOT NULL,
    "employee_grade_name" VARCHAR(100),
    "employee_department_name" VARCHAR(100) NOT NULL,
    "appraiser_position_name" VARCHAR(100),
    "superior_position_name" VARCHAR(100),
    "max_score" SMALLINT NOT NULL,
    "total_score" SMALLINT,
    "percentage" DECIMAL(5,2),
    "rating" "appraisal"."AppraisalRating",
    "notes" TEXT NOT NULL DEFAULT '',
    "development_areas" TEXT NOT NULL DEFAULT '',
    "submitted_at" TIMESTAMPTZ(6),
    "approved_at" TIMESTAMPTZ(6),
    "created_by_account_id" UUID NOT NULL,
    "updated_by_account_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "deleted_at" TIMESTAMPTZ(6),
    "deleted_by_account_id" UUID,

    CONSTRAINT "appraisals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "appraisal"."appraisal_scores" (
    "id" UUID NOT NULL,
    "appraisal_id" UUID NOT NULL,
    "criterion_code" VARCHAR(30) NOT NULL,
    "score" SMALLINT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "appraisal_scores_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "appraisal"."appraisal_events" (
    "id" UUID NOT NULL,
    "appraisal_id" UUID NOT NULL,
    "revision" SMALLINT NOT NULL,
    "action" "appraisal"."AppraisalEventAction" NOT NULL,
    "from_status" "appraisal"."AppraisalStatus",
    "to_status" "appraisal"."AppraisalStatus",
    "actor_account_id" UUID NOT NULL,
    "actor_employee_id" UUID,
    "note" TEXT,
    "details" JSONB,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "appraisal_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "appraisals_appraiser_id_status_idx" ON "appraisal"."appraisals"("appraiser_id", "status");

-- CreateIndex
CREATE INDEX "appraisals_superior_id_status_idx" ON "appraisal"."appraisals"("superior_id", "status");

-- CreateIndex
CREATE INDEX "appraisals_company_id_period_year_period_semester_status_idx" ON "appraisal"."appraisals"("company_id", "period_year", "period_semester", "status");

-- CreateIndex
CREATE INDEX "appraisals_employee_id_status_idx" ON "appraisal"."appraisals"("employee_id", "status");

-- CreateIndex
CREATE INDEX "appraisals_period_year_period_semester_idx" ON "appraisal"."appraisals"("period_year", "period_semester");

-- CreateIndex
CREATE UNIQUE INDEX "appraisal_scores_appraisal_id_criterion_code_key" ON "appraisal"."appraisal_scores"("appraisal_id", "criterion_code");

-- CreateIndex
CREATE INDEX "appraisal_events_appraisal_id_created_at_idx" ON "appraisal"."appraisal_events"("appraisal_id", "created_at");

-- AddForeignKey
ALTER TABLE "appraisal"."appraisals" ADD CONSTRAINT "appraisals_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employee"."employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "appraisal"."appraisals" ADD CONSTRAINT "appraisals_appraiser_id_fkey" FOREIGN KEY ("appraiser_id") REFERENCES "employee"."employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "appraisal"."appraisals" ADD CONSTRAINT "appraisals_superior_id_fkey" FOREIGN KEY ("superior_id") REFERENCES "employee"."employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "appraisal"."appraisals" ADD CONSTRAINT "appraisals_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "organization"."companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "appraisal"."appraisal_scores" ADD CONSTRAINT "appraisal_scores_appraisal_id_fkey" FOREIGN KEY ("appraisal_id") REFERENCES "appraisal"."appraisals"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "appraisal"."appraisal_events" ADD CONSTRAINT "appraisal_events_appraisal_id_fkey" FOREIGN KEY ("appraisal_id") REFERENCES "appraisal"."appraisals"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------------------------------------
-- SQL mentah (rancangan-skema-api.md §3.5): Prisma tidak mendukung CHECK dan index unik parsial.
-- Portabel (D-023): tanpa extension, tanpa rujukan auth/storage.
-- ---------------------------------------------------------------------------------------------------------

-- PK-D2: skala formulir 1–4.
ALTER TABLE "appraisal"."appraisal_scores"
  ADD CONSTRAINT "appraisal_scores_score_check" CHECK ("score" BETWEEN 1 AND 4);

ALTER TABLE "appraisal"."appraisals"
  -- Maks = jumlah kriteria × 4.
  ADD CONSTRAINT "appraisals_max_score_check" CHECK ("max_score" > 0 AND "max_score" % 4 = 0),
  -- PK-D9: hasil terisi TEPAT di AWAITING_SUPERIOR/APPROVED, lengkap atau kosong bersama.
  -- PK-D3: total antara jumlah kriteria × 1 dan maks; persen = rumus @hris/shared `percentage()`
  -- (total ÷ maks × 100, 2 desimal setengah-naik dengan bilangan bulat; pembagian integer = floor).
  ADD CONSTRAINT "appraisals_result_check" CHECK (
    (("status" IN ('AWAITING_SUPERIOR', 'APPROVED')) = ("total_score" IS NOT NULL))
    AND (("total_score" IS NULL) = ("percentage" IS NULL))
    AND (("total_score" IS NULL) = ("rating" IS NULL))
    AND ("total_score" IS NULL OR (
      "total_score" BETWEEN "max_score" / 4 AND "max_score"
      AND "percentage" * 100 = ("total_score" * 20000 + "max_score") / (2 * "max_score")
    ))
  ),
  -- Review Oatse (6): penilai & superior wajib sejak dikirim (selain DRAFT).
  ADD CONSTRAINT "appraisals_people_check" CHECK (
    "status" = 'DRAFT' OR ("appraiser_id" IS NOT NULL AND "superior_id" IS NOT NULL)
  ),
  -- §2.4 butir 4: tidak menilai/menyetujui diri sendiri.
  ADD CONSTRAINT "appraisals_distinct_people_check" CHECK (
    "appraiser_id" IS DISTINCT FROM "employee_id" AND "superior_id" IS DISTINCT FROM "employee_id"
  ),
  -- §2.4 butir 5, PK-OD25 rekomendasi (a): penilai ≠ superior (null di DRAFT tetap boleh).
  ADD CONSTRAINT "appraisals_appraiser_superior_check" CHECK (
    "appraiser_id" IS NULL OR "superior_id" IS NULL OR "appraiser_id" <> "superior_id"
  ),
  -- Tanggal ajukan/setujui mengikuti status.
  ADD CONSTRAINT "appraisals_status_dates_check" CHECK (
    (("status" IN ('AWAITING_SUPERIOR', 'APPROVED')) = ("submitted_at" IS NOT NULL))
    AND (("status" = 'APPROVED') = ("approved_at" IS NOT NULL))
  ),
  -- PK-D11: revisi mulai 1, +1 tiap buka ulang.
  ADD CONSTRAINT "appraisals_revision_check" CHECK ("revision" >= 1),
  ADD CONSTRAINT "appraisals_period_year_check" CHECK ("period_year" BETWEEN 2000 AND 2100),
  -- Soft delete: waktu & pelaku terisi bersama.
  ADD CONSTRAINT "appraisals_deleted_check" CHECK (("deleted_at" IS NULL) = ("deleted_by_account_id" IS NULL));

-- Catatan wajib untuk keputusan yang mengembalikan/mengubah alur: REJECT (PK-D13), REOPEN (PK-D11),
-- REASSIGN_*, dan DELETE dari selain DRAFT (PK-OD15 rekomendasi b).
ALTER TABLE "appraisal"."appraisal_events"
  ADD CONSTRAINT "appraisal_events_note_check" CHECK (
    ("action" NOT IN ('REJECT', 'REOPEN', 'REASSIGN_APPRAISER', 'REASSIGN_SUPERIOR')
      AND NOT ("action" = 'DELETE' AND "from_status" IS DISTINCT FROM 'DRAFT'))
    OR ("note" IS NOT NULL AND length(btrim("note")) > 0)
  ),
  ADD CONSTRAINT "appraisal_events_revision_check" CHECK ("revision" >= 1);

-- PK-D4: satu penilaian AKTIF per karyawan per periode; baris terhapus (soft delete) tidak dihitung.
-- Prisma tidak mendukung index unik parsial (preseden: asset_assignments, data_change_requests, payroll).
CREATE UNIQUE INDEX "appraisals_employee_period_active_key"
  ON "appraisal"."appraisals" ("employee_id", "period_year", "period_semester")
  WHERE "deleted_at" IS NULL;
