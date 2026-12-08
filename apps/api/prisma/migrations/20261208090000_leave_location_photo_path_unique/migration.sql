-- TM-D101: satu objek foto lokasi hanya untuk satu baris (jaring pengaman validasi aplikasi; P2002 → 422).
-- Gagal bila ada storage_path ganda — cek dulu: SELECT storage_path FROM leave.leave_location_photos GROUP BY 1 HAVING count(*) > 1;

-- CreateIndex
CREATE UNIQUE INDEX "leave_location_photos_storage_path_key" ON "leave"."leave_location_photos"("storage_path");
