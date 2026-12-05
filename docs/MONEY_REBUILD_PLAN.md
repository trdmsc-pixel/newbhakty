# Money rebuild: step 0 plan (for Shyam's OK before any migration)

Read-only survey of the repo and live DB (project `kiynfcgdtmfcfmkgsyxo`) on 5 Dec 2026. Nothing has been written yet.

## What exists today

**Stack note:** the app is Vite + React with an Express server (`server.ts`, served on Vercel through `api/index.ts`). It is not Next.js. The build follows the existing patterns.

| Thing | Where | Live data |
|---|---|---|
| Money page | `src/studio-os/screens/MoneyScreen.tsx` + `components/Money.tsx` (two tabs, Invoices and Expenses, both reading `studio_payments`) | — |
| Invoices section | `screens/InvoicesScreen.tsx`, `src/invoicing/api.ts`, public page `/i/<token>` via RPC `studio_invoice_public` | 8 invoices |
| MCP connector | `server/phase9/claudeMcp.ts`: `TOOLS` array + `callTool` switch; auth = `studio_ingest_tokens` row with `scope = 'claude'`, looked up by token hash | — |
| `studio_payments` | **Mirror** of issued invoices (one row per invoice through `studio_invoices.payment_id`, written client-side by `syncToPayments`) | 7 rows, 0 orphans |
| `studio_invoice_payments` | Payments recorded on an invoice | 4 rows |
| `studio_expenses` | Has the columns the P&L form needs | 0 rows |
| `studio_activity_log` | `actor` holds only `ai / client / member / system` | — |
| Paid gate | `studio_gates.code = 'G10'`, status `approved` | — |

