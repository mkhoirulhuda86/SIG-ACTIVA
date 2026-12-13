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
