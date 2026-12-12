# Login SAP dari Admin dan preferensi Stay Online

Rilis web saja tidak memperbarui Desktop Agent. Pada perangkat yang sudah
terpasang, gabungkan perubahan ke salinan paket Windows saat ini, lalu jalankan
uji tanpa SAP sebelum mengganti instalasi. Jangan menimpa keseluruhan worker,
panel, atau SAP gate di perangkat dengan checkout repositori: instalasi yang
berjalan memiliki tambahan lokal untuk login manual, tray dan SAP gate.

## Login SAP

- Worker yang sama menggunakan mutex yang sama. Tidak ada service atau runner
  baru. Hanya heartbeat `WAITING_LOGIN` dengan perintah untuk perangkat ini yang
  memicu claim. Batal jika sesi sibuk atau agen dijeda; sesi siap tidak menerima
  submit ulang.
- Fitur nonaktif secara bawaan. Di folder instalasi
  `DesktopAgentProduction`, siapkan `sap-login.production.local.json` dengan
  tepat lima properti: `protocol: 1`, `enabled: true`, `origin:
  "https://sigactiva.vercel.app/"`, `helperSha256` dan `profileSha256`.
  Kedua hash adalah SHA-256 lowercase dari helper produksi yang telah direview
  dan profil lokal `sap-profile.production.json`. Jangan gunakan versi preview
  dari helper. Hapus/set `enabled: false` untuk menonaktifkan; worker tidak
  mengambil perintah baru setelah memuat ulang preferensi lokal.
- Password tetap di Windows Credential Manager dengan akun Windows yang sama.
  Server tidak menyimpan/meneruskan password, akun SAP atau argumen program.
  Tidak ada penekanan popup SAP Security. Sesudah hasil login meragukan, worker
  memasang latch lokal. Jangan hapus latch atau kirim ulang sampai pemilik
  perangkat memeriksa akun dan melakukan prosedur rearm helper setempat. Latch
  worker terpisah bernama `remote-sap-login.rearm` di folder status
  `SIGActiva\DesktopAgent`. Minta login baru secara eksplisit setelah rearm,
  bukan retry otomatis.

## Stay Online

- Default ON berarti preferensi diizinkan; hanya berjalan setelah agen aktif,
  pairing berfungsi dan sesi SAP sudah berada di Easy Access. Tidak membuka SAP
  atau login otomatis untuk fungsi ini. Worker memakai stopwatch internal 300
  detik, dan mendahulukan pekerjaan pada antrean. Hanya gate produksi setempat
  yang sudah punya mode `-StayOnline` bisa menjalankan pulsa baca-saja;
  checkout tanpa gate tersebut tidak mengklaim sukses.
- `stay-online.off` adalah pilihan OFF yang tahan restart. `stay-online.flag`
  adalah izin sementara yang dibaca gate lama, dihapus saat sesi tidak siap
  dan worker berhenti; tidak mengubah preferensi. Kegagalan kembali ke Easy
  Access menonaktifkan preferensi sampai pemilik mengaktifkan kembali.
- Saat porting overlay terpasang, pertahankan tombol panel dan tray. Keduanya
  membaca `Test-StayOnlinePreference` dan menulis melalui
  `Set-StayOnlinePreference` (bukan toggle file sementara). Gunakan hanya satu
  blok stopwatch; ganti pengelolaan flag lama dengan `Sync-StayOnlineFlag`.
  Pertahankan `Ensure-SapSession.ps1`/`SapSessionGate.vbs` terpasang dan
  pengecekan `SAP_STAY_OK`, serta seluruh patch lokal HPP/TB/Settlement.
