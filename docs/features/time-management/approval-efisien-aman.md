# Rancangan — Approval efisien, mudah, dan aman (mitigasi risiko)

> **Status:** rancangan 2026-12-04 (HEAD `8e54c14`), **belum ada kode dan belum ada keputusan**. Semua isi bagian 4–7 adalah usulan; keputusan baru diambil pengguna saat tugas perbaikan approval diminta (nomor `TM-D…` diberikan saat itu, bukan di sini).
> Dasar: pembacaan kode saat ini (rujukan `file:simbol` di bawah, path relatif ke `apps/api/src/modules/`), kartu `tm-approval` dan `tm-cuti`, dan rancangan [lapor cepat & approval berjenjang](lapor-cepat-approval-berjenjang.md) (TM-D38–D74; tidak disalin di sini).
> Tanpa data pribadi, nominal rupiah, atau nama karyawan sungguhan. Klaim yang hanya dari pembacaan kode (belum diuji) ditandai "dugaan".

## 1. Ringkasan & ruang lingkup

**Tujuan:** approval tetap cepat bagi atasan/HR (sedikit klik, jelas apa yang diputuskan) tetapi tidak bisa disalahgunakan atau macet tanpa terlihat.

| Subjek | Memakai mesin approval | Fokus dokumen ini |
|---|---|---|
| Cuti, izin, sakit (`LEAVE`, `PERMIT`), termasuk lapor cepat "Saya tidak masuk" | ya, mode `TIERED` | **utama** |
| Absen (`ATTENDANCE_PUNCH`/`_DAY`/`_CORRECTION`), lembur (`OVERTIME`), perubahan roster (`ROSTER_CHANGE`/`_EDIT`) | ya, mode `PARALLEL`/`SINGLE` (TM-D46: tidak berjenjang) | hanya disebut; mitigasi umum (bagian 4) berlaku sama karena mesinnya satu (`approval/approval.service.ts:decideInTx`) |

Di luar cakupan: gaji/payroll, perubahan skema, perubahan model akses (butuh persetujuan eksplisit pengguna saat implementasi, TM-D47).

## 2. Alur approval saat ini (dari kode)

