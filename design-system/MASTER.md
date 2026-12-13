# SIG ACTIVA — UI/UX master

Project-specific overlay for UI/UX Pro Max. Initial policy baseline, not generated tokens or a redesign. Derive actual colors, typography and components from the current application; existing visual identity is authoritative.

- Enterprise accounting interface: prioritize clarity, appropriate density, consistency, and traceability.
- TAM / perceived ease of use: minimize steps and duplicate inputs; make status, next action, required fields and consequences visible. Preserve entered data on recoverable errors.
- Reuse existing Sidebar/Header, global components, tokens and chart patterns. Preserve authorized accounting logic, workbook reconciliation, Prisma/session architecture, access control and module isolation. Preserve chart tooltips (quantity and period-specific commentary), filters, exports and drill-down context. Never silently treat missing periods or accounts as zero.
- Loading, empty, error, success and permission-denied states must be actionable; errors identify affected items and safe recovery paths. Destructive or irreversible operations require explicit confirmation and server-side authorization.
- Keep filters, fiscal period, company context and export scope consistent. Use readable numbers/dates and explicit units, distinguish zero from missing data. Never hide accounting discrepancies for visual polish.
- Responsive desktop/mobile, keyboard navigation, visible focus, accessible contrast, non-color-only statuses and reduced motion. Do not rely on hover alone.
- Target existing workflow response times of at most 10 seconds; measure performance and report exceptions. Avoid needless dependencies and animation.
- Page overrides under `design-system/pages/` may supplement this master but never override accounting or security controls.
