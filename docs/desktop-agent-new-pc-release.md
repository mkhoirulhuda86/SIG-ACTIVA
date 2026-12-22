# Installer Windows SIG Activa (PC baru)

> Sumber installer, **bukan paket produksi**. ZIP harus dirakit, ditandatangani,
> dan diverifikasi oleh penerbit SIG Activa menggunakan input yang disetujui.
> Fixture CI tidak berisi runtime asli dan tidak boleh didistribusikan.

## Pengguna (setelah rilis paket resmi)

1. Ekstrak ZIP lengkap dari penerbit SIG Activa. Klik dua kali
   `Install-SIG-Activa.bat`. Tidak perlu clone GitHub.
2. Installer memverifikasi tanda tangan/hash dan hanya memasang ke profil Windows
   saat ini. Tidak memasang sebagai service, tidak mengubah Execution Policy, dan
   tidak menimpa agent yang sudah ada. Windows x64 dan SAP GUI/Scripting dan akses jaringan
   harus sudah diizinkan oleh TI.
3. Jendela konfigurasi meminta nama koneksi, SID, client dan user SAP bila
   belum terisi. Password SAP tidak dikemas atau diminta oleh installer.
4. Admin mendaftarkan PC dari **Perangkat & Pairing** di SIG Activa. Tempel
   token PC baru sekali. Token disimpan via DPAPI, dan seed OTA diverifikasi
   dengan kunci publisher yang sama. Kunci bukti OTA unik dibuat di PC baru
   (non-exportable). Tidak menyalin identitas, token, credential, config pribadi
   atau status PC lain.
5. Shortcut Desktop membuka panel. Windows Startup menjalankan agent terverifikasi
   saat login (tidak menjalankan updater permanen). Tidak ada pekerjaan SAP
   yang diciptakan oleh installer; setelah pairing, antrean tetap mengikuti
   otorisasi SIG Activa dan kesiapan SAP. Update berikutnya dari Activa menunggu
   antrean kosong tanpa memerlukan inspeksi layar SAP.

## Publisher

- Siapkan checkout bersih dari **main** yang telah ditinjau, serta daftar SHA-256
  aset yang disetujui. Jangan menyalin keseluruhan instalasi Windows, hasil
  penarikan, rincian business input, token, kunci privat, atau profil pengguna.
- Asset yang tidak berasal dari repo: extractor HPP berikut dependency-nya,
  engine TB portabel dan wrapper 2000/7000, runtime/template TB2000, Python +
  pywin32, Node dan (jika dipaketkan) PowerShell portabel. Tinjau redistribusi
  runtime dan lisensi. Data DMO yang disetujui tetap terpisah; TB tidak boleh
  dianggap siap sampai konfigurasi lokal dan data yang sah tersedia.
- Seed OTA harus sama versi/sequence dan sama source managed-file dengan ZIP
  OTA yang disetujui. Installer memverifikasi tanda tangan seed, digest dan
  lima file runner terhadap commit; arsip luar tidak berisi private key.
  Installer permanen mempunyai otorisasi seed awal terpisah, ditandatangani
  dan hanya berlaku untuk tuple baseline yang tepat. Pairing memilih seed lengkap
  terbaru yang valid jika tersedia; bila tidak ada, gunakan baseline permanen.
  Update normal tetap menolak paket kedaluwarsa.
- `deployment-defaults.json` memiliki hanya data konfigurasi umum yang ditinjau.
  Path portable memakai marker `${AGENT_ROOT}\`. Config TB lokal harus
  sesuai environment yang ditandatangani; digest config dibentuk setelah path
  lokal dikembangkan. Marker `DERIVE_FROM_SIGNED_LOCAL_CONFIGURATION` dipakai
  hanya untuk digest config TB, bukan untuk mengganti pin engine.
- Gunakan key CNG publisher yang sudah diotorisasi. Buat file output
  baru (tanpa overwrite). Contoh:

```powershell
python scripts/desktop-agent/assemble-windows-installer.py --repo <checkout> --commit <exact-main-sha> --approved-root <assets> --lock <lock.json> --defaults <defaults.json> --installer-source <checkout>/scripts/desktop-agent/installer --cng-key-name <publisher-key> --channel production --origin https://sigactiva.vercel.app --version <version> --sequence <sequence> --bootstrap-pwsh-zip <official-PowerShell-7.7.1-win-x64.zip> --permanent --bootstrap-registration <new-registration.json> --out <build-directory> --archive <Downloads>/SIG-Activa-Desktop-Agent-Windows.zip
```

## Acceptance wajib sebelum release

- CI Windows: source main, signed seed dan outer fixture, verify-only melalui
  Windows PowerShell bootstrap, tampering ditolak, aset hilang ditolak.
- Uji paket **asli** dengan signed seed yang terdaftar: validasi file pada
  clean Windows account/VM yang berizin, pairing baru dan heartbeat versi,
  login Windows berikutnya, update sukses dan rollback tidak merusak engine lain.
  Pengujian tidak membuat job SAP atau melakukan posting. Jangan menganggap
  fixture sebagai clean production install.
- Verifikasi loop OTA dan delta runtime hashes pada PC baru dan PC yang
  terpasang sebelumnya. Updater versi saat ini masih membatasi cakupan file dan
  baseline hash; jangan menghilangkan validasi agar lolos.
- Updater yang terpasang tidak diganti oleh installer pada PC existing.
  Installer ini hanya untuk PC baru. Jalur release, proof dan kredensial harus
  tetap setara dengan production.