| Aspek | Perilaku sekarang | Rujukan |
|---|---|---|
| Rantai | Cuti/izin: `TIERED`. Tingkat 1–3 atasan (jumlah dari unit jabatan pengaju, mewarisi induk, bawaan 1) berurutan; HR PT paralel sejak awal. Tingkat tanpa atasan/tanpa akun aktif/sama dengan pengaju dilewati; tanpa tingkat sama sekali = `SINGLE` langkah HR. Rantai di-snapshot saat pengajuan dibuat (TM-D54). | `employee/approval-chain.ts:resolveApprovalChain`, `approval/approval.service.ts:createApprovalRequest`, `assertValidChain` |
| Hak memutus | Atasan di giliran tingkatnya = `regular`; SA dan HR PT pengaju = `override` (wajib alasan, menutup semua tingkat yang menunggu); langkah HR: HR PT = `regular`, SA = `override`. Tidak pernah memutus pengajuan sendiri atau yang diajukan atas namanya. | `approval/approval.policy.ts:stepRight`, `currentTieredLevel`, `isSelfRequest`, `isHrInScope` |
| Satu orang satu langkah | Orang yang sudah memutus satu langkah tidak boleh memutus langkah lain. | `approval/approval.service.ts:decideInTx` (`decidedAnyStep`) |
| Siapa melihat apa | Pengaju, atasan snapshot, approver tingkat mana pun, HR PT, SA. Tak berhak = 404 (tidak membocorkan keberadaan). | `approval/approval.policy.ts:canViewApproval`; `leave/leave.service.ts:listLeaveRequests`, `canSeeRequest`, `chainRequestIds` |
| Inbox | `scope=inbox` = `listActionable` (LEAVE + PERMIT, termasuk yang bisa di-override). Angka antrean `GET /time/queue`. | `approval/approval.service.ts:listActionable`; `attendance/time-notify.service.ts:queueFor` |
| Keputusan | Satu per satu atau massal (maks 200 id, tiap id satu transaksi, gagal satu tidak membatalkan lain). Tolak wajib alasan (Zod); setuju tanpa alasan. Konflik dua keputusan di langkah yang sama ditolak (`updateMany ... decision: PENDING`). | `approval/approval.service.ts:decide`, `decideBulk`; `approval/approval.repository.ts:decideStep`; shared `approvalDecisionBodySchema`, `MAX_BULK_DECISIONS` |
| Nudge ("lonceng") | Pengaju membunyikan lonceng ke approver yang masih menunggu: maks 2 per hari, jarak minimal 60 menit, hanya setelah alasan terisi, dikunci per pengajuan, diaudit `leave.request.nudge`. | `leave/leave-report.service.ts:nudgeLeaveRequest`; shared `LEAVE_NUDGES_PER_DAY`, `LEAVE_NUDGE_GAP_MINUTES`; `leave/leave-notify.service.ts:notifyPendingApprovers` |
| Keputusan otomatis hari ke-7 | Lapor cepat yang belum dilengkapi/diputus pada hari ke-7 sejak dibuat: disetujui otomatis dan dipotong (jenis draf bila aturan dokumennya terpenuhi, selain itu cuti tahunan; sejak TM-D65 praktisnya cuti tahunan, TM-D74). Pengingat ke karyawan/approver di hari ke-5, sekali. Audit `approval.auto_approve`. | `leave/leave-report.service.ts:runQuickReportDaily`, `autoDecideReport`, `autoTypeOf`; `approval/approval.service.ts:autoApproveRequest`; shared `QUICK_REPORT_AUTO_DAYS` |
| Konsekuensi tolak | Lapor cepat ditolak: bawaan potong cuti tahunan, atau "tanpa upah"; diubah penolak <24 jam, HR PT, atau SA (alasan wajib, diaudit `leave.request.consequence`), bukan oleh pemilik, hanya selama periode terbuka. | `leave/leave-report.service.ts:setRejectConsequence`, `consequenceAllowed`; `leave/leave.policy.ts:canSetRejectConsequence` |
| Notifikasi | Lonceng in-app (+ FCM) lewat `notify`, dikirim setelah commit, `dedupeKey` sekali per kejadian, isi tanpa data sensitif; tautan ke rute web. | `leave/leave-notify.service.ts:notifyPeople`, `notifyPendingApprovers`; `approval/approval.service.ts` (`afterCommit`) |
| Audit | Tiap keputusan menulis `approval.decide`/`approval.override` (langkah, tingkat, status, alasan, `requestId`, IP) di transaksi yang sama; keputusan sistem `approval.auto_approve`. | `approval/approval.service.ts:decideInTx` (`writeAudit`) |
| Perubahan atasan | Atasan diganti: langkah atasan yang menunggu dipindah, **hanya untuk mode non-`TIERED`**. Atasan nonaktif: permintaan menunggunya menjadi "tanpa atasan" (HR/SA), juga hanya non-`TIERED`. Pengajuan `TIERED` tetap pada approver snapshot (TM-D54); jalan keluarnya override SA/HR (TM-D60). | `approval/approval.service.ts:reassignPendingManagerSteps`, `releasePendingManagerSteps`; `approval/approval.repository.ts:pendingManagerStep` (`mode: { not: "TIERED" }`) |
| Lampiran | Path dimiliki pemohon (`assertAttachment`); approver melihat lewat signed URL 10 menit yang diterbitkan setiap kali daftar pengajuan dimuat. Foto lokasi (TM-D71): hanya lewat endpoint khusus, tiap panggilan diaudit (`leave.location_photo.view`). | `leave/leave.service.ts:assertAttachment`, `toDtos` (`ATTACHMENT_URL_TTL_SECONDS`); `leave/leave-location.service.ts:viewRequestLocationPhoto`, `viewReportLocationPhoto` |

## 3. Tabel risiko

Skala kemungkinan: R rendah, S sedang, T tinggi (perkiraan, belum diukur). Dampak: sama.

