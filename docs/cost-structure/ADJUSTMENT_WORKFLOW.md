# Penyesuaian Cost Structure per subgrup

Buka **Cost Structure Bulanan → pilih company dan periode → Penyesuaian**.
Pilih kategori biaya (HPP/ADUM/PASAR, sesuai company) lalu Nature/subgrup aktif
di dalamnya. Isi arah tambah/kurang, nominal Rupiah, alasan dan referensi bukti;
akun GL opsional dan harus ada dalam pemetaan company atau upload aktif.
Form tidak menerima nilai total dan mengunci Company, tahun, dan periode
berdasarkan halaman yang dipilih. Nature formula/residual bukan target input.

Penyesuaian langsung tersimpan dan kalkulasi dijalankan saat sumber periode
sudah lolos validasi. Tidak ada persetujuan reviewer kedua. Jika belum ada
upload, simpan penyesuaian sebagai menunggu sumber, dan ikat ke upload aktif
pada kalkulasi berikutnya. Riwayat versi lama tidak dihapus. Saat kalkulasi
ulang terhalang, tampilkan status yang jelas dan simpan penyesuaian untuk
dicoba kembali. Periode final tetap tidak bisa diedit dan draft legacy
harus diselesaikan sebelum finalisasi.

Engine menghitung total dari dampak Nature. Pada HPP Company 7000, penyesuaian
baru yang berasal dari form ini ikut mengubah basis Total HPP dan subgrup
yang diberi koreksi; residual dihitung kembali agar tidak menghitung pengaruh
itu dua kali. Penyesuaian legacy mempertahankan perilaku sebelumnya. Jangan
memasukkan koreksi November otomatis dari koordinat workbook.

Migrasi wajib dipasang sebelum aplikasi versi ini diaktifkan. Tahap uji ini
hanya memasang skema di Supabase staging; production tidak diubah.
