-- CreateTable
CREATE TABLE "leave"."leave_request_drafts" (
    "id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "leave_type_id" UUID,
    "start_date" DATE,
    "end_date" DATE,
    "reason" VARCHAR(500),
    "attachment_path" VARCHAR(300),
    "resubmitted_from_id" UUID,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "leave_request_drafts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "leave_request_drafts_employee_id_updated_at_idx" ON "leave"."leave_request_drafts"("employee_id", "updated_at" DESC);

-- CreateIndex
CREATE INDEX "leave_request_drafts_expires_at_idx" ON "leave"."leave_request_drafts"("expires_at");

-- CreateIndex
CREATE INDEX "leave_request_drafts_resubmitted_from_id_idx" ON "leave"."leave_request_drafts"("resubmitted_from_id");

-- CreateIndex
CREATE INDEX "leave_request_drafts_leave_type_id_idx" ON "leave"."leave_request_drafts"("leave_type_id");

-- AddForeignKey
ALTER TABLE "leave"."leave_request_drafts" ADD CONSTRAINT "leave_request_drafts_leave_type_id_fkey" FOREIGN KEY ("leave_type_id") REFERENCES "leave"."leave_types"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave"."leave_request_drafts" ADD CONSTRAINT "leave_request_drafts_resubmitted_from_id_fkey" FOREIGN KEY ("resubmitted_from_id") REFERENCES "leave"."leave_requests"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- TM-D81: draf boleh setengah jadi, tapi rentang tanggal bila lengkap harus valid. Prisma tidak mendukung CHECK.
ALTER TABLE "leave"."leave_request_drafts" ADD CONSTRAINT "leave_request_drafts_date_range_check"
  CHECK ("start_date" IS NULL OR "end_date" IS NULL OR "start_date" <= "end_date");