| # | Risiko | Contoh kejadian | Dampak | Kemungkinan | Mitigasi yang SUDAH ada | Celah |
|---|---|---|---|---|---|---|
| 1 | Menyetujui diri sendiri | Atasan/HR/SA mengajukan cuti lalu menyetujuinya; HR menginput atas nama dirinya | T | R | `stepRight` menolak `isSelfRequest` (pemilik dan `submittedByAccountId`), `assertValidChain` menolak pengaju di rantai; HR tak boleh ubah saldo sendiri (`leave.policy.ts:canAdjustBalance`) | Tidak ada celah terlihat di kode; pertahankan lewat test regresi |
| 2 | Kolusi atasan-bawahan / sesama HR | Atasan tingkat 1 dan teman menyetujui cuti fiktif; HR PT menyetujui rekannya | S | S | Dua pasang mata: atasan + HR paralel, orang berbeda per langkah; audit setiap keputusan | Cuti tanpa lampiran bisa lolos bila jenisnya tak wajib dokumen; tidak ada deteksi pola (mis. satu atasan menyetujui 100% tanpa menolak) |
| 3 | Approver cuti/absen, macet | Atasan cuti panjang, lupa, atau resign; pengajuan menunggu selamanya; pengaju hanya bisa membunyikan lonceng 2x/hari | S | T | Lonceng; pengingat hari ke-5; override SA/HR PT; atasan nonaktif → "tanpa atasan" (non-`TIERED`); lapor cepat punya keputusan otomatis hari ke-7 | Pengajuan cuti **biasa** tidak punya batas waktu atau eskalasi otomatis; lonceng hanya ke orang yang sama; tidak ada ringkasan "menunggu >N hari" untuk HR |
| 4 | Rantai basi setelah mutasi / ganti atasan | Karyawan dipindah divisi, atasan lama masih memutus; atasan lama dinonaktifkan | S | T | Snapshot disengaja (TM-D54); override SA/HR (TM-D60); `canViewApproval` tetap memberi akses approver lama | `reassignPendingManagerSteps`/`releasePendingManagerSteps` melewati `TIERED`, jadi atasan lama (yang mungkin sudah tidak berwenang) tetap bisa memutus; atasan nonaktif tertahan sampai override (tanpa penanda di inbox HR) |
| 5 | "Asal setuju" / salah klik | Setuju tanpa membaca; salah pilih setuju vs tolak di layar kecil | S | T | Tolak wajib alasan; keputusan final (409 bila sudah diputus) | Setuju satu klik tanpa ringkasan dampak (saldo, bentrok roster, kru minimum); tidak ada jendela batal singkat setelah keputusan |
| 6 | Setuju massal keliru | 200 pengajuan disetujui sekaligus termasuk yang saldo kurang atau bentrok | T | S | Maks 200 id; tiap id di transaksinya sendiri; hak dicek per id; `TM-D50` memblok saldo kurang di sisi pengajuan; override tanpa alasan gagal per item | Server tidak memeriksa "pantas disetujui massal"; tidak ada konfirmasi ringkasan server-side; tolak massal memakai satu alasan untuk semua; tidak ada ambang jumlah yang memicu konfirmasi ekstra |
| 7 | Delegasi disalahgunakan | Atasan memberi kata sandi/sesi ke staf; atau (nanti) delegasi tanpa batas waktu | T | S | **Belum ada fitur delegasi** (Backlog, rancangan lapor cepat bag. 1); override SA/HR sudah mewajibkan alasan | Saat ini praktik "pinjam akun" tak terdeteksi (tidak ada pencatatan perangkat/lokasi pada keputusan); delegasi resmi belum tersedia sehingga ada dorongan memakai jalan pintas |
| 8 | Sesi HP dicuri / HP dipinjam | HP atasan terbuka, orang lain menyetujui/menolak massal dari tile Approval | T | S | Sesi login biasa; hak tetap dicek API per keputusan; audit memuat IP dan `requestId` | Tidak ada konfirmasi ulang untuk aksi massal atau berisiko; tidak ada pembatasan laju khusus keputusan; audit belum mencatat perangkat |
| 9 | Notifikasi palsu / phishing | Pesan "setujui cepat di tautan ini" yang meniru lonceng | S | R | Notifikasi hanya in-app/FCM dari server, tautan ke rute web internal, isi tanpa data sensitif, tidak ada aksi keputusan langsung dari notifikasi | Jika nanti ada "setuju dari notifikasi" (bagian 5), risiko ini naik: perlu konfirmasi ulang; pengguna belum diberi tahu bahwa HRIS tak pernah meminta kredensial lewat pesan |
| 10 | Akses lampiran & foto lokasi berlebihan (TM-D71) | Approver/HR membuka surat dokter orang yang bukan bawahannya; tautan lampiran dibagikan | T | S | Foto lokasi: endpoint khusus, hak `canViewLeaveLocationPhoto`/`inChainOf`, audit tiap panggilan (id saja), purge ikut retensi selfie; lampiran: bucket private, signed URL berumur 10 menit, daftar hanya untuk yang berhak | **Lampiran tidak diaudit saat dilihat**: URL diterbitkan massal saat daftar dimuat (`toDtos`), bukan saat dibuka; satu URL yang bocor berlaku 10 menit untuk siapa pun; tidak ada penanda "dibuka oleh siapa" |
| 11 | Keputusan otomatis disalahgunakan | Karyawan sengaja tidak melengkapi laporan lalu hari ke-7 disetujui otomatis; atau mengulang tiap bulan | S | S | Kuota laporan bulanan (TM-D40), maks 7 hari/laporan, kuota tetap terhitung walau dibatalkan, otomatis dipotong dari cuti tahunan (TM-D74), pengingat ke approver hari ke-5, audit sistem | Approver yang lupa = pengajuan **setuju** (bawaan "diam = setuju"); tidak ada sinyal ke HR bila satu orang sering mengandalkan jalur ini; tak ada alasan ke approver bahwa itu otomatis di laporan bulanan |
| 12 | Keputusan diubah setelah final | Approver/HR mengubah hasil lewat jalan samping | T | R | Status final tidak bisa diputus ulang (409 `ConflictError`); perubahan hanya lewat konsekuensi tolak (alasan wajib, diaudit, terbatas jendela periode) dan pembatalan pemilik sebelum final | Belum ada prosedur resmi "koreksi keputusan" (batal setuju); `setRejectConsequence` oleh HR/SA tanpa batas waktu selama periode terbuka (sengaja, TM-D62) perlu laporan berkala |
| 13 | Celah audit | Tindakan tak tercatat; log dihapus; alasan override hanya satu kalimat | S | R | Audit di transaksi yang sama (atomik), kolom alasan, `requestId`, IP; log tanpa data sensitif | Tidak ada laporan/ tampilan audit approval untuk HR (hanya baris DB); keputusan dari bulk tidak menandai "massal"; lihat lampiran tidak tercatat (risiko 10) |
| 14 | HR memutus pengajuannya sendiri | HR PT yang juga pengaju | T | R | `isSelfRequest` memblok; pengaju HR diputus HR lain atau SA (`stepRight`, `EMP-D8 P1`) | PT yang hanya punya satu HR: hanya SA yang bisa memutus; belum ada penanda eskalasi otomatis ke SA |
| 15 | Race condition dua approver | Atasan dan HR menyetujui pada milidetik yang sama | S | R | Keputusan per langkah atomik (`decideStep` dengan `decision: PENDING`); keputusan di transaksi | **Dugaan, belum diuji:** `decideInTx` membaca baris tanpa kunci lalu menghitung status akhir dari snapshot bacaan; bila dua langkah berbeda diputus bersamaan, masing-masing melihat langkah lain masih `PENDING` sehingga status induk bisa tetap `PENDING` padahal semua langkah `APPROVED` (handler subjek tak jalan, pengajuan menggantung) |

