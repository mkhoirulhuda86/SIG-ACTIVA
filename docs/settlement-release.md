# Settlement SAP: rilis bertahap dan operasi

## Alur dan ruang lingkup

Pengguna memilih company, periode, tahun, dan perangkat pada satu panel, lalu memilih **Run Settlement**. Dialog mengonfirmasi posting nyata sebelum SIG Activa membuat job. Agen Windows menjalankan KOC4, menyimpan daftar order dan Excel hanya di PC, lalu menjalankan KO8G. Sebelum Execute, daftar order yang tersimpan di varian dibaca balik tanpa scroll dan dibandingkan secara tepat. Portal hanya menerima ringkasan; file SAP tidak dikirim.

Pilot awal Actual Run hanya mendukung company 2000 dan varian PM SI yang terbukti untuk company tersebut. Jangan mengubah filter company/field lain pada varian yang dipakai bersama. Tambahkan company lain setelah varian masing-masing dan jalur ceknya diverifikasi.

Untuk posting nyata, lease perangkat dan izin posting satu kali diperlukan. Agen menyimpan penanda percobaan sebelum menekan Execute. Koneksi putus atau hasil SAP meragukan tidak boleh memicu retry otomatis. Cocokkan spool/log KO8G dan dokumen FI yang relevan sebelum memutuskan penanganannya. Status KO8G selesai bukan pernyataan bahwa setiap order menghasilkan dokumen posting.

## Kontrol jadwal

Buka Monitoring Accrual → Settlement SAP → Jadwal harian.
- **Simpan jadwal:** atur jam WIB, hari kerja Senin–Jumat, dan pengecualian tanggal libur.
- **Pause jadwal:** hentikan pembuatan/pengambilan job otomatis berikutnya. Job berjalan tidak dicabut atau dibatalkan. Permintaan manual terpisah.
- **Resume jadwal:** jalankan kembali sesuai jadwal; tidak mengulang job lewat hari.
- Transaksi database membuat maksimal satu intent per hari WIB. Cadangan posting per company/periode/hari juga dicegah agar tidak ganda.
- Agen berjalan pada sesi Windows interaktif. Jika SAP perlu login, job tidak diklaim dan tray dapat menampilkan notifikasi. Jika PC mati, intent tetap dapat dibuat oleh scheduler database.

## Langkah rilis

1. Terapkan migrasi additive terkontrol dan uji pada staging. Tidak ada cron dalam migrasi.
2. Build preview. Verifikasi UI, status tidak aktif, validasi request, Pause, lease, dan izin posting sekali.
3. Publikasikan release ke production tanpa menyalakan Actual Run atau jadwal. Verifikasi Monitoring Accrual/HPP tetap normal.
4. Pasangkan dan siapkan agen Windows khusus: config berisi allowActualRun, Python dan profil SAP, serta skrip KOC4 yang hash-nya diverifikasi; token tetap DPAPI. Jangan pasang pekerjaan parallel yang menggunakan SAP session yang sama.
5. Uji satu company/periode nyata yang ditentukan. Aktifkan hanya cakupan company tersebut dan uji manual dari popup, cek ringkasan dan bukti SAP. Aktifkan jadwal setelah uji lulus dan jam/hari disetujui.
6. Gunakan satu Cron Supabase yang menjalankan fungsi settlement_enqueue_daily pada interval lima menit. Job itu hanya membuat intent; agen mengambilnya setelah flag dispatch aktif dan jadwal tidak Pause. Jangan mendaftarkannya sebelum tahap manual lulus.
7. Jika ada insiden: Pause jadwal, hentikan pengiriman baru atau nonaktifkan flag Actual Run, pertahankan bukti lokal, periksa status SAP sebelum pemulihan. Jangan menghapus baris antrean atau mereset status tidak pasti untuk memaksa retry.

## Pengaman konfigurasi

