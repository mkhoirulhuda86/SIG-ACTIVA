# Admin workspace read recovery

Review scope: the existing /user-management and /admin/desktop-agents web pages. No changes to API authorization, queue rules, schedules, SAP actions, device pairing, stored credentials, or shared application shell.

## UI approach

Read AGENTS.md, the pinned UI UX Pro Max skill, quick-reference and pro-rules references, design-system/MASTER.md, and the Desktop Agent admin notes. No page-specific override exists. The local “enterprise accounting dashboard” design-system query used variance 4, motion 3 and density 7. Reuse the existing SIG colors, layout, form controls and shared feedback instead of introducing the query’s optional dark palette or new motion dependencies. The targeted UX query favored horizontally contained tables, visible focus and errors that are easy to find and retry.

- Initial read failures no longer masquerade as an empty list; retry repeats only the GET with the same device filter. A transient failure shows the last successful snapshot with a clear warning; explicit permission denial clears it.
- Request cancellation and ordering protect rapid filter changes, and targeted User Management events cannot manufacture a complete initial data set.
- User Management shows real counts only after loading, removes the artificial skeleton delay and ornamental counter animations, and gives the existing editor native dialog semantics with keyboard close and labelled controls.
- Desktop Agent retains its 15-second visible-tab refresh and existing filters; a successful filtered-out list offers a reset. Status/queue data is clearly marked stale while a different device scope loads. Pairing and SAP actions keep the existing API paths and controls.

## Checks

- Focused lint of both pages, the administrative listing hook and state model.
- Focused TypeScript validation against existing Next generated types.
- Four reducer regression tests: initial error vs successful empty; stale data and retry; stale requests rejected; permission denial and partial-event protection.
- Browser fixture command uses the exact local routes, synthetic user/device data, and blocks all outbound or mutating requests. Run with loopback Next using AUTH_SECRET=synthetic-admin-workspace-fixture-only-offline-2026, and provide a Chromium executable with ADMIN_FIXTURE_CHROMIUM. The test exercises actual loading/error/empty/retry, stale state, mobile-width containment and keyboard dialogue behavior at 375px and 1280px. Neither the database nor hosted Preview is needed.
