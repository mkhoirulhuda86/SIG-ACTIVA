# TB data sources and production review

The Cost Structure intake offers SAP through the paired Desktop Agent and an upload for final TB workbooks. The separate Raw V2 application is retired; database tables, historical workbook objects and migration history are retained.

The first desktop profile is scoped to Company 7000, November 2026. Production uses the production database and a dedicated private workbook bucket. It does not accept fixture results, stage URLs or arbitrary commands. Keep the independently prepared Windows SAP adapter and local approvals out of this repository; install them only on the authorized device and pin the executable files in its catalog. The local code package is not a source of business input data.

A successful SAP job is a review candidate. Authorized review can accept it into an empty period; existing period data is never replaced by this operation. Reconciliation and finalization remain separate; Fluctuation reads the existing audited finalized lineage. Audit workbook downloads are expiring signed URLs accessible only through authenticated routes.
