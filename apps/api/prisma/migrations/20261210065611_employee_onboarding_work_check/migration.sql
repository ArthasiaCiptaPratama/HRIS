-- AlterTable
ALTER TABLE "employee"."employees" ADD COLUMN     "onboarding_work_checked_at" TIMESTAMPTZ(6),
ADD COLUMN     "onboarding_work_note" VARCHAR(500);
