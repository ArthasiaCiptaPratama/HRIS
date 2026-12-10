-- AlterTable
ALTER TABLE "leave"."leave_requests" ADD COLUMN     "location_missing_notified_at" TIMESTAMPTZ(6),
ADD COLUMN     "location_photo_required" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "location_reminder_first_sent_at" TIMESTAMPTZ(6),
ADD COLUMN     "location_reminder_last_sent_at" TIMESTAMPTZ(6);

-- AlterTable
ALTER TABLE "leave"."leave_types" ADD COLUMN     "requires_location_photo" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "leave"."leave_location_photos" (
    "id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "leave_request_id" UUID,
    "leave_report_id" UUID,
    "storage_path" VARCHAR(300) NOT NULL,
    "latitude" DECIMAL(9,6) NOT NULL,
    "longitude" DECIMAL(9,6) NOT NULL,
    "accuracy_m" INTEGER NOT NULL,
    "altitude_m" INTEGER,
    "is_mock" BOOLEAN NOT NULL DEFAULT false,
    "captured_at" TIMESTAMPTZ(6) NOT NULL,
    "work_date" DATE NOT NULL,
    "photo_purged_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "leave_location_photos_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "leave_location_photos_leave_request_id_key" ON "leave"."leave_location_photos"("leave_request_id");

-- CreateIndex
CREATE UNIQUE INDEX "leave_location_photos_leave_report_id_key" ON "leave"."leave_location_photos"("leave_report_id");

-- CreateIndex
CREATE INDEX "leave_location_photos_captured_at_idx" ON "leave"."leave_location_photos"("captured_at");

-- CreateIndex
CREATE INDEX "leave_location_photos_employee_id_idx" ON "leave"."leave_location_photos"("employee_id");

-- AddForeignKey
ALTER TABLE "leave"."leave_location_photos" ADD CONSTRAINT "leave_location_photos_leave_request_id_fkey" FOREIGN KEY ("leave_request_id") REFERENCES "leave"."leave_requests"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave"."leave_location_photos" ADD CONSTRAINT "leave_location_photos_leave_report_id_fkey" FOREIGN KEY ("leave_report_id") REFERENCES "leave"."leave_reports"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- TM-D68: foto lokasi selalu milik pengajuan dan/atau lapor cepat (dari lapor cepat dibawa ke pengajuan,
-- jadi keduanya boleh terisi). Prisma tidak mendukung CHECK.
ALTER TABLE "leave"."leave_location_photos" ADD CONSTRAINT "leave_location_photos_parent_check"
  CHECK ("leave_request_id" IS NOT NULL OR "leave_report_id" IS NOT NULL);
