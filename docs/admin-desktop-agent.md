# Admin → Desktop Agent

Admin System only. The dashboard displays device presence and one bounded view
of the existing HPP, Trial Balance, and Settlement queues. This is a status view;
it does not change queue schedules or dispatch work.

Use **Daftarkan agent** to create a token for a named device in the existing
paired-device registry. Copy that token into Desktop Agent on the target PC. The
token is returned one time, is masked in the browser, and is not persisted in
the browser. Only its hash is stored by the server.

Continue using the existing **Login SAP** button in Desktop Agent on the PC.
There is no remote Login SAP action, no change to Windows, and no new database
migration or production flag.

The API fails closed outside the exact Production database. To enable this
panel in Preview, explicitly set SIG_DESKTOP_ADMIN_PREVIEW=true against the exact
staging database. The Preview flag must not grant access to Production.

## Login SAP dari Admin

Login SAP di web bukan fungsi login kedua. Desktop Agent menjalankan helper lokal
yang sama dengan tombol Windows. Password tetap di penyimpanan kredensial Windows;
isi pesan dibatasi pada perangkat, satu aksi, ID, dan satu kode hasil.

Aktivasi dilakukan terpisah setelah branch diperiksa: migrasi aditif yang tepat,
flag Production, admin yang ditunjuk, ID agent yang sudah dipasangkan, dan opt-in
lokal yang memverifikasi pin helper serta profil. Tanpa semua ini tombol tidak
aktif. Preview tidak bisa mengirim job login, termasuk Preview yang memiliki akses
read-only. Jangan salin credential/device token Production ke Preview.

Perintah hanya berlaku 90 detik, satu aktif per perangkat, ditolak saat perangkat
offline atau sedang menjalankan HPP/TB/Settlement. SAP siap tidak login ulang.
Perangkat berhenti setelah satu hasil login ambigu sampai diperiksa di PC.
Untuk rollback matikan flag; tombol lokal dan modul lain tetap berjalan.
