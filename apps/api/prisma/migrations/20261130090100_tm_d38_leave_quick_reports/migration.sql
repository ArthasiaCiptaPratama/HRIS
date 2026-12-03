-- CreateEnum
CREATE TYPE "leave"."LeaveReportStatus" AS ENUM ('AWAITING_REASON', 'COMPLETED', 'AUTO_DECIDED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "leave"."LeaveRejectConsequence" AS ENUM ('ANNUAL', 'UNPAID');

-- AlterTable
ALTER TABLE "leave"."leave_requests" ADD COLUMN     "reject_consequence" "leave"."LeaveRejectConsequence",
ADD COLUMN     "reject_consequence_changed_at" TIMESTAMPTZ(6),
ADD COLUMN     "reject_consequence_changed_by_account_id" UUID,
ADD COLUMN     "reject_consequence_note" VARCHAR(500);

-- CreateTable
CREATE TABLE "leave"."leave_reports" (
    "id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "start_date" DATE NOT NULL,
    "end_date" DATE NOT NULL,
    "work_dates" DATE[],
    "days" SMALLINT NOT NULL,
    "leave_type_id" UUID,
    "status" "leave"."LeaveReportStatus" NOT NULL DEFAULT 'AWAITING_REASON',
    "reported_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by_employee_id" UUID NOT NULL,
    "reminder_sent_at" TIMESTAMPTZ(6),
    "completed_at" TIMESTAMPTZ(6),
    "auto_decided_at" TIMESTAMPTZ(6),
    "cancelled_at" TIMESTAMPTZ(6),
    "leave_request_id" UUID,
    "idempotency_key" VARCHAR(64),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "leave_reports_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "leave"."leave_request_nudges" (
    "id" UUID NOT NULL,
    "request_id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "leave_request_nudges_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "leave_reports_leave_request_id_key" ON "leave"."leave_reports"("leave_request_id");

-- CreateIndex
CREATE UNIQUE INDEX "leave_reports_idempotency_key_key" ON "leave"."leave_reports"("idempotency_key");

-- CreateIndex
CREATE INDEX "leave_reports_employee_id_reported_at_idx" ON "leave"."leave_reports"("employee_id", "reported_at");

-- CreateIndex
CREATE INDEX "leave_reports_status_reported_at_idx" ON "leave"."leave_reports"("status", "reported_at");

-- CreateIndex
CREATE INDEX "leave_reports_company_id_status_idx" ON "leave"."leave_reports"("company_id", "status");

-- CreateIndex
CREATE INDEX "leave_reports_leave_type_id_idx" ON "leave"."leave_reports"("leave_type_id");

-- CreateIndex
CREATE INDEX "leave_request_nudges_request_id_created_at_idx" ON "leave"."leave_request_nudges"("request_id", "created_at");

-- AddForeignKey
ALTER TABLE "leave"."leave_reports" ADD CONSTRAINT "leave_reports_leave_type_id_fkey" FOREIGN KEY ("leave_type_id") REFERENCES "leave"."leave_types"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave"."leave_reports" ADD CONSTRAINT "leave_reports_leave_request_id_fkey" FOREIGN KEY ("leave_request_id") REFERENCES "leave"."leave_requests"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave"."leave_request_nudges" ADD CONSTRAINT "leave_request_nudges_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "leave"."leave_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- TM-D39: satu laporan cepat 1–7 hari, rentang tanggal sah. Prisma tidak mendukung CHECK.
ALTER TABLE "leave"."leave_reports" ADD CONSTRAINT "leave_reports_period_check"
  CHECK ("end_date" >= "start_date" AND "days" BETWEEN 1 AND 7);