## 4. Mitigasi usulan (BELUM dikerjakan)

Biaya: K kecil (< 1 hari, tanpa skema), S sedang, B besar. "Skema/akses" = perlu migrasi Prisma atau perubahan model akses (berhenti dan minta persetujuan sebelum dikerjakan).

### 4.1 Pencegahan

| Kode | Mitigasi | Menutup risiko | Biaya | Skema/akses |
|---|---|---|---|---|
| P1 | Kunci baris permintaan (mis. `SELECT ... FOR UPDATE` atau hitung ulang status dari keadaan DB setelah `decideStep`) di `decideInTx`, plus test paralel dua approver | 15 | K | tidak |
| P2 | Rantai `TIERED` ikut dipindah/dilepas bila atasan berubah atau nonaktif (langkah menunggu menjadi "perlu diambil alih", atau dialihkan ke atasan baru dengan jejak audit) | 3, 4 | S | mungkin (kolom penanda), sisanya tidak |
| P3 | Hanya terbitkan signed URL lampiran saat approver membuka detail (endpoint khusus seperti foto lokasi), bukan saat daftar dimuat | 10 | S | tidak (kontrak API baru, kabari tim mobile) |
| P4 | Batas keputusan massal bersyarat di server: hanya pengajuan tanpa bentrok/saldo kurang/kru di bawah minimum; sisanya dikembalikan sebagai "perlu tinjau satu per satu" | 5, 6 | S | tidak |
| P5 | Ringkasan dampak wajib ditampilkan sebelum setuju (saldo sesudah, bentrok roster, kru minimum, riwayat 3 bulan) | 5, 6 | S | tidak |
| P6 | Konfirmasi ulang (kata sandi/PIN/OTP singkat) untuk aksi berisiko: setuju/tolak massal > N, override, ubah konsekuensi tolak | 7, 8, 9 | S | mungkin (jenis faktor) |
| P7 | Batas laju keputusan per akun per menit dan penolakan massal > ambang tanpa konfirmasi | 6, 8 | K | tidak |
| P8 | Batas waktu & delegasi resmi (lihat 5.4) menggantikan pinjam akun | 3, 7 | B | ya (tabel delegasi, grant) |

