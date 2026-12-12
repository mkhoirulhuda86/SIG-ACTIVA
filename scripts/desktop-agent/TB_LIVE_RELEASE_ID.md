# Gerbang rilis otomasi Trial Balance

**Status: kandidat integrasi staging. Jangan pasang atau aktifkan pada produksi.**

| Pemeriksaan | Bukti 12 Des 2026 | Keputusan |
| --- | --- | --- |
| Koneksi SAP PC Huda | Desktop Agent produksi melaporkan `READY` | Jangan minta login ulang tanpa status `WAITING_LOGIN` |
| TB 2000, November | Staging `REVIEW`, 184 rincian, Rp118.796.639.641, selisih Rp0 vs referensi | Lulus pengolahan arsip |
| TB 7000, November | Staging `REVIEW`, HPP Rp479.576.249.227 dan revisi tersedia terpisah | Lulus pengolahan arsip untuk contoh November |
| Unduh TB 2000 | Arsip privat dan output PC identik; pembandingan unduhan dari tombol memerlukan persetujuan browser | Belum tutup gerbang unduh |
| Tarik langsung dari job | Keempat tarikan TB 2000 November telah dijalankan dari SAP di PC; workbook segar punya 380 GL6 tanpa selisih terhadap rujukan dan Engine 1 lokal menerima 184 rincian. | Alur satu job SIG Activa belum diuji; jangan rilis |
| Penyesuaian nyata | Simulasi offline memakai arsip kedua company. Penyesuaian ADUM Rp100.000 mengubah subtotal dan total tepat sekali; setelah patch, GHoPO B55 tetap menunjukkan selisih dasar SAP, bukan selisih buatan dari koreksi. | Lulus di salinan lokal; belum lewat formulir dan antrean staging |

Verifikasi kode kandidat dengan basis preview yang memuat revisi native: 438 tes Cost Structure/Fluktuasi dan 8 tes antrean lulus; parser PowerShell dan kontrak dispatcher diuji di Windows dengan data tiruan. Secara khusus, dispatcher menolak periode di luar cakupan, workbook keluaran yang sudah ada, script lokal yang isi filenya berubah, dan konfigurasi live yang belum lengkap.

Hal yang harus diselesaikan pada wrapper:

- **2000 v2.9.1:** `Tb2000-AdibFinal.ps1` mengganti dua konfirmasi dengan jalur ekspor native yang telah diuji. ADUM, PASAR dan DRV memakai List → Save → Local File tanpa macro; TB memakai bulk capture asli. Input diuji per tahun/periode, cost-center group, dan Debit yang mencakup GL sebelum subtotal (baris statistik di bawah subtotal dipertahankan). Normalisasi keluaran hanya mengganti ejaan namespace XML dan memeriksa bahwa isi/struktur tidak berubah. Wrapper ini belum diuji utuh melalui antrean. Script historis menolak Januari; jangan aktifkan sampai rumus pembandingnya terverifikasi.
- **7000 v1.1.10:** `MASTER_TB7000.ps1` meminta mode dan konfirmasi serta memakai folder Downloads sebagai input/publikasi. Jadikan mode modular eksplisit dan pindahkan output ke folder per job. Kedua FBL3N 68140005/68140006 untuk November terlihat di PC dengan kolom Plant, namun nama file saja bukan bukti periode dan cakupan baris. Modul 3 mencari `Harga DMO Batubara Nov 26.xlsx`; sumber November belum ditemukan di lokasi paket dan folder yang diperiksa. Referensi September tidak boleh menggantikannya. Tahun/period sumber batubara harus diperiksa sebelum proses berjalan.

## Pasang kandidat pada staging

1. Siapkan dua wrapper PowerShell dari skrip Adib final, masing-masing menerima `-RequestPath`, `-WorkbookPath`, `-SapProfilePath`. Baca company/tahun/periode dari request; tulis workbook baru ke lokasi yang diminta. Validasi apa saja yang wajib (termasuk sumber batubara/DMO bila relevan), jangan mengganti masukan yang hilang dengan nol dan jangan jatuh balik ke file arsip. Wrapper harus mengembalikan SAP ke Easy Access dan melepas sesi, juga ketika gagal. Jangan menutup sesi SAP atau mengubah HPP/Settlement.
2. Salin manifest contoh ke konfigurasi privat di PC bersama dua wrapper. Isi SHA-256 asli dari versi wrapper yang diuji. Jangan simpan data mentah SAP, workbook, token, atau manifest operasional di GitHub.
3. Set `SIG_ACTIVA_TB_SAP_LIVE_MANIFEST` pada proses runner staging. Untuk uji 2000 sendiri, gunakan `pilotCompanyCode: "2000"` di handler dan `Run-TbSapLiveAdapter.ps1 -CheckConfiguration -PilotCompanyCode 2000`; server preview yang sesuai harus mengonfirmasi company tersebut pada heartbeat. Atur handler staging merujuk persis ke `Run-TbSapLiveAdapter.ps1` paket ini; mode `SAP_LIVE`. Jangan copot guard origin preview, token staging, dan penyimpanan privat.
4. Untuk masing-masing company, buat satu job staging berturut-turut, bukan paralel. Cocokkan company/period yang dipilih, baris dan nilai per GL/kelompok dengan referensi, status `REVIEW`, workbook asli yang dapat diunduh, serta jejak sumber untuk drill-down. Pastikan `sourceMode` tercatat `SAP_LIVE` dan bukan fixture. HPP/Settlement harus tetap bergantian di satu pelaksana.
5. Pada staging, masukkan satu koreksi terukur lewat kategori dan subgroup. Pastikan rincian, subtotal, total dashboard dan formula workbook berubah sekali, tanpa reviewer kedua. File asli tetap tersedia; file revisi harus mengandung perubahan. Batalkan koreksi uji dan bandingkan kembali ke posisi semula.

## Aktivasi dan pemulihan

Pengaturan produksi harus terpisah dari preview: feature flag mati sampai lulus, bucket privat produksi (jangan gunakan penyimpanan preview), pairing produksi tetap milik perangkat, akses per company, dan pemetaan periode dipastikan sebelum dijadwalkan. Uji satu company/periode dalam mode Review terlebih dahulu. Jangan menimpa periode aktif secara otomatis. Siapkan installer/update Desktop Agent yang menjaga HPP dan Settlement.

Jika hasil tidak cocok, jeda job TB baru, matikan hanya fitur TB, dan kembalikan versi runner stabil tanpa menghentikan HPP/Settlement. Jangan hapus data lama, file asli, atau histori job. Kumpulkan perubahan dalam satu batch dan jangan push ke main.
