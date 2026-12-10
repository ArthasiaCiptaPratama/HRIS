-- EMP-D11 (review): karyawan existing yang SUDAH mengirim data lengkapi (completion_submitted_at terisi)
-- sebelum verifikasi identitas ada tidak dikunci ulang saat rilis; yang belum mengirim tetap wajib verifikasi.
UPDATE "employee"."employees"
SET "identity_verified_at" = "completion_submitted_at"
WHERE "completion_required" = true
  AND "completion_submitted_at" IS NOT NULL
  AND "identity_verified_at" IS NULL;
