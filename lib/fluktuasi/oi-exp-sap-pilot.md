# Fluktuasi OI/EXP SAP bridge pilot

Read-only until report and exact selection are verified. No production writes, notifications, raw exports uploaded or change to the HPP agent. The historical workbook confirms Posting Date, Local Currency, Amount in local currency, Company Code, Document Number and G/L Account. Keep Document Header Text and source fields for existing classification/remark later; compare amount parity first. Legacy account-month keys are YYYY.MM, with signed IDR. Do not substitute document amount, invert signs or guess separators. Do not deduplicate equal-looking lines: there is no FI line item column in the historic workbook.

Live pilot prerequisites: transaction, saved selection/variant or manual filters, ALV layout, scope and one matching month. Confirm company/account lists (historical sample is not authority). For completeness, compare line counts by company and account, currency and signed totals by account-month; missing is distinct from explicit zero. Use the current manual workflow as reference. Additional approval needed before activating dashboard writes. Keep the existing import's classifications, remarks and overrides; no clearing of unrelated periods.

The local pure module accepts canonical typed rows and produces account-month sums and reconciliation outcomes. It is not wired to SAP, the web queue or database.



Local historical parity: 10,550 detail lines, 25 accounts, 15 months, 332 populated account-months. Compared against the current application's date and amount helpers: zero amount, row-count or coverage differences. 43 account-month combinations were absent on both sides, not interpreted as zero. The workbook contains 46 repeated-looking full rows; all are preserved. This is a historical format check, not a real SAP pull or current Production reconciliation.

Source transaction confirmed by user: FAGLL03. SAP Logon was open, but there were zero authenticated SAP GUI sessions; no GUI identifiers, item status (All/Open/Cleared), ledger, variant, layout, or test scope assumed. Map from the signed-in selection screen; do not start the report until the bounded test scope is verified.

## Live read-only reconciliation: October 2026
- FAGLL03 All Items; Posting Date 1-31 October. 25 registered accounts, exact include list for 2000 / 7900 / 7000. Both lists are required. Never include 2100.
- Real layout exposed BUKRS, HKONT, BELNR, BUDAT, DMSHB, and HWAER. Date was DD.MM.YYYY. Local currency was IDR; amounts use trailing minus. 776 ALV rows = 772 transaction lines, one matching control total and three empty display rows.
- Company counts: 397 for 2000, 375 for 7000. Isolated read-only run for 7900 returned MSITEM 033 (No items). No zero-valued account fabricated. Balance totals matched for 22 accounts; 3 absent on both sides.
- No integration publication or production data writes. Before staging E2E, wire a guarded desktop reader and a preview-only queue handler; accept no invalid/empty scope. Keep SAP GUI session identity, approved data destination, report-specific status, control totals and review behavior explicit.