**Who reads `studio_payments`:** Money totals, the Overview "outstanding" card, Weekly review, copilot context, the **client portal invoices view** (`production_os.sql` / `phase4_portal.sql`), and `studio_confirm_transfer` (the portal's "I've paid" flow). It has to stay accurate.

**Who writes invoice payments today (four paths, each also setting `amount_paid` / `status` itself):**
1. Invoices screen → `addPayment` / `removePayment`
2. Copilot `record_payment` (`server/phase7/copilot.ts`)
3. Portal `studio_confirm_transfer` (SQL)
4. The invoice-gen importer

### Live invoices vs the §7 expectations (these differ from the brief)

| Invoice | Client | Total | Status now | Legacy payment row |
|---|---|---|---|---|
| INV-49379 | STR Media | USD 14,000 | partly_paid 7,000 | 4 Sep, ₹6,44,770, ref IRTT09962640738 |
| INV-49380 | CompoSecure | USD 2,000 | **paid** | 30 Sep, ₹1,84,220 (at invoice rate, no ref) |
| INV-49381 | Cirquedeindia | ₹1,77,000 | cancelled | — |
| INV-49382 | CompoSecure | USD 1,000 | **paid** | 30 Sep, ₹87,500 (at 87.5) |
| INV-49383 | CompoSecure | USD 1,000 | **paid** | 5 Nov, ₹87,500 (at 87.5) |
| INV-49384 | CompoSecure | USD 3,000 | issued | — |
| INV-49385 | Internal | ₹4,130 | **paid, but no payment row** | — |
| INV-49386 | CompoSecure | USD 1,500 | issued | — |

The 18 fixture receipts add up to exactly ₹22,49,635.69. ✔

## Decisions I need from you (my recommendation comes first)

1. **Invoices already marked paid by a legacy entry (49380, 49382, 49383).** Recommended: they **stay paid**. Each legacy entry becomes a `legacy_migrated` allocation. The matcher still lists them as candidates, labelled "confirm with bank receipt" rather than "outstanding". Accepting a bank receipt replaces the legacy allocation, which gets archived, not deleted. Legacy entries are **never auto-replaced**, only suggested. This produces exactly the §7 suggestions without un-paying anything.
2. **INV-49385 (paid, no payment row).** Recommended: create one synthetic legacy allocation of ₹4,130 so it stays paid. It will show under "Recorded on invoice, not yet matched to a bank receipt".
3. **Date rule.** §3 says to drop receipts dated more than 7 days before the invoice. §7 wants the 30 Jun receipt to be a low-scoring candidate for an invoice issued 5 Sep. Recommended: a **soft penalty** (score falls as the gap grows) rather than a hard cut-off, so both statements hold.
4. **When an invoice counts as paid.** Recommended: allocations ≥ `total − TDS` (the rule today's code already uses), with a ±0.5 tolerance in invoice currency.
5. **Activity log actor.** The `actor` column only takes `ai / member / system`. Recommended: map `claude_connector` → `ai`, `manual` → `member`, `system_auto_match` → `system`, and store the exact actor in `diff.source`. This avoids changing an existing constraint.
6. **Nightly overdue check.** Recommended: run it inside the existing daily `/api/cron/brief` job instead of adding a fourth cron.
7. **Aliases with no client yet** (`DANCING ELEPHANT FILMS`, `JEFFREY T MOY OR JOANNE MO`). Recommended: these aren't seeded. The receipts land unallocated with a one-tap "Create client from this payer" button, which creates the client and the alias together.

## Migrations (one per step, in order)

1. `20261244_money_bank_accounts.sql`: `studio_bank_accounts` and `studio_bank_checkpoints`, owner RLS. Seeds the RBL ••4232 account and its two checkpoints.
2. `20261245_money_receipts.sql`: the enums (category, status, source, allocation method), `studio_money_receipts`, and a unique `(account_id, bank_ref)` where the ref is not null. Also a fallback unique key `(account_id, txn_date, amount_inr, narration_norm)` for rows without a ref. Owner RLS.
3. `20261246_money_allocations.sql`: `studio_receipt_allocations` (`receipt_id` nullable only when `method = 'legacy_migrated'`, plus `legacy_payment_id`, `allow_over`, `archived_at`). Owner RLS. Triggers:
   - Over-allocation guards on both the receipt side and the invoice side. They raise unless `allow_over`, and log when it is used. Cancelled and draft invoices are blocked.
   - A recompute of `receipt.allocated_inr` and `status`.
   - A recompute of `invoice.amount_paid`, `amount_payable` and `status`.
4. `20261247_money_invoice_derivation.sql`:
   - Adds `studio_invoices.origin` (`studio_os` | `external`, default `studio_os`) and an optional `external_number`.
   - Adds a BEFORE UPDATE guard on `studio_invoices` that **always re-derives** `amount_paid` and `status` from live allocations. Cancelling and drafting are left alone. This makes the four old write paths harmless even before their code changes.
   - Adds an AFTER trigger that mirrors the result into the linked `studio_payments` row (`received_amount`, `status`, `received_at`). This replaces the client-side `syncToPayments` for money fields; the portal view and project totals keep working unchanged.
   - Sets the G10 gate to `approved` when an invoice becomes `paid` and the project has that gate.
5. `20261248_money_aliases.sql`: `studio_client_payer_aliases` plus seeds for CompoSecure ×2, Joshua Greene, SMILE CSR, and Wise → Uplifting Cinema (ambiguous).
6. `20261249_money_legacy_migrate.sql`: copies each `studio_invoice_payments` row into a `legacy_migrated` allocation (with `legacy_payment_id`) and adds the INV-49385 gap row. After this the derived amounts must equal today's values; the migration checks that and **aborts** if any invoice's `amount_paid` would change. `studio_invoice_payments` is kept. An insert trigger on it turns any new row (the portal confirm, old clients) into a manual receipt plus an allocation, so nothing bypasses Money.
7. `20261250_money_matching.sql`: `studio_suggest_matches(receipt_id)`, `studio_suggest_receipts(invoice_id)`, `studio_detect_client(payer_label)` and `studio_money_auto_allocate(receipt_id)`, all `security definer` and owner-checked or service-role only. Single receipts are matched with exact USD (tolerance 0) or INR (±₹500 or 0.5%); sums of 2–3 invoices are tested too. Auto-allocation happens only with exactly one exact candidate, the same client and currency, a non-ambiguous alias, and no legacy row involved.
8. `20261251_money_activity_notify.sql`: audit triggers that write to `studio_activity_log`, and `studio_notifications` rows for auto-allocated, unallocated and invoice-fully-paid events.

Each migration gets a rollback file in `supabase/rollback/`. After that I add `supabase/tests/money_rls_test.sql` (anonymous and member roles read nothing; owner reads all) and `money_matching_test.sql` (the 18 §7 fixtures and their expected outcomes, run inside a transaction and rolled back).

## Code changes

- **Server:**
  - New `server/money/` with `receipts.ts` (upsert, idempotency, dry run), `matching.ts` (thin wrapper over the SQL functions) and `routes.ts` (owner REST for the UI).
  - `claudeMcp.ts` gains the 12 `money_*` tools from §4. Their descriptions state that the connector never writes expenses and never invents amounts, dates or references.
  - `copilot.ts` `record_payment` switches to creating a receipt plus an allocation.
- **Invoices:** `src/invoicing/api.ts` `addPayment` / `removePayment` switch to a receipt plus allocation and an unallocate. The invoice detail gets a Payments panel and a "Find payment" button, and the list gets bank-received chips. Numbering, `/i/<token>` and issuing are untouched.
- **Money UI:** `MoneyScreen.tsx` becomes six tabs: Overview, Receipts, Reconcile, Invoices, Clients, P&L. They're built under `src/studio-os/components/money/` with the existing `sos-*` tokens, modal shell, `MoneyEye` privacy toggle and phone-first layout. The confidential-client blur reuses `privacy.tsx`. CSV and XLSX export uses the existing `fflate` dependency (no new package). The "Log invoice" button that writes straight to `studio_payments` gets removed; the Invoices section is the only place invoices are made.
- **Cron:** `/api/cron/brief` gains the overdue (>30 days, unallocated) flagging.

## Legacy table mapping

| Old | New role |
|---|---|
| `studio_payments` | Read-only mirror, kept in sync by trigger from invoices (which are derived from allocations). Kept for the portal, Overview and copilot. Never deleted. |
| `studio_invoice_payments` | Frozen history. Each row maps 1:1 to a `legacy_migrated` allocation through `legacy_payment_id`. New inserts are redirected by trigger. |
| `studio_invoices.amount_paid` / `status` | Derived (trigger); writes from old code are overridden. |
| `studio_expenses` | Used as-is by the P&L tab; manual entry only. |

## Build order after your OK

Migrations 1–6 → check that invoice paid amounts are unchanged → 7–8 and the SQL tests → MCP tools → Receipts, Reconcile, Overview, Invoices, Clients, P&L → Invoices-section integration and cron → push the 18 fixtures through `money_upsert_receipts` (dry run first), run the §7 checks, take screenshots of all six tabs → push to `main` only.
