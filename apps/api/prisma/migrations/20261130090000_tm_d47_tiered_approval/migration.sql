-- AlterEnum
ALTER TYPE "approval"."ApprovalMode" ADD VALUE 'TIERED';

-- DropIndex
DROP INDEX "approval"."approval_steps_request_id_kind_key";

-- AlterTable
ALTER TABLE "approval"."approval_steps" ADD COLUMN     "approver_employee_id" UUID,
ADD COLUMN     "level" SMALLINT NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "organization"."departments" ADD COLUMN     "approval_levels" SMALLINT;

-- CreateIndex
CREATE INDEX "approval_steps_approver_employee_id_decision_idx" ON "approval"."approval_steps"("approver_employee_id", "decision");

-- CreateIndex
CREATE UNIQUE INDEX "approval_steps_request_id_kind_level_key" ON "approval"."approval_steps"("request_id", "kind", "level");


-- TM-D47: jumlah tingkat atasan per unit 1–3; NULL = ikut induk (akar NULL = 1). Prisma tidak mendukung CHECK.
ALTER TABLE "organization"."departments" ADD CONSTRAINT "departments_approval_levels_check"
  CHECK ("approval_levels" IS NULL OR "approval_levels" BETWEEN 1 AND 3);

-- TM-D47/D48: 0 = langkah tidak berjenjang (HR, mode PARALLEL/SINGLE); 1–3 = tingkat atasan mode TIERED.
-- Baris lama otomatis 0 lewat DEFAULT (tanpa backfill); kunci unik (request, kind, level) tetap terpenuhi.
ALTER TABLE "approval"."approval_steps" ADD CONSTRAINT "approval_steps_level_check"
  CHECK ("level" BETWEEN 0 AND 3);
