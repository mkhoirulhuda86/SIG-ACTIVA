# Installer PC baru: satu BAT

Build offline `python scripts/desktop-agent/assemble-windows-installer.py --repo <checkout> --commit <40hex PR83-or-reviewed-successor> --approved-root <pinned asset directory> --lock <JSON array of {path,sha256}> --defaults <reviewed deployment-defaults.json> --key <offline private key> --installer-source <reviewed bootstrap files with matching PEM pin> --channel production --origin https://sigactiva.vercel.app --sequence <n> --version <x.y.z> --out <new distribution directory>`. Exact signed package + installer files are distributed together; do not expose private key. No files from an existing user's entire install directory may be copied. Initial installation envelope differs only in purpose/larger limits from OTA payload; do not pass it into the running OTA worker. Review redistributable licenses before including portable Python, Node or PowerShell. SAP GUI/Scripting and network policy are managed Windows prerequisites, not bypassed by BAT.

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

### Release gates for the shared Windows path

The one-shot child and Node coordinator are present. The installer verifies and pins their hashes and portable Node, prepares the signed initial slot and sidecar, then starts the publisher-verified worker. Logon uses the same slot selector. It does not start a resident updater. The probe boot ID is the identity used by the OTA heartbeat.

For Preview, use the exact immutable deployment origin as `--origin` with `--channel staging`, the staging publisher key, approved assets, and an isolated Windows PC or VM without an active production agent. If the deployment is protected, provision the authorized short-lived Preview machine credential locally as `ota-preview-oidc.local` in the staging installation only; never include it in a ZIP. Staging OTA uses the same worker handoff and server/Windows checks, but the preview worker does not open SAP, claim financial jobs, or post. Use synthetic fixtures to check work-admission boundaries. Keep both environments disabled unless explicitly enabled in their own deployment.

Keep the **update ZIP** byte-for-byte identical through promotion; detached manifests, keys, origin, storage, enrollment, and the first-time installer envelope are environment-specific. After a completed handoff the exact signed receipt is retried without replaying the update. If power is lost before a valid receipt exists, keep the attempt blocked for verification; do not clear the barrier by timeout or assume rollback.

Before promotion record the exact commit and ZIP digest and verify: idle wait, successful update, healthy restart, rollback when the candidate fails, interrupted receipt delivery, interruption without proof, stopping/logon, and unchanged pairing. Run the full Windows pilot against isolated staging with a signed seed and scoped registry. Do not promote fixtures signed with disposable keys. No SAP posting is required. Publish the same ZIP only after the production dependencies and explicit rollout decision are confirmed.
