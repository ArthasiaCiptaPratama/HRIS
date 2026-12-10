-- AlterTable
ALTER TABLE "employee"."employees" ADD COLUMN     "identity_check_failures" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "identity_verified_at" TIMESTAMPTZ(6);
