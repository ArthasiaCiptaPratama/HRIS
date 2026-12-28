-- CreateEnum
CREATE TYPE "employee"."ExternalWorkerType" AS ENUM ('VENDOR', 'OUTSOURCING');

-- CreateEnum
CREATE TYPE "employee"."ExternalWorkerFileKind" AS ENUM ('KTP', 'PHOTO');

-- CreateTable
CREATE TABLE "employee"."vendors" (
    "id" UUID NOT NULL,
    "name" VARCHAR(150) NOT NULL,
    "normalized_name" VARCHAR(150) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "vendors_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employee"."external_workers" (
    "id" UUID NOT NULL,
    "type" "employee"."ExternalWorkerType" NOT NULL,
    "vendor_id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "full_name" VARCHAR(150) NOT NULL,
    "national_id" VARCHAR(16) NOT NULL,
    "job_title" VARCHAR(100) NOT NULL,
    "join_date" DATE NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "end_date" DATE,
    "exit_note" VARCHAR(300),
    "email" VARCHAR(255),
    "phone_number" VARCHAR(30),
    "birth_place" VARCHAR(100),
    "birth_date" DATE,
    "gender" "employee"."Gender",
    "domicile_address" TEXT,
    "domicile_village" VARCHAR(100),
    "domicile_district" VARCHAR(100),
    "domicile_city" VARCHAR(100),
    "domicile_province" VARCHAR(100),
    "ktp_address" TEXT,
    "ktp_village" VARCHAR(100),
    "ktp_district" VARCHAR(100),
    "ktp_city" VARCHAR(100),
    "ktp_province" VARCHAR(100),
    "emergency_contact_name" VARCHAR(150),
    "emergency_contact_relationship" VARCHAR(50),
    "emergency_phone" VARCHAR(30),
    "created_by" UUID NOT NULL,
    "updated_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "external_workers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employee"."external_worker_files" (
    "id" UUID NOT NULL,
    "external_worker_id" UUID NOT NULL,
    "kind" "employee"."ExternalWorkerFileKind" NOT NULL,
    "drive_file_ids" TEXT[],
    "status" "employee"."ImportAttachmentStatus" NOT NULL DEFAULT 'PENDING',
    "reason" VARCHAR(300),
    "attempts" SMALLINT NOT NULL DEFAULT 0,
    "claimed_at" TIMESTAMPTZ(6),
    "processed_at" TIMESTAMPTZ(6),
    "storage_path" VARCHAR(300),
    "content_type" VARCHAR(100),
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "external_worker_files_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "vendors_normalized_name_key" ON "employee"."vendors"("normalized_name");

-- CreateIndex
CREATE INDEX "external_workers_company_id_is_active_idx" ON "employee"."external_workers"("company_id", "is_active");

-- CreateIndex
CREATE INDEX "external_workers_vendor_id_idx" ON "employee"."external_workers"("vendor_id");

-- CreateIndex
CREATE UNIQUE INDEX "external_workers_national_id_key" ON "employee"."external_workers"("national_id");

-- CreateIndex
CREATE INDEX "external_worker_files_status_idx" ON "employee"."external_worker_files"("status");

-- CreateIndex
CREATE UNIQUE INDEX "external_worker_files_external_worker_id_kind_key" ON "employee"."external_worker_files"("external_worker_id", "kind");

-- AddForeignKey
ALTER TABLE "employee"."external_workers" ADD CONSTRAINT "external_workers_vendor_id_fkey" FOREIGN KEY ("vendor_id") REFERENCES "employee"."vendors"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee"."external_workers" ADD CONSTRAINT "external_workers_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "organization"."companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee"."external_worker_files" ADD CONSTRAINT "external_worker_files_external_worker_id_fkey" FOREIGN KEY ("external_worker_id") REFERENCES "employee"."external_workers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- EXT-D5/D6: penjaga terakhir di samping validasi service. Orang nonaktif wajib punya tanggal selesai.
ALTER TABLE "employee"."external_workers"
  ADD CONSTRAINT "external_workers_national_id_check" CHECK ("national_id" ~ '^[0-9]{16}$'),
  ADD CONSTRAINT "external_workers_dates_check" CHECK ("end_date" >= "join_date"),
  ADD CONSTRAINT "external_workers_inactive_check" CHECK ("is_active" OR "end_date" IS NOT NULL);

ALTER TABLE "employee"."external_worker_files"
  ADD CONSTRAINT "external_worker_files_drive_file_ids_check" CHECK (cardinality("drive_file_ids") <= 10),
  ADD CONSTRAINT "external_worker_files_attempts_check" CHECK ("attempts" >= 0);
