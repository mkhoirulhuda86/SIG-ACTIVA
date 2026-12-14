# Settlement SAP: rilis bertahap dan operasi

## Alur dan ruang lingkup

SIG Activa mengirim company dan periode. Agen Windows menjalankan KOC4, menyimpan daftar order dan Excel hanya di PC, lalu menjalankan KO8G. Sebelum Execute, daftar order yang tersimpan di varian dibaca balik tanpa scroll dan dibandingkan secara tepat. Portal hanya menerima ringkasan; file SAP tidak dikirim.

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