### 4.2 Deteksi

| Kode | Mitigasi | Menutup risiko | Biaya | Skema/akses |
|---|---|---|---|---|
| D1 | Audit lihat lampiran (id saja, seperti foto lokasi) | 10, 13 | K | tidak |
| D2 | Tandai audit keputusan dengan sumber (`single`/`bulk`/`auto`/`override`) dan jumlah batch | 6, 13 | K | tidak |
| D3 | Laporan berkala untuk HR/SA: persetujuan 100% oleh satu atasan, keputusan <5 detik, banyak otomatis hari ke-7, banyak override | 2, 5, 11 | S | tidak |
| D4 | Peringatan ke HR bila pengajuan menunggu > N hari atau approver nonaktif/cuti | 3, 4 | K | tidak |
| D5 | Catat perangkat/jenis klien pada keputusan (tanpa data sensitif) dan beri tahu pengguna "keputusan dari perangkat baru" | 7, 8 | S | mungkin |
| D6 | Pemberitahuan ke pengaju saat keputusan dibuat oleh override atau otomatis, lengkap dengan siapa dan alasan | 11, 12, 13 | K | tidak |

### 4.3 Pemulihan

| Kode | Mitigasi | Menutup risiko | Biaya | Skema/akses |
|---|---|---|---|---|
| H1 | Jendela batal singkat (mis. 5 menit) setelah setuju/tolak oleh pembuat keputusan yang sama, selama belum ada efek lanjutan (saldo/roster) | 5, 6, 12 | S | ya (status "dibatalkan oleh pemutus", jejak) |
| H2 | Prosedur "koreksi keputusan" resmi oleh HR/SA dengan alasan, mengembalikan saldo dan roster, diaudit (bukan ubah DB manual) | 12, 13 | B | mungkin |
| H3 | Pekerjaan penyapu: temukan pengajuan `PENDING` yang semua langkahnya sudah diputus, selesaikan lewat handler (menutup dampak risiko 15 sebelum P1 terpasang) | 15 | K | tidak |
| H4 | Tombol "laporkan keputusan tak dikenal" untuk karyawan dan pemutus, mengirim ke HR | 7, 8, 9 | K | tidak |
| H5 | Panduan insiden: cabut sesi, tinjau audit 7 hari, batalkan massal lewat H1/H2 | 7, 8 | K | tidak (dokumen) |

## 5. Ide efisiensi yang tetap aman

Prinsip: percepat keputusan yang jelas aman, perlambat (dengan sengaja) yang berisiko. Tidak ada ide di sini yang mengubah siapa berhak memutus.