SETTLEMENT_SCHEDULE_UI_ENABLED menampilkan panel yang tidak memposting. SETTLEMENT_ACTUAL_ENABLED selalu opt-in dan hanya berlaku di Production dengan database Production yang tepat. SETTLEMENT_ACTUAL_DEVICE_ID dan SETTLEMENT_ACTUAL_COMPANIES mengikat perangkat dan company yang ditentukan. SETTLEMENT_SCHEDULE_DISPATCH_ENABLED memerlukan Actual Run dan cron yang telah disiapkan; awalnya jangan diisi 1. Token/password tidak boleh masuk Git.

### Gate dispatch untuk pilot company 2000

Flag dispatch hanya aktif ketika `SETTLEMENT_SCHEDULE_DISPATCH_ENABLED=1` persis, sesudah filter Production, database, perangkat utama, dan company 2000 lulus. Biarkan flag kosong dan kontrol jadwal tetap Pause saat rilis kode awal. Perangkat tambahan hanya boleh menerima job manual; tidak mengambil jadwal. Tidak ada perubahan SQL atau backfill dalam patch ini.

Sebelum aktivasi: verifikasi bukti KO8G/FI untuk pilot manual, eksekutor dan jam yang disetujui. Lalu verifikasi satu job Cron Supabase dan pemulihan dengan Pause. Jangan gunakan data Production untuk pengujian tulis. Bila cron belum dipasang, Resume saja tidak mengirim job.

### Laporan dokumen FI

Riwayat Production Run menampilkan jumlah order dari KOC4, bukan jumlah order yang terbukti menghasilkan posting. Bukti FI opsional berada pada hasil job yang sama; setiap order menyimpan nomor FI (string 10 digit, termasuk nol awal), company code dan tahun fiskal bila terlihat di SAP, serta status verifikasi. Job lama atau order yang belum diperiksa tidak diklaim gagal posting. Bukti yang tidak valid tidak mengganti status penyelesaian KO8G.

Lokasi laporan: **Antrean & histori job → Catatan → Lihat laporan**. Dialog menampilkan nomor order dan dokumen FI untuk job tersebut. Job lama tanpa rincian menampilkan keterangan bahwa dokumen belum tersedia.

Jika masih ada hasil FI belum terverifikasi, agen yang sama mengambil pekerjaan baca FI susulan saat tidak ada Actual Run untuk diklaim. Maksimal tiga percobaan, dengan jeda minimal sepuluh menit dan batas umur job 48 jam. Bukti lama yang sudah terverifikasi tidak ditimpa. Permintaan susulan hanya memakai manifest asli dan izin laporan FI, bukan izin posting; tidak menjalankan KOC4 atau KO8G lagi. Jika kunci CO dari eksekusi awal tidak tersedia pada PC, agen tidak menebak dari riwayat KOB1.

Desktop Agent menggunakan daftar order dari KOC4 untuk satu tarikan KOB1 (Paste from Clipboard), lalu menyaring transaksi settlement KOAO. Nomor CO dari KOB1 bukan FI. Cocokkan dokumen unik lewat Previous settlements dan Accounting documents dengan company, tahun, periode, serta dokumen CO dari hasil KOB1. Hanya simpan nomor yang SAP identifikasi sebagai dokumen FI; gunakan status CO saja hanya jika SAP mengonfirmasi daftar dokumen tertaut tanpa FI. Kegagalan baca bukan alasan menjalankan ulang KO8G. Jangan unggah laporan SAP mentah atau mengubah jadwal untuk menguji fitur ini.

Jika daftar Accounting Documents langsung menampilkan FI yang benar-benar tertaut, tidak perlu membuka FB03 per baris. Riwayat menandai sumber daftar tersebut; metadata header FI yang tidak terlihat tidak disimpulkan dari order atau job.

Simpan hasil final KO8G sebelum pembacaan FI. Bila agen mempunyai bukti yang mengikat dokumen ke eksekusi tersebut, agen meminta tanda terima laporan FI pada konfirmasi selesai. Tanda terima hanya berlaku satu kali, selama 10 menit, untuk perangkat, job, dan manifest yang sama. Pelaporan FI menambahkan data pada hasil job yang sudah selesai; kegagalan baca atau kirim tidak mengubah status KO8G ataupun membuka kembali izin posting. Penambahan ini tidak memerlukan migrasi.

