# Settlement FI: audit alur dan syarat rilis

Baseline SIG Activa: Production PR #70 (`3f22fec0a097d91dded7fe4dfd5b1ad194b3ca8e`). Kandidat ini tidak mengubah cakupan posting atau setelan jadwal.

## Alur yang harus terbukti

1. **SIG Activa → Agent.** Satu job berisi company code, tahun fiskal, periode, dan perangkat. Tidak ada job posting susulan untuk verifikasi FI.
2. **KOC4 → KO8G.** Simpan daftar order KOC4 di PC, hitung manifest yang mengikat daftar dengan cakupan. KO8G memakai daftar yang sama. Satu izin server untuk satu Execute. Kesalahan pembacaan FI tidak boleh menjalankan ulang KO8G.
3. **Hasil KO8G → FI.** Baca kunci dokumen CO untuk order dari *Detail Lists* pada hasil KO8G yang baru selesai, sebelum meninggalkan layar. Gunakan kunci yang benar-benar terkait hasil itu, bukan nomor terbaru, order/bulan, waktu saja, atau data GR. Di KOB1, isi SGG hanya jika dialog Set Controlling Area memang muncul; jika tidak, langsung lanjut. Gunakan Paste from Clipboard. Hanya ambil FI dari popup Accounting Documents yang mengonfirmasi kunci CO tersebut. Satu order dapat memiliki lebih dari satu dokumen FI.
4. **Agent → SIG Activa.** Jika tiap order telah mempunyai status yang terverifikasi, kirim hasil KO8G dan seluruh rincian FI bersama dalam satu laporan. Server memverifikasi perangkat, posting lease, company/periode dan manifest. Aksi read-only `Lengkapi dokumen FI` tidak menerima izin posting dan memperbarui histori job yang sama. Bila FI belum bisa dipastikan, tetap catat hasil posting supaya tidak terjadi pengulangan, dan tandai FI belum terverifikasi.
5. **Histori.** Satu baris ringkas per job. Tautan jumlah order menampilkan satu baris per order, seluruh nomor FI terverifikasi, status *tidak ada FI tertaut* yang eksplisit, atau *belum terverifikasi*. Nomor CO dan Material Ledger tidak disamakan dengan FI. Jangan menampilkan dokumen historis sebagai hasil run baru.

Rujukan SAP ERP EHP8: [Performing Settlement](https://help.sap.com/docs/SAP_ERP/6fe2dad9dab7486fb4469d13552824f2/d19f0253e90e2e6be10000000a44538d.html?locale=en-US). Rujukan mengonfirmasi jalur detail, bukan ID grid atau kolom yang berlaku di instalasi SIG.

## Bukti yang berbeda tingkat

- **SAP aktual, baca saja:** KOB1 dapat membaca tipe FI pada popup. Tiga order yang sama pada satu periode menghasilkan empat pasangan CO/FI; satu order mempunyai dua kandidat. Secara terpisah MB51 memperlihatkan tiga GR untuk satu order, dengan empat dokumen FI; satu GR punya dua FI. Keduanya membuktikan aturan satu-ke-banyak, **bukan** membuktikan sumber CO run KO8G baru.
- **Simulasi:** cakupan positif/negatif dan jalur pengiriman paket final harus diuji dari pembaca, hasil KO8G dan API sampai histori. Fixture sintetis tidak boleh dipasang sebagai pemetaan SAP aktual.
- **Wajib sebelum Production:** dokumentasikan layout SAP aktual untuk layar hasil KO8G dan bukti CO per order dari eksekusi yang sama; cek multi-FI, exception, status tanpa FI, dan pemulihan layar. Pertahankan heartbeat Windows yang terpasang, jangan mengganti paket seluruhnya. Uji hanya memakai lingkungan SAP uji yang benar-benar tersedia atau suatu run yang sah dan memang dibutuhkan; jangan replay posting lama.

## Hasil audit kandidat (tidak dirilis)

- **Desktop Agent:** fixture memverifikasi manifest KOC4, satu Execute, kasus dialog SGG dan tanpa dialog, urutan pengecekan SAP sebelum membuka dokumen, dan pengecualian untuk format yang tidak dikenali. Kandidat mempertahankan pembaruan status Agent selama pemrosesan.
- **SIG Activa:** fixture HTTP dan basis data memverifikasi bahwa paket yang cocok disimpan atomik, permintaan dari perangkat/cakupan yang salah ditolak, dan pemeriksaan FI tidak membuka kembali posting. Tampilan menampung lebih dari satu FI per order.
- **Batas parser awal:** maksimum 500 baris bukti dari layout yang telah direview, satu CO terverifikasi per order dalam mapping awal. Satu CO dapat menautkan beberapa FI. Job yang melampaui bentuk bukti tersebut tetap mencatat hasil posting, tetapi tidak menandai FI lengkap. Batas ini tidak mengubah kapasitas posting KO8G.
- **Gate belum lulus:** belum ada profil layout Detail Lists KO8G yang tervalidasi pada SAP SIG. Tidak ada konfigurasi aktif yang membolehkan kandidat menerbitkan FI hanya dari fixture. Tidak ada posting baru atau perubahan data Production.
