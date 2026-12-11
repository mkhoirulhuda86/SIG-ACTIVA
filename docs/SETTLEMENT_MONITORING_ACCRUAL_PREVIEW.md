# Settlement SAP in Monitoring Accrual

This is a UI-only Vercel preview on the Settlement branch, with local opt-in through NEXT_PUBLIC_SETTLEMENT_PREVIEW=1. No SAP requests, queue, scheduled posting, or report downloads are activated.

## Preview UI

Use the Settlement SAP button beside Import Accrual and other toolbar actions. The popup contains the daily schedule, a period/year-only request, the agent job list, and per-company settlement outcomes.

## Target integration

- Working days from the approved company calendar, in Asia/Jakarta, from the first through the last day of the fiscal month. Do not infer holidays. Schedule time and promotion are separate release settings. Enqueue at most one daily request per scope using an idempotency key. Manual requests accept a fiscal period and use the same path, not a second posting engine.
- Expand the current approved company catalog and all configured order types; no per-run selectors. Do not treat the currently validated 7000/2000 fixtures or PM sample as proof that every production company/order type is supported. Split broad KOC4 pulls internally into tested batches. Reuse the exact deduplicated KOC4 list in KO8G, never a stale request or previous variant.
- Use one execution lock for shared PM SI and serialize by company; validate the company before replacing the order list, save once, do not restore after a run. A mismatch in remaining criteria is an explicit block. Never silently apply company or variant changes.
- KOC4 → checked KO8G Test Run → reconcile by company, fiscal period and exact order, then Production Run only after explicit release/approval of the actual scope. A daily scheduled request is not permission to repost an order. A failed, partial or uncertain SAP response must not be silently retried or marked posted; reconcile uncertainty before retry. Distinguish new/unposted eligible orders from already settled, no data, and exceptions; do not block unrelated verified company results.
- Report per company and order: requested/reviewed, posted (only verified SAP evidence), skipped/already settled, no orders, exceptions, and uncertain. Keep artifact references for KOC4 Excel, KO8G evidence, request/scope fingerprint, and timestamps. Do not upload raw SAP details until authorized storage/access is verified.

## Order exception reporting

Show order IDs only when SAP evidence identifies the order and it matches the verified KOC4 scope for that company and period. Preserve leading zeros, deduplicate messages by order, and show evidence-backed reasons. If SAP reports exceptions without identifying the orders, show the remaining unidentified count; never assign those exceptions arbitrarily to orders.
