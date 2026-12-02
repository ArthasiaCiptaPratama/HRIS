-- CreateEnum
CREATE TYPE "payroll"."PayrollPeriodKind" AS ENUM ('REGULAR', 'THR');

-- CreateEnum
CREATE TYPE "payroll"."PayrollPeriodSource" AS ENUM ('IMPORT', 'CALCULATED');

-- CreateEnum
CREATE TYPE "payroll"."PayrollPeriodStatus" AS ENUM ('DRAFT', 'CALCULATED', 'LOCKED', 'PUBLISHED');

-- CreateEnum
CREATE TYPE "payroll"."PayrollRunKind" AS ENUM ('IMPORT', 'CALCULATE');

-- CreateEnum
CREATE TYPE "payroll"."PayslipItemGroup" AS ENUM ('EARNING', 'DEDUCTION', 'BENEFIT', 'COMPENSATION');

-- AlterEnum
ALTER TYPE "iam"."Permission" ADD VALUE 'payroll.payslip.manage';

-- CreateTable
CREATE TABLE "payroll"."payroll_periods" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "period_start" DATE NOT NULL,
    "period_end" DATE NOT NULL,
    "cutoff_date" DATE NOT NULL,
    "kind" "payroll"."PayrollPeriodKind" NOT NULL DEFAULT 'REGULAR',
    "source" "payroll"."PayrollPeriodSource" NOT NULL,
    "status" "payroll"."PayrollPeriodStatus" NOT NULL DEFAULT 'DRAFT',
    "published_at" TIMESTAMPTZ(6),
    "published_by" UUID,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "payroll_periods_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payroll"."payroll_runs" (
    "id" UUID NOT NULL,
    "period_id" UUID NOT NULL,
    "kind" "payroll"."PayrollRunKind" NOT NULL,
    "actor_id" UUID NOT NULL,
    "row_count" INTEGER NOT NULL,
    "summary" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payroll_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payroll"."payslips" (
    "id" UUID NOT NULL,
    "period_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "header" JSONB NOT NULL,
    "total_earnings" DECIMAL(15,2) NOT NULL,
    "total_deductions" DECIMAL(15,2) NOT NULL,
    "take_home_pay" DECIMAL(15,2) NOT NULL,
    "total_benefits" DECIMAL(15,2) NOT NULL,
    "compensation_net" DECIMAL(15,2) NOT NULL,
    "revision_reason" VARCHAR(300),
    "published_at" TIMESTAMPTZ(6),
    "superseded_at" TIMESTAMPTZ(6),
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payslips_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payroll"."payslip_items" (
    "id" UUID NOT NULL,
    "payslip_id" UUID NOT NULL,
    "component_code" VARCHAR(60) NOT NULL,
    "group" "payroll"."PayslipItemGroup" NOT NULL,
    "amount" DECIMAL(15,2) NOT NULL,

    CONSTRAINT "payslip_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "payroll_periods_status_period_start_idx" ON "payroll"."payroll_periods"("status", "period_start");

-- CreateIndex
CREATE UNIQUE INDEX "payroll_periods_company_id_period_start_period_end_kind_key" ON "payroll"."payroll_periods"("company_id", "period_start", "period_end", "kind");

-- CreateIndex
CREATE INDEX "payroll_runs_period_id_created_at_idx" ON "payroll"."payroll_runs"("period_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "payslips_employee_id_published_at_idx" ON "payroll"."payslips"("employee_id", "published_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "payslips_period_id_employee_id_version_key" ON "payroll"."payslips"("period_id", "employee_id", "version");

-- CreateIndex
CREATE UNIQUE INDEX "payslip_items_payslip_id_component_code_key" ON "payroll"."payslip_items"("payslip_id", "component_code");

-- AddForeignKey
ALTER TABLE "payroll"."payroll_periods" ADD CONSTRAINT "payroll_periods_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "organization"."companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll"."payroll_runs" ADD CONSTRAINT "payroll_runs_period_id_fkey" FOREIGN KEY ("period_id") REFERENCES "payroll"."payroll_periods"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll"."payslips" ADD CONSTRAINT "payslips_period_id_fkey" FOREIGN KEY ("period_id") REFERENCES "payroll"."payroll_periods"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll"."payslips" ADD CONSTRAINT "payslips_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employee"."employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll"."payslip_items" ADD CONSTRAINT "payslip_items_payslip_id_fkey" FOREIGN KEY ("payslip_id") REFERENCES "payroll"."payslips"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- SQL mentah (PAY-D4, PAY-D24): satu slip AKTIF per (periode, karyawan); versi lama diberi superseded_at.
CREATE UNIQUE INDEX "payslips_active_period_employee_key"
    ON "payroll"."payslips" ("period_id", "employee_id")
    WHERE "superseded_at" IS NULL;

-- SQL mentah: rentang periode & nomor versi masuk akal.
ALTER TABLE "payroll"."payroll_periods"
    ADD CONSTRAINT "payroll_periods_range_check" CHECK ("period_end" >= "period_start");
ALTER TABLE "payroll"."payslips"
    ADD CONSTRAINT "payslips_version_check" CHECK ("version" >= 1);
