-- ONB-D4 (review W1a): golongan darah boleh "Belum tahu", disimpan sebagai penanda '?' (kolom VARCHAR(3)).
-- Hanya melonggarkan CHECK (SQL mentah, tidak didukung Prisma); data lama tidak diubah, semua nilai lama tetap lolos.
ALTER TABLE "employee"."employee_personal" DROP CONSTRAINT "employee_personal_blood_type_check";
ALTER TABLE "employee"."employee_personal" ADD CONSTRAINT "employee_personal_blood_type_check"
  CHECK ("blood_type" IS NULL OR "blood_type" = '?' OR "blood_type" ~ '^(A|B|AB|O)[+-]?$');