**Batas validasi kandidat:** adapter meneruskan daftar asli KOC4 ke laporan FI job yang sama. Jalur pembacaan Accounting Documents terhubung tetapi hanya boleh dibuka bila sumber bukti SAP memberikan kunci CO per order dari eksekusi tersebut. Bukti Basic List yang tersimpan belum memuat kunci itu; adapter saat ini mencatat status belum terverifikasi dan tidak membuka KOB1 untuk menebak dokumen. Jangan menyatakan uji run baru lulus tanpa bukti dari eksekusi yang sama. Cocok order dan periode saja tidak cukup; order yang sama dapat memiliki dokumen dari run sebelumnya.

### Histori FI: verifikasi manual
- Nilai jumlah order di Catatan membuka tabel yang sama tanpa menambah baris histori. Tampilan tetap memakai pola tabel padat dan detail sesuai UI/UX Pro Max 4/3/7 serta palet SIG.
- `Lengkapi dokumen FI` hanya meminta verifikasi pada job selesai, perangkat asli dan manifest tersimpan; tidak memberi izin posting dan tidak membuat job KO8G baru. Batas waktu 48 jam dan maksimum tiga percobaan otomatis tetap berlaku.
- Setelah agen mengirim manifest yang cocok, order tanpa FI ditampilkan sebagai belum terverifikasi. Histori lama yang tidak menyimpan daftar order tidak diperkirakan dari jumlahnya. Dokumen FI hanya dicatat apabila ada bukti hubungan dengan eksekusi yang sama.

### Kandidat laporan akhir dalam satu pengiriman
Kandidat membawa hasil KO8G serta semua FI terverifikasi ke `complete` yang sama. Server memvalidasi daftar order terhadap manifest posting yang tersimpan dan menulis hasil beserta FI secara atomik. Jika verifikasi gagal, status posting tetap tercatat, tanpa posting ulang. Kandidat menangkap Detail Lists dari layar hasil KO8G secara read-only; bentuk detail ECC dan tautan FI dari run aktual belum tervalidasi. Jangan mengaktifkan jalur ini secara produksi hingga ada bukti SAP aktual.

The candidate is based on the #70 Settlement/FI runtime. A Windows rollout must
retain the already-installed production RUNNING/READY heartbeat blocks; do not
replace the installed worker wholesale. The optional local adapter config
`captureKo8gDetail: true` is diagnostic only and is disabled by default. Enable
only for one approved qualifying KO8G run with `captureKo8gDetailJobId` set to
that exact job UUID; reset the flag immediately afterward. If the captured
view opens a modal, the worker deliberately does not dismiss it; an operator
may need to return SAP to Easy Access before another automation. The same-run Basic List fingerprint,
job and manifest are checked before navigating. Capture is isolated/bounded to
12 seconds and persists original posting status first. Any output is private on
the PC and must be inspected before implementing a typed SAP provenance
producer. No captured field is accepted as verified FI by this candidate.

The exact CO producer ships with **no SAP mapping**. A reviewed local
`ko8gReviewedDetail` envelope must supply a canonical SHA-256-pinned mapping of
the same-run KO8G Detail Lists view: transaction, program, dynpro number, window,
exact title, unique grid path, technical sender-order column and authoritative
CO document column, with their exact displayed titles. Review must establish
that the map is the current run's sender-to-CO-doc relationship, not a generic
document/key, receiver row, accounting document number, or list of historical
postings. Do not supply a mapping until a real approved capture shows that
relationship. A valid layout may return a uniquely typed subset, leaving other
orders pending; repeated senders or shared CO keys are rejected entirely until
a real layout establishes rules for those cardinalities. The typed KOB1 popup
preserves multiple FI documents for one CO. An unknown populated popup document
type is not evidence that no FI exists. Never use timestamps alone or silently
replay settlement to fill an incomplete FI report. Synthetic fixtures are not
SAP layout evidence.
