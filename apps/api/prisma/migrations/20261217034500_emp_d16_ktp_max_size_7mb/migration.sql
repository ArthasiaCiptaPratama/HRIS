-- EMP-D16: batas unggah KTP 5 MB → 7 MB. CHECK mengikuti batas jenis terbesar; jenis selain KTP tetap
-- dibatasi 5 MB oleh aplikasi (`documentMaxSizeMb`). Nilai KTP yang sudah diubah SA tidak disentuh.
ALTER TABLE "employee"."document_types" DROP CONSTRAINT "document_types_max_size_check";
ALTER TABLE "employee"."document_types"
  ADD CONSTRAINT "document_types_max_size_check" CHECK ("max_size_mb" BETWEEN 1 AND 7);

UPDATE "employee"."document_types"
SET "max_size_mb" = 7, "updated_at" = CURRENT_TIMESTAMP
WHERE "code" = 'KTP' AND "max_size_mb" = 5;
