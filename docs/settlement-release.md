# Settlement SAP: operasi dan rilis

## Alur operasional

Pengguna memilih company code, periode, tahun, dan perangkat, lalu memilih **Run Settlement** dan mengonfirmasi posting SAP. Agen Windows menarik ulang KOC4 untuk setiap job baru, menyimpan order dan hasil SAP di PC, lalu menjalankan KO8G satu kali dengan permit job. Riwayat mencatat sumber Manual/Jadwal dan jumlah **Settlement executed** dari SAP, bukan jumlah kandidat KOC4. Job lama yang tidak memiliki angka terverifikasi tidak ditaksir. Nomor order/FI dan file SAP tidak dilaporkan ke SIG Activa. Riwayat lama tetap dipertahankan.

Run manual baru pada hari yang sama boleh dibuat setelah run sebelumnya selesai. Jangan ulangi job yang masih aktif atau hasil postingnya tidak pasti. Lease, penanda percobaan di PC, dan penguncian lintas job tetap berlaku.

## Company dan jadwal

- Company 2000 dan 7000 dapat dirilis untuk run manual setelah aplikasi dan agen kompatibel; `SETTLEMENT_ACTUAL_COMPANIES` mengatur pilihan manual, `actualCompanies` mengatur izin perangkat, dan `SETTLEMENT_SCHEDULE_COMPANIES` mengatur cakupan jadwal (default 2000). Penambahan company manual tidak memperluas jadwal.
- Desktop Agent memakai varian PM SI yang sudah ada, bukan membuat varian baru. Verifikasi company, order terpilih dan parameter lingkup sebelum Execute. Jangan memulai settlement pada sesi/perangkat yang sedang memproses job lain.
- **Jadwal harian** di menu Settlement SAP: waktu dan hari yang tersimpan tetap; perubahan harus disengaja. Satu intent per hari WIB, terpisah dari permintaan manual. **Pause** menghentikan job otomatis berikutnya tanpa membatalkan posting berjalan; **Resume** tidak menjalankan ulang hari lalu.
- Jadwal harus dibuat oleh satu Supabase Cron yang memanggil `public.settlement_enqueue_daily()` setiap lima menit. Ia membuat intent saja; Desktop Agent memproses melalui antrean yang sama. Aktivasi juga memerlukan `SETTLEMENT_SCHEDULE_DISPATCH_ENABLED=1` di deployment Production dan Resume di panel. Hasilnya masuk Histori job dengan sumber **Jadwal**.

## Gerbang rilis

1. Di staging, verifikasi migrasi, run manual kedua setelah terminal, penolakan run scope sama yang belum pasti, idempotensi scheduler, dan histori sumber Manual/Jadwal. Jangan memakai data Production untuk tes tulis.
2. Jalankan lint, build, dan CI pada branch kandidat; migrasi kompatibel dan rollback disiapkan tanpa menghapus data. Verifikasi Production pada commit yang dirilis sebelum mengubah konfigurasi.
3. Pasang runner terverifikasi saat antrean kosong. Jangan menyalakan company 7000 sebelum versi agen mendukung pergantian company PM SI dan verifikasi cakupan. Jaga token/password dan penanda job di PC; jangan unggah ke repositori.
4. Setelah semua jalur siap, nyalakan konfigurasi Production, pasang/verifikasi tepat satu cron, lalu aktifkan jadwal sesuai aturan yang telah disimpan. Jangan memicu posting uji di Production atau memaksa jadwal berjalan lewat waktu di luar permintaan operator.
5. Saat insiden, gunakan Pause lalu periksa hasil di SAP. Jangan menghapus job, mengosongkan marker, atau mengubah status tidak pasti supaya bisa diulang.
