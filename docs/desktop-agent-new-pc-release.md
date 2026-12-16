# Installer PC baru: satu BAT

Build offline `python scripts/desktop-agent/assemble-windows-installer.py --repo <checkout> --commit <40hex PR83-or-reviewed-successor> --approved-root <pinned asset directory> --lock <JSON array of {path,sha256}> --defaults <reviewed deployment-defaults.json> --key <offline private key> --installer-source <reviewed bootstrap files with matching PEM pin> --channel production --sequence <n> --version <x.y.z> --out <new distribution directory>`. Exact signed package + installer files are distributed together; do not expose private key. No files from an existing user's entire install directory may be copied. Initial installation envelope differs only in purpose/larger limits from OTA payload; do not pass it into the running OTA worker. Review redistributable licenses before including portable Python, Node or PowerShell. SAP GUI/Scripting and network policy are managed Windows prerequisites, not bypassed by BAT.

Site deployment defaults are approved centrally once; per-device SAP user and pairing ID/token are NOT distributed. Current app requires an authorized administrator to generate an individual device token, entered once through the panel and stored locally using DPAPI. User signs into SAP under their own account. Physical client still requires approved SAP GUI Scripting and network. No posting starts merely because software is installed.

Repository has runner and wrappers, not actual HPP extractor, TB live wrappers/macro-free template and pinned runtime assets, centrally approved DMO input or portable dependencies. Current live adapter enforces Nov 2026 on both companies. Do not market other periods or all features ready until centrally approved inputs exist and adapter behavior matches scope. Verify exact local configuration/approved secrets remain outside release. No stage or Production changes performed by assembler.


## Cara pakai setelah rilis lengkap

1. Buka paket resmi, lalu dobel klik `Install-SIG-Activa.bat`. File manifest, tanda tangan, skrip, dan ZIP harus tetap berada di folder paket yang sama. Tidak perlu menjalankan skrip lain.
2. Pakai profil SAP organisasi yang sudah ada di dalam paket. Bila user SAP belum diisi, isi sekali pada langkah yang dibuka installer. Kata sandi tidak diminta atau dikemas.
3. Admin mendaftarkan nama PC dari menu Desktop Agent SIG Activa dan memberikan token khusus PC tersebut. Tempel sekali di panel, lalu proses agent mulai dan ikut login Windows berikutnya. Jangan memakai token perangkat lain.
4. Gunakan SAP GUI/Scripting yang sudah dikelola IT. Pasang prasyarat resmi bila belum tersedia; installer tidak mengubah kebijakan Windows atau SAP.

Rilis ini **bukan ZIP OTA kecil**: isinya runtime PC pertama kali. Paket gagal dirakit jika engine HPP/TB, extractor KOC4, portable runtimes atau pin input yang disetujui belum tersedia. HPP/TB/Settlement dapat diletakkan bersama, tetapi pairing bukan izin posting. Settlement tetap mengikuti allowlist di server dan kondisi SAP; tidak otomatis membuka posting ke PC baru. Kode OTA umum disertakan; aktivasi OTA per perangkat dan multi-PC masih perlu registrasi pusat dengan kunci unik tiap perangkat. Saat ini OTA Production belum dirilis.

Publisher Windows dapat memakai `--cng-key-name` agar kunci privat tidak diekspor. Ini hanya perintah untuk penyusun paket sekali per rilis, bukan langkah untuk setiap PC. PowerShell bootstrap memasang pin modulus/exponent publik ke installer. Jika kunci disimpan dalam PEM yang memang sudah disetujui, pakai `--key` pada mesin penandatangan terpisah. Jangan distribusikan file kunci, token, sandi, atau input operasional perusahaan.

## Pairing sebagai satu-satunya aktivasi per PC

Setelah admin mem-pair PC, tidak ada daftar perangkat per fitur yang perlu diisi lagi dalam rancangan ini. Batas berikut tetap berlaku:

- Aplikasi mengecek perangkat belum dicabut, sedang siap, dan mendukung company serta jenis pekerjaan. Settlement memilih perangkat otomatis. Hanya job yang masih antre dan belum punya bukti/izin posting yang dapat berpindah perangkat; job berjalan tidak diulang otomatis.
- Login dan hak posting SAP tetap milik akun SAP pengguna. Tombol login jarak jauh tetap untuk operator berwenang dan hanya berjalan bila PC punya kredensial lokal yang sah. Tidak ada sandi SAP di paket.
- OTA memakai kunci perangkat lokal yang unik. Kunci publik didaftarkan otomatis lewat token pairing dan tantangan perangkat, hanya untuk seed paket yang telah disetujui atas SHA-256. Kunci tidak dapat diganti hanya dengan token lama. Saat seed/rilis belum disiapkan, OTA tetap nonaktif.
- Langkah per tim tetap ada sekali saat rilis: siapkan versi engine yang disetujui, profil organisasi, dan rilis bertanda tangan. Ini bukan pengaturan per PC. SAP GUI/Scripting adalah prasyarat TI. Periode TB yang didukung masing-masing engine tidak diubah oleh installer.

Status draf: belum ada paket semua fitur yang dirilis. Jangan mengaktifkan konfigurasi fleet OTA sebelum migrasi persiapan, registry dan pengaman antrean, serta seed privat yang tepat tersedia.

### Batas peluncuran OTA

Windows Startup hanya menjalankan Desktop Agent. Pairing dan tombol Mulai Agent memakai jalur yang sama, tanpa memulai proses updater. Desktop Agent memeriksa status melalui koneksi perangkat yang sudah ada. Hanya penugasan OTA yang ditujukan ke perangkat itu oleh SIG Activa yang dapat memicu updater sekali jalan. Agent tidak menerima perintah shell atau path executable dari server.

Alur yang harus dipenuhi sebelum rilis: agent menerima penugasan saat tidak mengerjakan job, memasang pengunci agar tidak mengambil job baru, memanggil updater lokal yang berasal dari paket bertanda tangan, lalu melakukan serah terima tanpa menghentikan paksa pekerjaan. Updater memverifikasi paket, menjalankan kembali Desktop Agent, melaporkan hasil atau memulihkan versi lama, lalu keluar. Pada login Windows berikutnya, agent berjalan sendiri dengan identitas pairing yang sama. Jangan aktifkan jalur supervisor lama dari Startup, panel, atau pairing untuk menyiasati serah terima ini.

Draf ini baru menghilangkan pemanggilan saat logon/start/pairing. Penugasan dari heartbeat, serah terima ke updater sekali jalan, serta verifikasi restart dan rollback belum terintegrasi.

The draft now includes opt-in authenticated assignment hints and a coordinator that binds the Production claim to the indicated target and release. These are not a Windows updater. The build stays blocked until the existing running Agent can stage and transfer control safely, restart the authenticated worker, submit or recover the exact signed outcome, and leave no permanent updater process.

Windows draft components are split by responsibility: agent heartbeat, trusted active-version observation, one-shot update coordination, authenticated replacement launch and the contract fixture. The fixture exercises real activation/journal logic with mocked authorization, signing and process health. The installer stays blocked because the detached `Invoke-DesktopAgentOtaOneShotProcess.ps1` is not implemented. The local handoff host now exposes pinned HTTPS, signed running-worker observation, and exact-child acknowledgment wiring. The detached signed program must claim the exact assignment, verify and arm before acknowledging, coordinate the worker mutex release, restart or roll back, persist uncertain outcomes, and finish the exact attempt. Retain the approved baseline and OTA publisher proof across Windows logon. It must not alter the paired token/SAP profile or add a Windows Startup entry for the updater. Do not use the old resident supervisor as a substitute.

The updater process is delivered by the signed installer, not self-replaced by OTA. The local bootstrap must pin its hash in `OneShotProcessSha256`; absence disables the handoff without changing normal agent behavior. The existing restricted OTA file allowlist is unchanged.
