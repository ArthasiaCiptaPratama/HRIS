-- CreateEnum
CREATE TYPE "payroll"."SalaryScheme" AS ENUM ('GROSS', 'NETT');

-- AlterTable
ALTER TABLE "payroll"."payslips" ADD COLUMN     "salary_scheme" "payroll"."SalaryScheme";