### 5.1 Setuju massal bersyarat
- Pilih beberapa lalu "Setujui yang memenuhi syarat": server menyaring (tanpa bentrok roster, tanpa saldo kurang, lampiran wajib terpenuhi, bukan kru di bawah minimum). Sisanya tetap di inbox dengan alasannya.
- Layar konfirmasi ringkas ("Anda menyetujui 14 pengajuan, 38 hari, 9 orang; 3 dilewati") sebelum kirim (P4, P5). Tolak massal tetap wajib alasan, ada pilihan alasan cepat (5.6).

### 5.2 Setuju dari notifikasi
- Notifikasi membuka kartu keputusan di aplikasi (bukan tindakan langsung dari notifikasi), lalu konfirmasi ulang PIN/biometrik perangkat bila perangkat belum dipakai >N menit (P6). Satu ketuk dari lonceng ke ringkasan dampak, satu ketuk setuju.
- Tanpa tautan eksternal; HRIS tidak pernah meminta kredensial lewat pesan (mitigasi risiko 9).

### 5.3 Ringkasan harian
- Perluas `runApprovalDigest` (sudah ada, harian) dengan: daftar yang menunggu >N hari, yang bakal disetujui otomatis dalam 48 jam, dan yang aman untuk setuju massal. Tetap tanpa data sensitif.

### 5.4 Delegasi berbatas waktu & diaudit
- Atasan menunjuk satu pengganti untuk rentang tanggal tertentu (maks 30 hari), pengganti harus setingkat atau lebih tinggi dan bukan pengaju. Pemutus tercatat sebagai "atas nama" dengan tanggal berakhir otomatis; audit memuat pemberi dan penerima. Butuh skema/akses baru (P8, TM-D47: wajib yes eksplisit).

### 5.5 Eskalasi SLA otomatis
- Menunggu > N hari kerja: ingatkan approver, lalu tampilkan ke tingkat berikutnya/HR, lalu SA. Eskalasi tidak menyetujui sendiri (berbeda dari keputusan otomatis hari ke-7 yang hanya untuk lapor cepat). Menggantikan kebutuhan "pinjam akun" saat atasan tak ada (risiko 3, 7).

### 5.6 Alasan tolak cepat
- Pilihan alasan baku (mis. "bentrok roster", "saldo tidak cukup", "dokumen belum lengkap", "perlu dijadwal ulang") ditambah teks bebas opsional; `note` tetap wajib di server. Mempercepat tolak massal tanpa melemahkan jejak.

### 5.7 Pratinjau dampak
- Pada kartu keputusan: saldo sesudah disetujui (memakai `annualShortfall`), hari yang terhitung, bentrok roster/tukar shift, jumlah kru yang tersisa, riwayat cuti 3 bulan. Data dibaca lewat `index.ts` modul pemilik (batas modul tetap).

## 6. Calon keputusan terbuka (OD) untuk tugas approval berikutnya

Belum bernomor; nomor `TM-OD?` diberikan saat tugas dimulai. Rekomendasi = usulan penulis, bukan keputusan.

