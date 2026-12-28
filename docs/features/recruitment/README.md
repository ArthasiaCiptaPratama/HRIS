# Rekrutmen (Talent Acquisition)

> **Kode prefix:** `REC` · **Fase:** usulan setelah Rilis 1 (lihat REC-D5) · **PIC:** Oatse · **Branch:** `HRIS/Oatse/Linux-Windows` (develop) · **Saklar `FEATURES`:** `recruitment` (usulan)
> **Status:** Rencana **disetujui pengguna** 2026-11-24 11:07 WIB (docs `217c359`); **direvisi 2026-12-15** dengan alur FPTK → persetujuan → … → Offering Letter → PKWT/SPPD/IM (REC-D17–D27, [design §15–§18](design.md#15-fptk-permintaan-tenaga-kerja-rec-d17d19)). Fondasi R0 ada di branch lokal `HRIS/Oatse/rekrutmen-r0` (249e1df7, belum di-push); dampak revisi ke branch itu: [design §18](design.md#18-dampak-ke-branch-rekrutmen-r0). Di develop belum ada kode.

Modul baru `recruitment`: lowongan → kandidat → alur tahap modular (maju/mundur) → form kandidat yang bisa dikustom
(tautan tanpa login) → wawancara dengan tautan Meet otomatis → diterima → diserahkan ke Penerimaan (D-045).
Permintaan pengguna 2026-11-24 10:22 WIB (lewat supervisor-79; teks lengkap di `.handoff/2026-11-24-1022-supervisor-ke-HRIS-recruitment-plan.md`).

Dokumen fitur ini: **README** (status, checklist, keputusan) · [design.md](design.md) · [research.md](research.md) · [log.md](log.md). Induk: [PROGRESS](../../PROGRESS.md).

## Checklist

Legenda: `[ ]` belum · `[~]` sedang · `[x]` selesai · `[-]` dibatalkan/ditunda. Langkah baru: sub-item `(tambahan YYYY-MM-DD) alasan`.

- [x] **Rencana** (2026-11-24)
  - [x] Muat konteks: PLAN §1–4/§7, CODEMAP, pola modul api (employee/approval/notification), nav web, Penerimaan (D-045)
  - [x] Riset web 9 topik + verifikasi versi/lisensi pustaka di registry npm → [research.md](research.md)
  - [x] Rancangan: istilah, alur, mesin status, form builder, portal, wawancara, akses, model data, API, folder, fase → [design.md](design.md)
  - [x] Grill batch 1 (Q1–Q5) dijawab pengguna → REC-D1–D5
  - [x] Grill batch 2 (Q6–Q10): Q6/Q7/Q10 = a → REC-D7–D9; Q8 → REC-OD2/OD3 tetap terbuka; Q9 → analisis di batch 3 (REC-OD5)
  - [x] Grill batch 3 (Q9 ulang, Q11–Q14) → REC-D10–D14
  - [x] Docs rencana di develop `217c359` (CI 45323244640 ✔); rencana implementasi R0–R5 disetujui pengguna 2026-11-24 11:07 WIB ("Rencana disetujui")
- [~] **Revisi rencana FPTK** (tambahan 2026-12-15) masukan pengguna lewat papan tulis + teks (handoff `.handoff/2026-12-15-1402-supervisor-ke-HRIS-rekrutmen-fptk-revisi-plan.md`)
  - [x] Bandingkan masukan dengan REC-D1–D16; grill Q15–Q24 dijawab pengguna (KUTIPAN 14:21 WIB) → REC-D17–D26
  - [x] design §15–§18 (FPTK, SLA, Offering Letter, dokumen pasca-OL, dampak ke branch r0); fase direvisi (§13)
  - [x] Grill lanjutan (KUTIPAN 14:27 WIB): FPTK ditolak gugur, Operation = Pak Dhanit, FPTK tanpa batas waktu, "15/12" contoh tanggal → REC-D27
  - [ ] Sisa terbuka (isian data, tidak menghambat desain): REC-OD9, OD11, OD12, OD14
  - [ ] Data contoh PKWT/SPPD/IM dari pengguna (REC-OD11) → simpulan template (data mentah tidak di-commit)
- [ ] **R0 Fondasi**: skema `recruitment` + migrasi, lowongan, kandidat (manual/CV/URL), grup nav "Rekrutmen" + saklar, policy + matriks akses, audit
  - [~] (tambahan 2026-12-15) Kode R0 poin 1–5 ada di branch lokal `HRIS/Oatse/rekrutmen-r0` (249e1df7, belum di-push, belum di-rebase ke develop). Penyesuaian akibat revisi FPTK: [design §18](design.md#18-dampak-ke-branch-rekrutmen-r0)
  - [ ] Menunggu Paket 1 EMP-D8 + rilis staging (REC-D15). Rencana rinci R0 (disetujui supervisor atas nama pengguna 2026-11-24, bersyarat REC-D15; disimpan untuk nanti):
    1. Skema `recruitment.prisma` + migrasi `recruitment_foundation`: `job_openings`, `candidates`, `applications` (kandidat × lowongan unik; `current_stage_id` nullable sampai R1), `candidate_files`
    2. Zod bersama `packages/shared/src/recruitment/` (`enums`, `inputs`)
    3. `recruitment.policy.ts` murni, test dulu: SA semua; HR_ADMIN PT yang ditugaskan; HR_PERSONNEL/MANAGER/EMP ditolak (pewawancara di R3, grant `recruitment.sensitive` di R2)
    4. API `openings`/`candidates`/`applications` (routes → service → repository) + `recruitment.contract.ts` + `index.ts` + `app.ts`; CV ke bucket private `recruitment-files` (≤ 10 MB, PDF/DOCX, cek `getObjectInfo`; magic bytes di R2); URL LinkedIn hanya tautan (REC-D7); audit `recruitment.<entity>.<action>` + log terstruktur
    5. Test integration sukses/400/401/403/404/409 + matriks SA, HR_ADMIN PT sendiri/lain, HR_PERSONNEL, MANAGER, EMP (`--maxWorkers=4`)
    6. Web: grup nav "Rekrutmen" (Lowongan, Kandidat), daftar/form/tutup lowongan, detail lowongan + tabel kandidat, daftar/detail kandidat + dialog tambah; `FEATURES.recruitment` true di develop, false di rilis; screenshot nav & layar baru ke supervisor/pengguna sebelum commit
    7. Verifikasi penuh + docs (README/log, `codemap/recruitment.md`, CODEMAP, `codemap/database.md`, erd, PROGRESS, RELEASE)
    - Syarat supervisor: (a) `FEATURES` hanya menyembunyikan web; migrasi + API tetap ikut → catat di RELEASE.md bahwa commit R0 tidak boleh ikut ke rilis sampai ada keputusan (PROMPT.md:189: skema/API tidak bisa disembunyikan saklar); (b) Codex: poin 1–3 + kontrak sendiri, 4–5 Codex `sol-high` (akses) dengan verifikasi ulang `cw` + review, 6 Codex `sol-medium`; (c) screenshot sebelum commit
- [ ] **R0b FPTK + persetujuan** (tambahan 2026-12-15, REC-D17–D19): form FPTK, rantai Pemohon → N+1 mengetahui → HRD verifikasi → Pak Marco (HO) / Operation (Site), peran penyetuju per PT, lowongan dibuat dari FPTK yang disetujui
- [ ] **R1 Alur**: template alur + blok tahap, salin ke lowongan, papan kanban, maju/lompat/mundur + riwayat, tolak/mundur/buka lagi
  - [ ] (tambahan 2026-12-15) SLA per tahap 7 hari kalender + pengingat + tanda "Terlambat" (REC-D20)
- [ ] **R2 Form + portal**: definisi form berversi, builder, renderer, tautan bertoken, unggah file, minta data tambahan, persetujuan PDP
  - [ ] (tambahan 2026-12-15) Tes DISC manual: unduh dokumen form → isi → unggah lewat tautan (REC-D23)
- [ ] **R3 Wawancara**: jadwal, provider manual → Google Meet, undangan & pengingat, penilaian, tampilan pewawancara
  - [ ] (tambahan 2026-12-15) Kalender otomatis + cek bentrok jadwal pewawancara & HR + "geser jadwal" (REC-D25; butuh REC-OD2)
- [ ] **R4 Penawaran (Offering Letter) → Diterima → Penerimaan** (D-045)
  - [ ] (tambahan 2026-12-15) OL dengan nominal gaji, persetujuan Pak Marco → Pak Dhanit, batas jawab 7 hari, otomatis terminated + lamaran ditutup (REC-D21, REC-D22)
- [ ] **R5 PDP & talent pool**: retensi + anonimisasi otomatis, hapus atas permintaan
- [ ] **R6 Dokumen pasca-OL** (tambahan 2026-12-15, REC-D24): PKWT/PKWTT (persetujuan Pak Seifal, mengisi modul Kontrak), SPPD/Surat tugas, Internal Memo level ≥ 2; template disusun dari data contoh (REC-OD11)
- [ ] R7 lanjut (opsional, per keputusan): laporan funnel/historis (REC-OD14), impor CSV kandidat, lowongan publik + CAPTCHA, isi otomatis CV (AI), Zoom. MPP pindah ke R0b sebagai FPTK.

## Keputusan

| Kode | Keputusan | Dasar |
|---|---|---|
| <a id="rec-d1"></a>REC-D1 | **Tautan rapat:** Google Meet otomatis lewat satu akun/kalender khusus rekrutmen (service account + domain-wide delegation), dengan abstraksi `MeetingProvider` (Meet · Zoom nanti · manual). Tempel tautan manual selalu tersedia sebagai cadangan. Meet aktif setelah REC-OD2 terjawab. | Pengguna Q1 = a (2026-11-24 10:31 WIB) |
| <a id="rec-d2"></a>REC-D2 | **Aktor:** HR_ADMIN (PT yang ditugaskan) + SA mengelola semuanya; pewawancara = akun tertaut karyawan, hanya lamaran yang ia wawancarai + penilaian miliknya. Tanpa role baru. MPP oleh MANAGER = fase lanjut *(direvisi 2026-12-15: permintaan tenaga kerja kini FPTK di R0b, [REC-D17](#rec-d17))*. Pewawancara eksternal dianggap tidak ada; bila ada cukup jadi tamu undangan kalender. | Pengguna Q2 = a; Q8(iv) |
| <a id="rec-d3"></a>REC-D3 | **Data kandidat:** HR membuat kandidat, lalu mengirim tautan form bertoken (tanpa login, kedaluwarsa, sekali kirim) per tahap / untuk data tambahan. Halaman lowongan publik terbuka = fase lanjut. | Pengguna Q3 = b |
| <a id="rec-d4"></a>REC-D4 | **Menu:** grup headbar **"Rekrutmen"** di antara Waktu dan Administrasi; sub-menu Talent Acquisition (Lowongan, Kandidat, Jadwal Wawancara, Template). Di balik `FEATURES.recruitment` (mati di staging/produksi sampai dirilis). | Pengguna Q4 = a |
| <a id="rec-d5"></a>REC-D5 | **Prioritas:** rencana diselesaikan sekarang (dokumen saja); implementasi R0+ dimulai **setelah Paket 1 EMP-D8 + rilis staging berikutnya**. Membuka cakupan PLAN §1.3 ("Rekrutmen" di backlog v1) atas permintaan pengguna. | Pengguna Q5 = a |
| <a id="rec-d6"></a>REC-D6 | **Teknis (usulan pekerja, bisa ditinjau):** mesin status = aturan transisi di kode + riwayat append-only + konkurensi optimistis (tanpa XState/workflow engine); alur disalin ke lowongan (tanpa versi template alur); form = definisi JSON berversi + zod yang dibangkitkan dan dipakai bersama api/web; builder dibuat sendiri di atas `@dnd-kit` yang sudah terpasang; Meet/Zoom lewat `fetch` + `core/google-auth.ts`. **Tanpa pustaka baru** di R0–R5. | [research.md](research.md) §2, §3, §8 |
| <a id="rec-d7"></a>REC-D7 | **Tanpa scraping LinkedIn.** Template "Sumber kandidat": URL profil LinkedIn sebagai tautan + isi manual, unggah CV, impor CSV/Excel ekspor portal lowongan (R6), atau kandidat mengisi sendiri lewat tautan form. Alasan: User Agreement §8.2, preseden hiQ (2022) & Proxycurl (2025), UU PDP. | Pengguna Q6 = a (10:44 WIB); [research §5](research.md#5-scraping-linkedin) |
| <a id="rec-d8"></a>REC-D8 | **Fase awal tanpa AI** untuk isi otomatis CV: CV disimpan, HR/kandidat mengisi form. AI (ekstraksi lokal `unpdf`/`mammoth` + LLM) = fase lanjut di balik saklar, dengan persetujuan kandidat + perjanjian pemrosesan data vendor (UU PDP Pasal 56). | Pengguna Q7 = a |
| <a id="rec-d9"></a>REC-D9 | **Masa simpan data pelamar:** lamaran ditolak/mundur → data kandidat dianonimkan otomatis **12 bulan setelah lowongan ditutup**, kecuali kandidat setuju masuk Talent Pool (persetujuan terpisah, bisa ditarik). Setiap form kandidat wajib centang persetujuan pemrosesan data (teks + versi disimpan). HR punya tombol "Hapus data kandidat" untuk permintaan hapus (≤ 3×24 jam, UU PDP). Diterima → data pindah ke data karyawan. | Pengguna Q10 = a |
| <a id="rec-d10"></a>REC-D10 | **Rekrutmen → Penerimaan:** tahap Diterima punya dialog "Terima & kirim ke Penerimaan" (data terisi otomatis; HR melengkapi status kepegawaian, tanggal masuk, atasan) yang membuat calon karyawan D-045 + undangan. Kolom Diterima menampilkan status Penerimaan + pintasan "Buka di Penerimaan". **Menu Penerimaan Karyawan Baru pindah ke Personalia › Pengelolaan Karyawan** (alamat `/penerimaan` tetap; tidak bergantung saklar recruitment; screenshot sebelum commit). Alur: [design §3.1](design.md#31-alur-lintas-menu-rekrutmen--personalia--penerimaan-rec-d10). | Pengguna Q9 = C (10:57 WIB) |
| <a id="rec-d11"></a>REC-D11 | **Dua jenis template:** template **alur** (susunan blok tahap, disalin ke lowongan, bisa diubah per lowongan) dan template **form** (isian kandidat/internal, berversi). Bawaan: 3 template alur (Staf kantor, Operator/site massal, Magang) + 6 template form (Lamaran umum, Data lengkap pra-onboarding, Pengumpulan dokumen, Reference check, Penilaian wawancara, Data tambahan cepat). | Pengguna Q11 = a |
| <a id="rec-d12"></a>REC-D12 | **Iterasi mundur dua cara:** (1) "Kembalikan ke tahap…" ke tahap mana pun yang sudah dilewati (wajib alasan; aksi tahap diulang, jawaban lama jadi nilai awal); (2) "Minta data tambahan" tanpa pindah tahap (HR memilih field; kandidat menerima form kecil). | Pengguna Q12 = a |
| <a id="rec-d13"></a>REC-D13 | **Template global** (dipakai semua PT), dikelola SA + HR_ADMIN; template bawaan sistem tidak bisa diubah, hanya disalin. | Pengguna Q13 = a |
| <a id="rec-d14"></a>REC-D14 | *(Bagian penawaran direvisi 2026-12-15 oleh [REC-D21](#rec-d21)/[REC-D22](#rec-d22); aturan penilaian tetap berlaku.)* **Penawaran** hanya status (dikirim/diterima/ditolak kandidat) + lampiran surat bila ada, **tanpa nominal gaji** (nominal gaji hanya SUPER_ADMIN, PLAN §4.1); surat PDF otomatis + approval = fase lanjut. **Penilaian:** pewawancara baru melihat penilaian orang lain setelah mengirim penilaiannya sendiri. | Pengguna Q14 = a (tafsiran supervisor: (i) a dan (ii) a; dikoreksi bila salah) |
| <a id="rec-d15"></a>REC-D15 | **Urutan ditegaskan:** R0 tetap menunggu **Paket 1 EMP-D8 + rilis staging berikutnya** (REC-D5 tidak dilangkahi). Rencana rinci R0 sudah disetujui dan disimpan di checklist. | KUTIPAN PENGGUNA 2026-11-24 11:15 WIB lewat supervisor-3e: "Paket 1 dlu" |
| <a id="rec-d17"></a>REC-D17 | **FPTK = Form Permintaan Tenaga Kerja** untuk posisi baru **atau** pengganti (resign, mutasi, cuti panjang/melahirkan); alasan dipilih di form. Lowongan lahir dari FPTK yang disetujui. Mengganti "MPP + approval, fase lanjut" dan sebagian REC-D2 (atasan sebagai peminta kini fase awal). [design §15](design.md#15-fptk-permintaan-tenaga-kerja-rec-d17d19) | KUTIPAN PENGGUNA 2026-12-15 14:21 WIB: "Q15: a" |
| <a id="rec-d18"></a>REC-D18 | **Rantai persetujuan FPTK berurutan:** Pemohon → N+1 pemohon (mengetahui) → Verifikasi HRD → penyetuju akhir **Pak Marco untuk HO**, **Operation untuk Site** (zona HO/Site, ORG-D5). | KUTIPAN 14:21 WIB: "Q16: b, tapi operation atau Pak Marco. Karena HO berhubungan langsung dengna Pak Marco, sedangkan SITE berhubungan dengan Operation." |
| <a id="rec-d19"></a>REC-D19 | **Peran penyetuju**, bukan nama orang: SA mengatur per PT siapa pemegang tiap peran (Penyetuju akhir FPTK HO, Penyetuju akhir FPTK Site/Operation, Penyetuju OL 1 & 2, Penyetuju PKWT). Orang ganti → cukup ganti isian; riwayat tetap mencatat siapa yang menyetujui. | KUTIPAN 14:21 WIB: "Q17: a" |
| <a id="rec-d20"></a>REC-D20 | **SLA tahap:** 7 hari **kalender** sejak lamaran masuk tahap. Lewat → pengingat ke HR/PIC (H-2 dan hari H), kartu bertanda "Terlambat", masuk laporan; **tidak gugur otomatis**. Batas per tahap bisa diubah di template alur (bawaan 7). | KUTIPAN 14:21 WIB: "Q18: a" |
| <a id="rec-d21"></a>REC-D21 | **Offering Letter:** dibuat HR → disetujui Pak Marco lalu Pak Dhanit (berurutan) → dikirim ke kandidat. Kandidat punya **7 hari kalender sejak OL dikirim**; bila sampai batas itu tidak menjawab atau menolak, OL **otomatis TERMINATED dan lamaran ditutup**. Mengganti bagian "surat + approval = fase lanjut" REC-D14. | KUTIPAN 14:21 WIB: "q19: a, jika setelah kandidat diberi waktu 7 hari dan tidak memberi jawaban atau menolak maka OL akan otomatis terminated dan lamaran ditutup." |
| <a id="rec-d22"></a>REC-D22 | **Nominal gaji di OL disimpan.** Yang boleh melihat & mengelola: Pak Marco, Pak Dhanit (pemegang peran Penyetuju OL), HR yang mengelola lowongan itu, dan SA. **Mengubah REC-D14** (tanpa nominal) dan menjadi pengecualian ketiga aturan "gaji hanya SUPER_ADMIN" (PLAN §4.1, setelah `labor.cost.read` dan `payroll.payslip.manage`). Bentuk akses (usulan): grant baru `recruitment.offer.salary` untuk HR_ADMIN + akses otomatis peran Penyetuju OL; nominal disaring di serializer, diredaksi di audit. | KUTIPAN 14:21 WIB: "q21: ada nominal gaji, yang bisa melihat dan mengelola adalah pak Marco, dhanit, dan HR yang mengelolanya." |
| <a id="rec-d23"></a>REC-D23 | **Tes DISC manual:** HR menyediakan dokumen form DISC (dasaran dari pengguna, REC-OD12); kandidat mengunduh, mengisi, lalu mengunggah hasilnya lewat tautan bertoken. Tanpa kuesioner/penilaian DISC otomatis di sistem. | KUTIPAN 14:21 WIB: "q20: … alurnya manual saja: user download form documentnya, setelah diisi dia diminta untuk upload pengisiannya." |
| <a id="rec-d24"></a>REC-D24 | **Dokumen pasca-OL** (PKWT/PKWTT dengan persetujuan Pak Seifal, SPPD/Surat tugas, Internal Memo untuk level ≥ 2): templatenya disusun dari **minimal 10 pasang data contoh** per jenis yang diberikan pengguna (REC-OD11). Data contoh berisi data pribadi → **tidak di-commit**; yang masuk repo hanya template + simpulan. | KUTIPAN 14:21 WIB: "q22: … pelajari dari data tersebut lalu membuat template … Minimal 10 data pairing dari PKWT, SPPD, dan IM …" |
| <a id="rec-d25"></a>REC-D25 | **Wawancara:** tautan Google Meet + undangan kalender otomatis (REC-D1). Sistem memeriksa **bentrok jadwal** pewawancara dan HR, lalu menawarkan opsi **geser jadwal** ke slot lain. Bergantung REC-OD2 (Workspace + izin admin). | KUTIPAN 14:21 WIB: "q23: Google meet link dan otomatis calender planning. … ada opsi untuk melempar jadwal jika ternyata ada bentrokan jadwal dari satu user interviewer dan HR juga." |
| <a id="rec-d26"></a>REC-D26 | **Cakupan:** PAR (Mutasi, Demosi, Kenaikan gaji), Cuti, dan WLKP = **fitur selanjutnya** (backlog, di luar Rekrutmen). "P.D/P.M" di papan tulis = Pak Dhanit / Pak Marco, bukan fitur. | KUTIPAN 14:21 WIB: "q24: …" |
| <a id="rec-d27"></a>REC-D27 | **FPTK lanjutan:** (i) FPTK yang ditolak di langkah mana pun **gugur** (tidak bisa direvisi); pemohon diberi tahu dan mengajukan FPTK baru bila masih butuh. (ii) **"Operation" = Pak Dhanit** → penyetuju akhir FPTK: HO → Pak Marco, Site → Pak Dhanit (tetap sebagai peran penyetuju, REC-D19). (iii) Persetujuan FPTK **tanpa batas waktu dan tanpa pengingat**. | KUTIPAN PENGGUNA 2026-12-15 14:27 WIB: "FPTK ditolak kembali ke pemohon untuk gugur." · "\"Operation\" = Pak Dhanit" · "Nggak ada" |
| <a id="rec-d16"></a>REC-D16 | **Cakupan kandidat:** kandidat dibuat **di dalam satu lowongan** (sekaligus menjadi lamaran); HR_ADMIN hanya melihat kandidat yang punya lamaran di PT yang ditugaskan; cek email dobel hanya di antara kandidat yang bisa dilihat aktor (data PT lain tidak bocor). Akibat: satu orang bisa tercatat dua kali bila melamar di dua PT; penggabungan oleh SA ditunda. | Persetujuan supervisor-3e atas nama pengguna 2026-11-24 ±11:15 WIB (usulan pekerja hris-11) |

## Keputusan terbuka

| Kode | Pertanyaan | Rekomendasi | Status |
|---|---|---|---|
| <a id="rec-od1"></a>REC-OD1 | "Scraping LinkedIn" (Q6) | – | **terjawab → REC-D7** |
| <a id="rec-od2"></a>REC-OD2 | Google Workspace domain sendiri? Siapa admin Workspace (izin domain-wide delegation satu kali)? | Rancangan jalan dengan tautan manual; Meet dinyalakan setelah terjawab | pengguna 10:41 WIB: "belum tahu" |
| <a id="rec-od3"></a>REC-OD3 | Zoom berbayar? | Zoom = fase lanjut setelah dikonfirmasi (akun gratis: rapat maks 40 menit) | pengguna: "harusnya ada, belum dikonfirmasi" |
| <a id="rec-od4"></a>REC-OD4 | Isi otomatis dari CV dengan AI (Q7) | – | **terjawab → REC-D8** |
| <a id="rec-od5"></a>REC-OD5 | Hubungan dengan Penerimaan & letak menunya (Q9) | – | **terjawab → REC-D10** |
| <a id="rec-od6"></a>REC-OD6 | Masa simpan data pelamar (Q10) | – | **terjawab → REC-D9** |
| <a id="rec-od7"></a>REC-OD7 | Daftar template bawaan (Q11) | – | **terjawab → REC-D11** |
| <a id="rec-od8"></a>REC-OD8 | FPTK ditolak di salah satu langkah: kembali ke pemohon untuk revisi, atau gugur? | – | **terjawab → REC-D27** |
| <a id="rec-od9"></a>REC-OD9 | Jabatan Pak Marco & Pak Seifal; pemegang peran sama untuk semua PT? Penyetuju SPPD/IM? Zona HO/Site FPTK diambil dari unit organisasi posisi yang diminta? ("Operation" = Pak Dhanit sudah terjawab, REC-D27) | Isian data peran penyetuju per PT (REC-D19), bukan desain; zona dari unit organisasi (ORG-D5), HRD bisa mengoreksi saat verifikasi | terbuka sebagian |
| <a id="rec-od10"></a>REC-OD10 | Batas waktu per penyetuju FPTK? | – | **terjawab → REC-D27** (tidak ada); batas penyetuju OL belum ditanya |
| <a id="rec-od11"></a>REC-OD11 | Data contoh PKWT/PKWTT, SPPD, IM (≥ 10 pasang per jenis) + arti "level ≥ 2" (L2 Foreman ke atas, D-050?) | Prasyarat R6; data diserahkan di luar repo | **menunggu data pengguna** |
| <a id="rec-od12"></a>REC-OD12 | Dokumen dasaran form Tes DISC | Diunggah HR sebagai lampiran blok Tes | menunggu dokumen pengguna |
| <a id="rec-od13"></a>REC-OD13 | Tulisan kecil di samping OL pada papan tulis ("15/12 — 14/1"?) | – | **terjawab:** hanya contoh tanggal (hari itu), bukan aturan |
| <a id="rec-od14"></a>REC-OD14 | Laporan funnel/historis ("berapa kandidat diseleksi, lolos per seleksi") di fase mana? | Ringkasan angka per tahap di detail lowongan ikut R1 (datanya dari `application_events`); laporan lintas lowongan R7 | terbuka |

## Kode

Belum ada. Struktur rencana: [design §12](design.md#12-struktur-folder).

## QA

Belum ada.
