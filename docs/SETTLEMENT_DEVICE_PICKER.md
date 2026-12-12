# Perangkat untuk Settlement SAP

Pilih perangkat di **Monitoring Accrual → Settlement → Production Run** sebelum
meninjau dan mengonfirmasi posting. Nama perangkat juga tercantum di antrean.
Agent yang offline bisa dipilih selama pairing masih aktif; job menunggu sampai
perangkat tersebut siap. Tidak ada perpindahan otomatis ke perangkat lain.

- Gunakan pairing Desktop Agent yang sama seperti HPP. Production tetap memakai
  `SETTLEMENT_ACTUAL_DEVICE_ID` sebagai perangkat utama. Jika tidak ada izin
  tambahan, hanya perangkat tersebut yang dapat dipilih. Perangkat utama otomatis terpilih
  jika pairing masih aktif; target yang sudah dipilih tidak dialihkan otomatis.
- `SETTLEMENT_ACTUAL_ADDITIONAL_DEVICE_IDS` opsional, berupa UUID pairing yang
  secara eksplisit diizinkan untuk Settlement, dipisahkan koma. Daftarkan hanya PC
  dengan adaptor Settlement production yang disetujui. Pairing HPP saja bukan
  izin posting; cabutan pairing ditolak oleh server. Jadwal tetap memakai perangkat
  utama; penambahan perangkat tidak mengaktifkan jadwal.
- Beberapa tujuan tidak berarti beberapa posting berjalan serentak. Klaim
  Settlement dikunci lintas perangkat. Status belum terverifikasi menahan klaim
  berikutnya sampai Accounting menyelesaikan verifikasi. Penolakan job duplikat
  untuk company, periode, dan tanggal kerja tetap berlaku.
- Untuk demonstrasi UI non-posting, pada environment **Preview** set
  `NEXT_PUBLIC_SETTLEMENT_DEVICE_PICKER_PREVIEW=1` dan aktifkan menu Settlement
  preview yang sudah ada. Daftar perangkat menggunakan contoh dan tidak membuat
  job; API Actual tetap menolak Preview. Tidak perlu menambah kredensial production.