| Calon | Pertanyaan | Pilihan | Rekomendasi |
|---|---|---|---|
| OD-A1 | Perbaikan race condition (risiko 15): kunci baris atau hitung ulang status? | (a) `FOR UPDATE` pada baris permintaan; (b) hitung ulang dari DB setelah update langkah; (c) pekerjaan penyapu saja | (a) + test paralel; (c) sebagai jaring pengaman sementara |
| OD-A2 | Rantai `TIERED` saat atasan berubah/nonaktif (risiko 3, 4): tetap snapshot atau dialihkan? | (a) tetap snapshot (TM-D54) tapi tandai "perlu diambil alih"; (b) alihkan otomatis seperti jalur lama; (c) atasan nonaktif dialihkan, ganti atasan tetap snapshot | (c): atasan nonaktif tidak boleh menahan pengajuan; ganti atasan menjaga jejak pemutus asli |
| OD-A3 | Batas atas setuju massal tanpa konfirmasi tambahan | (a) tetap 200; (b) 20 tanpa konfirmasi, lebih butuh konfirmasi ulang; (c) hanya yang memenuhi syarat dapat dimassalkan | (c) + (b) sebagai jaring kedua |
| OD-A4 | Konfirmasi ulang untuk aksi berisiko | (a) tidak ada; (b) kata sandi akun; (c) PIN perangkat/biometrik HP + kata sandi di web | (b) dulu (tanpa skema), (c) bila tim mobile siap |
| OD-A5 | Akses lampiran | (a) tetap URL saat daftar dimuat; (b) URL hanya saat dibuka + audit | (b) |
| OD-A6 | Delegasi atasan | (a) tidak ada (tetap override HR/SA); (b) delegasi berbatas waktu, bukan pengaju, diaudit | (b), tetapi setelah P1–P5 selesai; akses baru, wajib yes eksplisit pengguna |
| OD-A7 | Eskalasi SLA | (a) hanya notifikasi; (b) notifikasi + tampil ke tingkat berikutnya; (c) setuju otomatis seperti lapor cepat | (b); (c) tidak untuk cuti biasa (diam tidak boleh menjadi setuju) |
| OD-A8 | Nilai N hari menunggu sebelum eskalasi dan nilai jendela batal (H1) | angka diatur SA di pengaturan TM | N = 2 hari kerja, jendela batal 5 menit; bisa diatur SA |
| OD-A9 | Keputusan otomatis hari ke-7 (risiko 11): tetap "diam = setuju"? | (a) tetap; (b) tetap tapi HR diberi daftar sebelum eksekusi; (c) diubah menjadi eskalasi | (b); (c) perlu mengubah TM-D41 (keputusan pemilik produk) |
| OD-A10 | Koreksi keputusan setelah final (H2) | (a) tak diizinkan; (b) HR/SA dengan alasan dan pemulihan saldo; (c) hanya SA | (c) dulu |
| OD-A11 | Laporan deteksi (D3) siapa yang melihat | (a) SA; (b) SA + HR PT lingkupnya | (b), tanpa menampilkan isi alasan pribadi |

## 7. Urutan kerja yang disarankan

Tiap fase kecil, bisa dirilis sendiri, dan diawali readiness check. Fase 3 ke atas menyentuh kontrak API yang dipakai mobile (`/approvals/*`, `/time/queue`, `/leave-requests*` di `APP_OPERATION_IDS`, `apps/api/src/core/openapi.ts`): kabari tim mobile.

| Fase | Isi | Biaya | Skema/akses |
|---|---|---|---|
| 0 | Test karakterisasi: dua approver bersamaan (risiko 15), rantai `TIERED` setelah ganti atasan, bulk dengan campuran valid/tidak valid, lampiran di luar rantai (404) | K | tidak |
| 1 | Perbaikan inti tanpa UI: P1 (race), H3 (penyapu), D1 (audit lampiran), D2 (sumber keputusan di audit), P7 (batas laju) | K–S | tidak |
| 2 | Rantai basi: P2 sesuai OD-A2, D4 (peringatan menunggu lama/approver nonaktif) | S | mungkin |
| 3 | Lampiran aman: P3 (URL saat dibuka), pembaruan kontrak mobile | S | tidak |
| 4 | Efisiensi aman: P4 + P5 + 5.1/5.6/5.7 (setuju massal bersyarat, alasan cepat, pratinjau dampak) | S | tidak |
| 5 | Konfirmasi ulang P6 + 5.2 (setuju dari notifikasi) + D5/D6 | S–B | mungkin |
| 6 | Eskalasi SLA (5.5) dan ringkasan harian (5.3) + laporan deteksi D3 | S | tidak |
| 7 | Delegasi berbatas waktu (5.4/P8) dan koreksi keputusan (H1/H2) | B | ya (butuh persetujuan eksplisit) |

Tiap fase selesai dengan: test 200/400/401/403 untuk endpoint yang disentuh, pembaruan kartu `tm-approval`/`tm-cuti`, `README`/`log.md` fitur, dan `docs/codemap/approval.md` di develop.

## 8. Yang belum diverifikasi

- Risiko 15 (race) dan jumlah klaim "kemungkinan/dampak" adalah penilaian dari kode dan belum diuji (belum ada test paralel).
- Perilaku UI (tombol, dialog, teks) tidak diperiksa di dokumen ini.
- Apakah `reassignPendingManagerSteps` sengaja melewati `TIERED` (TM-D54) sudah tercatat di rancangan lama; dokumen ini hanya menunjuk akibatnya bagi risiko 3–4.
