# MSM Accounting — Delivery Plan and Feature Backlog

> Active delivery plan updated 2026-11-27. The older module inventory below includes historical ERPNext comparisons; it is not evidence of Accurate replacement readiness.

---

## Product focus

The first target customers are small distribution and e-commerce companies in Indonesia. Prioritize purchasing and partial goods receipts, warehouse inventory/costing, sales fulfillment and returns, marketplace settlement reconciliation, and financial reports. The long-term objective is an application that can replace Accurate for these businesses; module presence alone does not prove operational or accounting readiness.

## Active delivery checklist

**First release outcome:** a pilot business can run purchases, stock, sales,
receipts/payments, returns, marketplace settlements and month-end reporting in
MSM, with independently reconciled balances and recoverable data. We will verify
the pilot's actual workflows before claiming it can replace their current system.

Implementation owner: Codex. Scope, workflow acceptance and release approval:
the business owner. Accounting acceptance: the business's finance reviewer.
These are responsibilities, not assignments or messages to external people.

### Milestone 1 — Accounting that survives real transactions

- [x] **ACC-01 — receipt/payment account validation and note-aware sales/aging** — merged in #155; deployment verification remains open.
- [x] **INV-00 — sales, POS, adjustment/count and purchase stock locking** — implemented scopes merged in #153, #157 and #158; this does not cover every inventory writer or prove Weighted Average reconciliation.
- [x] **INV-01 — remaining inventory writers and reversals** — audited opening stock, POS batch receiving, sales-return restocking and return voids; safeguards merged in #161/#162. Return voids protect consumed layers and per-invoice totals; supplier-return restoration uses item locks; opening/batch additions coordinate with sales; missing usable batch posting accounts refuse before writes. Combined local verification passed 1,240 unit tests and 320 PostgreSQL tests (plus the existing Weighted Average expected failure); both PR heads passed all CI jobs. Deployment/pilot verification remains open.
- [x] **INV-02 — Weighted Average valuation reconciliation (#170)** — stored lot carrying values, warehouse-scoped consumption, receipt identities and prospective method changes merged in #174; reversal marking/guards merged in #176; approved negative-stock receipt-date COGS settlement merged in #177; closed-fiscal-year posting refusal plus real PO receive-route and fiscal-year-close races merged in #263. The former hard negative-stock regression passes. No organisation uses the app yet and go-live starts from a fresh database, so there is no legacy inventory to audit or initialize (decided 2026-11-23). Upgrade/restore rehearsal and release verification are tracked in OPS-03 (#187); see `docs/INV-02-ACCEPTANCE.md`. Depends on INV-01.
- [~] **ACC-02 — settlement and close acceptance (#167)** — linked-note safeguards #165, control/close guards #168 and fixed cash/discount/penalty settlement acceptance #192 are merged. Independent per-control reconciliation #191, cutoff/reversal history #196 and actual migration-opening acceptance #197 are merged. Two-user settlement/close browser acceptance merged in #201. Per-control Reports screens and actual CSV/PDF browser acceptance are implemented for review on `codex/acc02-control-reconciliation-ui`; see docs/ACC-02-CONTROL-REPORTS.md. The migration wizard now keeps rejected rows visible and refuses to move on until a complete corrected file is staged (#299). Malformed migration amounts are now rejected before staging (#304). Finance, migration-screen and release acceptance remain open. AR/AP acceptance can proceed alongside INV-02; full inventory/month-end acceptance still depends on it. Keep financial posting separate from stock restocking.
- [x] **ACC-02 — linked return/note eligibility and concurrency (#163)** — merged in [PR #165](https://github.com/hunterich/MSM-Accounting/pull/165), with all three CI jobs green on the final commit. Both AR/AP sides enforce party/source/company matching and refuse Draft/Void returns; pending notes block void and rejection permits it. Thirty-four PostgreSQL cases cover application/submission races, approval/rejection, refunds, changed links after waits and exact accounting/stock rollback. Deployment and pilot verification remain open; the local production read-only audit found zero affected notes at 11:23 WIB on 2026-10-13. Rerun the audit on every server before release.
- [ ] **ACC-02 policy follow-ups — #164 / #166** — finance must decide aggregate linked-note caps and preservation of financial-note intent when a Draft return is deleted. Track separately; neither is silently included in #165 or the INV-02 scope.
- [x] **ACC-02 — document offset/refund safeguards (#169, engineering)** — refund controls merged in #172 and document-offset controls in #194. Historical audit, deployment and finance verification remain separate from the merged guards.

**Exit gate:** no unexplained subledger/control-account differences in the agreed
scenarios; concurrent operations either post once or fail with complete rollback.
Remaining limitations are explicit and acceptable for the pilot's costing method.

### Milestone 2 — A distributor can complete its working day

- [ ] **DIST-01 — approve the pilot workflow and sample data (#178)** — agree warehouses, costing method, purchase/sale units, pricing tiers, delivery flow, opening balances and representative transactions. Identify which existing screens already satisfy each step before building more.
- [ ] **DIST-02 — purchase-to-payment and sale-to-receipt acceptance (#179)** — complete browser journeys for partial deliveries, outstanding orders, returns, partial settlements and stock counts; verify quantities, document links and exact accounting. Build only the gaps found in DIST-01.
- [ ] **DIST-03 — purchase/stock/sales unit conversion (#180)** — support and test the required carton/pack/piece conversions with fractional quantities and cost/price consistency. Depends on DIST-01 and INV-02.
- [ ] **DIST-04 — wholesale pricing and warehouse fulfillment (#181)** — deliver the pilot's customer price tiers and agreed warehouse movement/fulfillment flow; verify stock and invoice values through forms. Depends on DIST-01; audit existing warehouse functionality first. Merged so far: effective-dated supplier prices on purchase orders (#309) and the Warehouses / Item per Warehouse pages behind the Multiple Warehouses setting (#308); customer price tiers and the fulfillment flow remain.

**Exit gate:** the pilot can finish one representative business day, including
returns and corrections, without editing the database or using an external sheet
to repair stock or accounting balances.

### Milestone 3 — An e-commerce seller can reconcile its payouts

- [ ] **ECOM-01 — order/import reliability (#182)** — validate the existing Shopee/TikTok import workflow with real sanitized files: duplicate/retry prevention, SKU mapping, cancellations and stock posting. Agree supported inputs; automatic live platform ingestion is a separate scope. Engineering merged: Shopee shipment detection and return-indicator hold (#283), unsupported-platform guard (#288), bounded review/posting batches with lost-response recovery (#289); #245 is closed. Real sanitized files and campaign-scale load remain.
- [ ] **ECOM-02 — settlement-to-bank reconciliation (#183)** — trace orders, gross sales, marketplace fees, discounts, refunds, wallet/clearing balances and bank payouts. Provide a usable mismatch queue and prove each amount reaches the intended ledger account. Depends on ECOM-01 and ACC-02. Exact-cent payout comparison at posted fee values merged in #267; the mismatch queue and bank-payout trace remain. TikTok fee breakdown with per-fee statement checks and Shopee Paid/Unpaid settlement modes merged in #306; PPN on marketplace fees can be posted as input tax (#244, #302).
- [ ] **ECOM-03 — SKU/channel margin report (#184)** — show sales, returns, COGS and allocatable marketplace costs for the supported inputs; reconcile report totals to posted transactions and define the treatment of unallocated costs. Depends on ECOM-02 and INV-02.

**Exit gate:** a real sample settlement reconciles from orders through the bank
payout, with every remaining difference identified and reviewable.

### Milestone 4 — Month-end, migration and release readiness

- [ ] **OPS-01 — full filtered exports and onboarding (#185)** — export all matching rows safely; dry-run customer/vendor/item and opening-balance imports with validation and reconciliation. Page-only CSV remains documented until full export ships.
- [ ] **OPS-02 — finance operations visibility (#186)** — expose recurring/subscription last-run results and errors, then add bounded bulk-payment digests. Email delivery remains disabled until the operator authorizes setup and verifies delivery.
- [ ] **OPS-03 — release and recovery gate (#187)** — verify final CI, stage the merged changes, run company-scoped smoke/reconciliation checks, validate backup restore with attachments and permissions, and meet the agreed capacity target in `docs/capacity-target.md`. Deployment is a separate authorized step; merging is not deployment. Encrypted backups with a verified offsite copy and failure/staleness alerts merged in #285 (#250 open for deployment and restore acceptance).
- [ ] **OPS-04 — pilot language and document review (#188)** — verify required English/Bahasa forms, errors and printed documents end to end, using the pilot's approved accounting/tax settings.

#### Security and health audit follow-ups (2026-11-26)

From the independent audit in [`docs/AUDIT-2026-11-26.md`](docs/AUDIT-2026-11-26.md). SEC-01–SEC-03 are part of the OPS-03 release gate: do not go live until they are closed.

- [x] **SEC-01 — no demo logins in production (High)** — resolved on `main` by #277 (#236, #252): re-running the seed never resets, reactivates or re-roles an existing user; in production new seeded accounts get a random one-time password (or `SEED_ADMIN_PASSWORD` / `SEED_CASHIER_PASSWORD`) with a forced change; signing in with a published demo password in production forces a change, which also covers existing installs. Operators should still deactivate `admin@demo.com` / `cashier@demo.com` once real users exist.
- [x] **SEC-02 — enforce a strong `JWT_SECRET` (High)** — only an empty secret is refused today. A copied example value or a short secret lets anyone forge an administrator session. Refuse to start when the secret is shorter than 32 characters or matches a known example value; document the generation command in `deploy/README.md`. **Merged in #278:** production refuses example, placeholder, short (<32) or repetitive secrets at startup and on every sign-in/session check (fail closed); development and tests accept any non-empty value. Deploy docs now generate the secret with a cryptographic RNG.
- [ ] **SEC-03 — decide repository visibility (Owner)** — the repository is public. No secrets were found in its history, but it publishes the default passwords, a personal email address in `deploy/.env.example`, and home-network host/IP/username details in the recovery and deployment docs. Either make it private, or replace those details with placeholders and keep it open-source deliberately.
- [x] **SEC-04 — asset disposal journal integrity (Medium, accounting)** — `assets/[id]/dispose` writes its journal without the central balanced-entry check and picks gain/loss accounts by matching account names (the pattern #232 removed from depreciation). Post through `postJournalEntry`, use category-configured gain/loss accounts and refuse when they are missing; add a test where book value ≠ cost − accumulated depreciation. **Merged in #278** (fixed-asset account picker added in the same PR): disposals post through `postJournalEntry`, take asset/accumulated-depreciation accounts from the category only, use new `assetDisposalGain`/`assetDisposalLoss` defaults (standard chart 4-9300/5-9100, never the "first account" fallback), and refuse when book value ≠ cost − accumulated depreciation. New PostgreSQL tests fail on the old route. Existing companies need `npm run db:backfill-accounts -- --apply` or a Settings choice before disposing at a gain or loss.
- [x] **SEC-05 — separate demo data from essential setup (Medium)** — the production seed (after #277) still creates the demo company with demo customers, vendors and items, now behind random one-time passwords. Split essential bootstrap (indexes, first administrator) from demo data so a production server starts empty and the real company is created in the app. **Merged in #287:** with `NODE_ENV=production` the seed applies the raw indexes and creates only the first administrator from `SEED_ADMIN_EMAIL` (one-time password or `SEED_ADMIN_PASSWORD`, forced change; existing users never changed); no demo company, master data or demo logins. `SEED_DEMO_DATA=true` keeps the demo company for throwaway benchmark installs; the performance and RAM scripts now pass it with `ALLOW_DEMO_PASSWORDS=true` (they had been broken by #277). Development and the browser-test database keep the demo seed.
- [ ] **SEC-06 — clear dependency advisories (Medium)** — the critical (`cross-spawn`) and high (`react-router`) advisories published on 2026-12-01 are fixed (#295); Next.js 15.5.29, `google-auth-library` 10.9.1 and `terser` 5.51.4 then cleared five of the nine moderate advisories. The 4 left are build-time only, in the PWA tooling (`vite-plugin-pwa` → `workbox-build` 7.4.1 → `glob` 11 / `minimatch` 10), with no upstream fix yet. Re-check when `workbox-build` moves to a patched `glob`, and re-run `npm audit` before release.
- [x] **SEC-07 — hardening batch (Low)** — server-side session revocation on logout; generic messages for unexpected 500 errors; size limits on bank-statement and supplier-bill PDF uploads (the `next.config.mjs` 10 MB limit applies to Server Actions only); escape email template variables and preview HTML; case-insensitive sign-in email lookup; constant-time response for unknown emails. **Merged in #287:** all six items; see CHANGELOG. Needs migration `20261130100000_revoked_sessions`.
- [~] **SEC-08 — review gate on every change (Process)** — in repository: plain-language AI review on every pull request (`.github/workflows/claude-review.yml`, advisory and never required; skips until the `ANTHROPIC_API_KEY` or `CLAUDE_CODE_OAUTH_TOKEN` secret is set), a pull request template that asks whether the change touches money and so needs finance sign-off, and the owner guide `docs/REVIEW-PROCESS.md`. **Owner action still open:** turn on the `main` branch ruleset (required checks: unit, integration, browser; branches up to date; no bypass) and add the review secret, as described in that guide.

### Milestone 5 — Prove replacement with a real pilot

- [ ] **PILOT-01 — parallel run and sign-off (#189)** — use sanitized copies or an explicitly authorized pilot environment for one complete accounting period alongside the current system. Compare opening/closing balances, inventory, AR/AP, marketplace payouts and financial statements; record and resolve differences. Depends on milestones 1–4.
- [ ] **PILOT-02 — cutover decision (#190)** — business owner and finance reviewer accept the workflow, reconciliations, known limitations, migration and recovery plan before production cutover. Expand to another company only after the first pilot passes.

## How work is tracked

The active checklist above controls execution; the longer sections below are a
backlog. GitHub milestones M1–M5 mirror these delivery gates; linked issues hold
current acceptance evidence. `[x]` marks the stated completed scope, `[~]` means
partial/in progress, and `[ ]` means acceptance remains open. Each engineering
task gets a GitHub issue or a clearly scoped PR with
its task ID, acceptance criteria, dependencies and test evidence. Link that issue
or PR back to its checkbox when created. Do not create a new feature merely
because its module appears in the backlog.

Work moves through **Ready → In progress → In review → Merged → Deployed →
Verified with pilot**. Track those states explicitly in task/PR notes. Check an
implementation checkbox only with evidence; record deployment and operational
acceptance separately. Keep one feature in progress, incorporate review findings,
and finish its acceptance checks before selecting the next task. A newly found
accounting corruption/security blocker can interrupt that order; other findings
go into a follow-up task rather than expanding the PR indefinitely.

For each PR: fixed example amounts and expected behavior, appropriate unit/
isolated PostgreSQL/browser checks, current CI evidence, updated documentation,
and business review where the workflow changes. Never use production data for
automated tests. Broader CRM, manufacturing, clinic/pharmacy, advanced enterprise
and new payroll features are outside the initial distribution/e-commerce pilot.

**Next sequence:** finish remaining ACC-02 acceptance (#167), including remaining
browser/finance gates (INV-02 #170 is complete; release gates are OPS-03 #187), then DIST-02 → ECOM-01 → ECOM-02.
DIST-01 can be clarified alongside the accounting work; DIST-03/DIST-04 move
ahead of distribution acceptance if the pilot needs them. Distribution and
e-commerce milestone order can be adjusted when
the pilot business is selected. Calendar estimates follow scoped acceptance
criteria and pilot availability, not the number of unchecked backlog entries.

## Release validation still required

- [~] **INV-02 — inbound-void posting-order guard (merged #174/#176)** — WA permits mixed-price inbound voids and bill edits when no later stock issue exists in the same item/warehouse; a later issue is named in the refusal. Reversed issues no longer block. FIFO retains its carrying-value guard. Posting-order and reversal-marking migrations are merged; legacy chronology is not guessed. #171 and duplicate migration PR #173 are closed because their work was incorporated in #174. Authorized migration, legacy audit and release verification remain open.

- [~] **INV-02 — approved negative-stock receipt policy (merged #177)** — finance-approved receipt-date COGS adjustments preserve the original estimated sale. Two units sold at estimated 100 and received at 120 add 40 COGS on receipt. Persisted shortfall/receipt/journal links, partial settlements and atomic reversals are implemented. The final PR passed all three CI jobs, including 487 PostgreSQL cases and 1,301 unit tests; the old hard negative-stock regression now passes. Historical untracked pools require review; production audit, migration and finance/release acceptance remain open.

- [~] **INV-02 — exact receipt line value (merged #174)** — direct bills and PO receipts preserve booked line value separately from unit-price precision. Eight FIFO/WA and tax-mode regressions reproduce and fix the old 999.99-stock/1,000-GL mismatch; full depletion and reversal preserve exact cost and receipt identity. Negative-stock settlement subsequently merged in #177. Real HTTP PO receive-route races (concurrent receives, sale, FIFO→WA switch, month close) merged in #263. Historical audit, browser and release acceptance stay open.

- [~] **INV-02 — unassigned outbound warehouse isolation (merged #174)** — non-sale outbound paths use only the unassigned pool when warehouse is NULL; unspecified sales preserve actual-source fulfillment. Four supplier-return/direct-bill-receipt races and two FIFO/WA adjustment/refusal cases pass. Negative-stock settlement subsequently merged in #177. Historical audit, remaining PO receipt coverage and finance/release acceptance stay open.

- [~] **INV-02 — customer-return concurrency acceptance (merged #174)** — six warehouse-scoped restock/void-versus-sale races pass in both orders, checking original return cost, exact stock/GL/COGS, AR isolation and complete rollback on refusal. Supplier-return/direct-bill-receipt races are also covered. Remaining race matrix and full month-end/browser/finance/release acceptance stay open under #170.

- [~] **INV-02 — method-change monthly-close acceptance** — both real PostgreSQL lock orders pass: close-first refuses the change without stock changes; change-first makes close wait. Receipt identities, ledger/journal rows and exact lot/Inventory GL values are preserved. Sixteen targeted method/warehouse/monthly-close cases pass. Fiscal-year close races merged in #263: a sale or stock adjustment that arrives during a close waits and is refused; a sale already holding its locks makes the close wait and is included. Release acceptance remains open.

- [~] **INV-02 — independent current-book diagnostic** — read-only CLI compares all inventory ledger value with finance-selected historical Inventory accounts, and flags warehouse quantity/value problems independently. Three new PostgreSQL cases pass, including unexplained GL value and offsetting warehouse errors. Account-set completeness still requires finance review; no historical warehouse GL, carrying initialization or production/release acceptance is implied. See `docs/INV-02-CARRYING-VALUES.md`.

- [~] **Migration transaction safeguards — merged with #174** — batch staging/commit rechecks and serializable rollback guard against live activity, including zero-value stock movements. Closed cutover periods refuse rollback; manual/automatic/migration journals share numbering. Thirteen new PostgreSQL overlap cases plus seven existing migration cases pass. The code merged to main in squash-merged #174; draft #173 was closed as already merged. Migration/recovery acceptance and deployment remain pending.

- [ ] **P1 — full filtered CSV exports** — add permission- and tenant-scoped server exports for paginated document catalogs, preserving active filters and stable ordering across all matching rows. Offer separate Export all matching CSV and Export page CSV actions; cover multi-page exports, totals and CSV escaping. Page export remains the current behavior.
- [ ] **P1 — bulk-payment alert digest** — above a per-company scan threshold, combine posted AR/AP payments into a bounded digest with counts, amounts and a link to the filtered payment list. Preserve per-payment deduplication across overlap/restarts and test import/retry races. Current alerts remain one email per payment.
- [ ] **P1 — visible automation run results** — persist last run, generated counts and per-template/subscription failures; show permission-scoped status/errors with document links on Recurring and Subscription screens. Explain period/item/account failures and avoid notification storms or automatic period overrides. Current failures remain in backend logs.

- [x] **Dismissible app update board** — What’s new opens for unseen release notes and can be closed or reopened from the bell; remembers each user's dismissal on the browser, with mobile and Indonesian support. Notes are bundled with the frontend version (`src/lib/appUpdates.ts`). Deployed dismissal/refresh/reopen checks passed on Windows and homelab.
- [x] **Release deployment and migration** — PR #146 merged; matching backend/web images `sha-3be13ca` deployed to Windows and homelab. Five migrations, login/session, catalogs/reports, security headers and service restart passed; ledger totals/counts are unchanged. Windows billing startup/restart verified. See `docs/DEPLOYMENT-20261008.md`.
- [x] **Recovery host preparation** — authorized installation on `haely-linux@192.168.68.102`; Docker/Compose/Buildx, PostgreSQL 16 tools and Caddy verified. Blank staging database uses its own volume and localhost-only port. Evidence: `artifacts/recovery-drill/host-setup.md`.

- [x] **Windows Docker → homelab recovery drill** — fresh consistent snapshot restored on `haely-linux`; all 93 tables / 56,383 rows match source fingerprints before QA changes. Exact deployed backend/web images, HTTPS login/company selection, existing documents, financial reports, direct-ledger/trial-balance totals, tenant isolation, view-only and locked-period rejection, test posting/compensating reversal and container restart passed. Recovered app: `https://192.168.68.102:8446`. Evidence and scope: `docs/RECOVERY-DRILL.md`.
- [ ] **P1 — extend recovery coverage** with a backup containing actual attachments and download/print verification; independently reconcile AR/AP and inventory control accounts to subledgers. This source snapshot has zero attachment/import records and no deployed file-storage directory. Recovery preserves the existing data; a balanced trial balance alone does not certify its accounting correctness. Retest a multi-company snapshot when available (this one contains one company).
- [x] **PO receipt browser journeys** — catalog and Receive goods page partial/fractional deliveries, zero-line omission, invalid-quantity prevention, remaining quantities, final closure and exact inventory/GRIR postings. Corrected mismatched PO/detail-line IDs that prevented actual form receipts. The full purchasing journey uses the receipt modal; see `e2e/purchase-receipt.spec.ts` and `docs/TESTING.md`.
- [x] **Initial partial-payment forms** — customer receipts and supplier payments expose an amount to settle, preserve saved draft allocations/discounts/fees, and apply discounts to debt without double-counting them. Browser coverage includes initial partial input, draft reload/finalization, remainder payment and void; see `e2e/payment-allocation.spec.ts` and `e2e/accounting-edge-cases.spec.ts`.
- [~] **P1 — payment posting safeguards** — payments and linked credit/debit-note posting share current-balance validation and document locks, including approval finalization. Note edits/deletion lock the note; pending notes cannot bypass approval and void notes cannot be revived. Draft edits enforce tenant-scoped party/source references. Paid/reopened status includes applied linked notes; monetary refunds do not clear source debt. Race coverage includes payment/note posting, stale approvals and simultaneous note/payment reversals. Remaining: comprehensive reversal races across other document types. See `e2e/payment-safeguards.spec.ts`, `e2e/note-payment-concurrency.spec.ts` and `e2e/note-settlement-status.spec.ts`.
- [x] **Consistent cent rounding — engineering merged ([PR #267](https://github.com/hunterich/MSM-Accounting/pull/267)).** One two-decimal, half-up rule covers journals, bills, invoices, sales-order conversion, recurring documents, POS, banking and marketplace imports/settlements. Journals must balance exactly, and partial returns, notes and PO receipts allocate cents cumulatively (a Rp6.67 line received in halves posts Rp3.34 + Rp3.33). Settlement differences of Rp0.01 now stay open for review by default. Five additive migrations, no historical recalculation. 1,777 unit and 822 PostgreSQL tests plus all four CI jobs passed. Deployment and the browser journeys below remain open.
- [ ] **P1 — complete browser journeys** for tax-inclusive penny rounding through forms (rounding rule merged in #267), multi-user approvals, POS merchandise returns with batch restocking, bank imports/reconciliation, recurring billing, payroll and assets. Backend coverage exists; see `docs/TESTING.md`.
- [ ] **P1 — production capacity validation**: posting into the large historical company, shared-item contention, concurrent marketplace duplicate/retry races, campaign-peak imports, deep pages and detail exports. October 7 isolated load/read retests passed; deployment/migration is complete, but production capacity remains unverified. See `docs/capacity-target.md`.
- [ ] **P1 — remaining deployment smoke**: Google sign-in under the deployed CSP, old-tab recovery after upgrade and POS worker scope. Security headers and ordinary authenticated browser journeys passed on both servers.
- [ ] **P1 — live billing document and finance delivery validation**: due templates, approval holds, locked-period failures and duplicate-free document catch-up after restart. Migration and Windows billing startup/restart passed, but the company currently has no recurring templates/subscriptions. Finance emails are intentionally disabled on both servers at the operator's request; provider credentials, verified sender, desired company toggles and real delivery verification remain deferred. Source and PostgreSQL/mocked-provider tests pass.
- [ ] **P2 — accounting defaults expansion**: `stockVariance`, `purchaseDiscount`, `incomeTaxExpense`, settings sub-tabs and exact posting-account regressions.
- [~] **INV-01 — release validation** — engineering changes merged in #161 (return posting/void) and #162 (opening/batch receipt coordination). Seventeen isolated PostgreSQL cases cover sorted locks, stale balances, exact restoration and missing batch-account refusal. Deployment and release smoke remain pending; Weighted Average valuation belongs to INV-02.
- [x] **ACC-02 — linked return/note eligibility (engineering, #163)** — merged in [PR #165](https://github.com/hunterich/MSM-Accounting/pull/165); all three CI jobs passed on the final commit. Both customer and supplier sides enforce matching party/source/company, refuse Draft/Void returns and serialize note application/submission with return void. Pending notes block void; rejection permits it; drafts do not reserve a return. Thirty-four PostgreSQL cases cover APIs, approval engine, refunds, both race orders and exact stock/GL rollback. No migration or historical rewrite.
- [ ] **ACC-02 — release verification** — deploy #165 only as an authorized release, rerun `scripts/audit-linked-note-returns.sql` on each production database and verify company-scoped application/approval/refund/void workflows. Local production audit on 2026-10-13 at 11:23 WIB found zero linked Draft/Pending notes and zero invalid notes; other servers and subsequent data changes remain unchecked. Merged engineering work does not certify deployment or pilot readiness.
- [ ] **ACC-02 — note-value cap policy (#164)** — finance must decide gross/net basis, price adjustments, tax/rounding and whether pending notes reserve value before any aggregate cap is implemented.
- [ ] **ACC-02 — draft-return deletion/link policy (#166)** — decide whether deletion should be blocked while financial notes are linked or require explicit unlinking with an audit record. Cover AR/AP and concurrent deletion/submission; preserve legitimate standalone notes. Non-blocking follow-up to #165.
- [x] **INV-02 — Weighted Average valuation (#170)** — the successive-sale defect (11,000 receipts → 11,466.67 COGS with zero stock) is addressed by stored carrying values and warehouse-scoped book-value consumption in merged #174. #176 fixes reversal chronology and #177 implements approved negative-stock settlement. Original receipt costs remain traceable. #171 is closed as incorporated. #263 refuses postings dated in a closed fiscal year and adds the receive-route and year-close races. No organisation uses the app yet and go-live starts from a fresh database, so there is no legacy inventory to audit or initialize (decided 2026-11-23). Release verification is tracked in OPS-03 (#187); see `docs/INV-02-ACCEPTANCE.md` and docs/TESTING.md.
- [~] **ACC-02 — full settlement and close acceptance** — #165 completes linked-note safeguards; existing tests also cover historical voids, penalties and some opening balances. AR/AP acceptance can proceed before INV-02; full inventory/month-end acceptance still depends on INV-02. Merged settlement acceptance #192 and the remaining reconciliation, migration, cutoff and browser/finance scope are listed below.

INV-02 engineering increments #174, #176 and #177 are merged. Stored lot
carrying values, monetary draws, warehouse movement costs, coordinated prospective
method changes and receipt-date shortage settlement now have passing regressions.
The final #177 head passed all three CI jobs, including 487 PostgreSQL cases;
the former negative-stock hard failure is resolved. #199, #200, #214, #215 and
#263 added the receipt-reversal, audit, month-close and fiscal-year-close coverage,
and #170 is closed. No organisation uses the app yet, so there is no legacy
inventory to audit or initialize; the historical-audit parts of the INV-02 items
above no longer apply. What remains (exact release CI, staging upgrade, backup/
restore with attachments, deployment smoke) is release work tracked in OPS-03
(#187). If data from an existing install is ever carried into go-live, run the
read-only audits on it first. See `docs/INV-02-CARRYING-VALUES.md` and
`docs/INV-02-NEGATIVE-STOCK.md`.

### ACC-02 acceptance scope and decisions

Before changing posting or close behavior, resolve these decisions explicitly:

- [x] **Control-account posting policy — finance approved 2026-10-13.** Block ordinary manual journals and direct bank categorisation to designated AR/AP controls; preserve controlled opening/migration paths. Public requests cannot gain an exemption by choosing an Opening/System source label. Cover configured and additional document control-account overrides; expose historical differences without rewriting them.
- [x] **Pending financial approvals at close — finance approved 2026-10-13.** Block close while financial documents dated inside the period await approval; approve or reject them first. Include invoices, bills, credit/debit notes, receipts/payments, returns, stock adjustments and payroll (posting date = payroll period end). Exclude orders whose approval posts no GL. No automatic redating.
- [x] **Control/close guards — engineering merged ([PR #168](https://github.com/hunterich/MSM-Accounting/pull/168)).** All three CI jobs passed on the final reviewed commit. Manual creation/editing and bank posting enforce the approved control-account policy; checklist and monthly close enforce period-scoped financial holds. Automatic and explicit invoice submission share the period lock and recheck state under row locks. Thirty-three PostgreSQL cases cover both explicit-submit/close orders; ordinary expense journals and actual opening imports remain available. No migration or historical rewrite.
- [ ] **Control/close guards — release verification.** Deploy #168 only as an authorized release, review historical direct-control differences and existing financial holds in closed months, then verify company-scoped manual/bank refusal, controlled opening entries, approval/rejection and close/reopen. Deployment and pilot acceptance remain pending. Overall ACC-02 is still partial; remaining reconciliation and acceptance are tracked in #167.
- [x] **Document offset/refund account-role validation (#169) — engineering merged in #172/#194.** Refunds, bill lines/charges, invoice charges and stock-adjustment offsets reject configured/additional AR/AP controls at validation and posting/approval. Valid ordinary accounts and historical reversal paths remain supported. #169 is closed. Historical audits, authorized release checks and finance acceptance remain pending; explain differences through #167 and do not rewrite journals automatically.

Engineering acceptance checklist after those decisions:

- [~] **Independent reconciliation per control account.** Compare dated GL postings with independently calculated customer/vendor positions, including actual invoice/bill/payment/note account overrides, opening balances, advances/unallocated payments and standalone notes. Show named differences; a combined company total must not hide differences between two control accounts. **Engineering merged in PR #191:** read-only `reports/control-reconciliation` API per AR/AP control plus an informational close-checklist item. Six PostgreSQL cases cover default/override/earlier-default controls, offsetting manual journals, discount/penalty, advances, standalone notes, void after cutoff, legacy refund/unreversed-void/control-coded lines and the actual migration opening path; subledger totals equal aging. A Reports screen, production read-only runs and finance acceptance remain.
- [x] **Penalty and discount scenarios — engineering merged ([PR #192](https://github.com/hunterich/MSM-Accounting/pull/192)).** All three CI jobs passed on the final commit. `settlement-acceptance.int.test.ts` adds eight PostgreSQL cases, each on the customer and supplier side, through the actual payment create/void and approve/reject routes. They cover cash + discount − penalty, partial then full settlement, multi-document allocation, cent rounding, rejected and failed approvals with full rollback, and a void dated after the cutoff. Each case checks fixed document status, aging, discount/penalty GL and control GL values. Fixes two defects: documents were marked Paid with 0.01 still owed, and unrounded amounts passed the submission over-allocation check. No migration and no rewrite of existing statuses. Browser/finance acceptance remains under its own item below.
- [~] **Migration opening balances — engineering merged in [PR #197](https://github.com/hunterich/MSM-Accounting/pull/197).** `migration-opening-acceptance.int.test.ts` runs a cutover through the actual migration routes (stage, reconcile, commit, rollback): an opening trial balance with customers, vendors and open invoices/bills, then later invoices, bills, receipts and payments. It checks fixed trial-balance, aging, party-balance, statement and control-GL values; the opening journal is the only control posting. Agreed 2026-10-19: a second batch carrying openings is refused while another committed batch holds openings. Re-importing the same file previously doubled GL and subledger together, unseen by reconciliation. Rollback then re-import enters once, and concurrent commits let exactly one in. The separate opening reconciliation line comes from the merged per-control reconciliation ([PR #191](https://github.com/hunterich/MSM-Accounting/pull/191)); its case commits a real migration batch, settles its opening invoice/bill and shows a duplicate customer/vendor opening seed as a named opening difference. Browser import acceptance remains, and the older CSV import route (customer/vendor `openingBalance` seeds, an opening journal dated on import) has no once-only guard and remains a follow-up.
- [ ] **Cutoff and reversal history.** Preserve an invoice/bill in earlier reports when voided after cutoff; verify statement, aging and GL before/after the reversal, Jakarta boundaries and missing legacy history warnings. Fix expected reversal memo formats in regression tests because current history uses memo matching. A structured original/reversal journal link is a separately scoped schema follow-up; no guessed historical backfill in this pass. Implementation and regression evidence merged in PR #196; authorized release and finance acceptance remain separate.
- [ ] **Approval and close races.** Test genuine approval-engine transactions and close/post overlap with PostgreSQL. Enforce the chosen pending-approval policy, exact rollback, closed-period refusal and authorized reopen behavior. Reuse existing period-close tests; do not reimplement working locks.
- [~] **Two-user settlement and close browser acceptance (#167).** Four AR/AP journeys on `codex/acc02-browser-acceptance` use actual payment forms, a distinct reviewer in the Approval Inbox, Company Setup close/reopen, a final-cent refusal and dated reversal. Fixed status, aging, per-control/GL and rollback checks are documented in `docs/ACC-02-SETTLEMENT-ACCEPTANCE.md`. Review/merge, finance and release verification remain open.
- [ ] **Browser and finance acceptance.** Complete the agreed AR/AP workflow through forms and reports; compare fixed expected values with stock-independent financial postings. Keep cash refunds separate from debt settlement and physical returns separate from financial notes. Record passing evidence, explained exceptions and deployment/pilot verification separately.

Legacy open documents covered by applied notes can be reconciled with
`npm run db:backfill-note-status` (dry run) followed by `-- --apply` after
reviewing the counts. This is a status-only backfill; operational use is still
pending. Isolated PostgreSQL tests prove dry-run safety, idempotency and tenant
scoping; AR/AP browser journeys prove note-only settlement and reopening.
See `docs/TESTING.md` for database selection and company-scoped usage.

## Legend

| Symbol | Meaning |
|--------|---------|
| `[ ]` | Not started |
| `[~]` | Partially done / exists but incomplete |
| `[x]` | Already implemented |

---

## Phase 1 — Core Gaps (Foundation)

> Goal: Fix fundamental limitations that block everything else.

### 1.1 Database Backend
- [x] Migrate from localStorage to a real database (SQLite / PostgreSQL / Supabase)
  - PostgreSQL running; 43 tables applied via `prisma db push`; API route handlers live across modules; JWT auth + middleware enabled
  - All list pages read from API via React Query hooks; all form pages write via React Query mutations
  - Remaining on Zustand: batch import (Shopee ImportInvoicesModal); print item templates
- [x] Proper CRUD with server-side validation
  - Zod validation in existing routes; all new routes have try/catch + `withCors` error responses; ~60 route handlers total
  - 10 form pages wired: CustomerForm, InvoiceForm, AR PaymentForm, VendorForm, BillForm, POForm, AP PaymentForm, InventoryForm, AdjustmentForm, EmployeeForm
- [x] User authentication (email/password login + JWT sessions + Next.js middleware protecting `/api/v1/*`; httpOnly cookie `msm_token`; seed script creates org + admin user)
- [x] Google OAuth sign-in (Google Identity credential flow on frontend + backend ID token verification via `google-auth-library`; access restricted to provisioned users in DB)
- [x] Complete API routes — all CRUD handlers for invoices, customers, AR payments, bills, vendors, purchase orders, AP payments, accounts/COA, journal entries, items, stock adjustments, bank accounts, bank transactions, employees; `lib/api-utils.ts` with `ok/err/listResponse/nextNumber` helpers; React Query v5 installed + `QueryClientProvider` wrapping app; seed expanded with 15 COA accounts, 5 customers, 4 vendors, 3 employees, 5 items, 4 invoices, 3 bills, 2 POs, 2 AR payments, 3 journal entries, 5 bank transactions, 1 stock adjustment
  - Added missing CRUD for Accounting Periods, Departments, Positions, and Warehouses
  - Added reusable API helpers for pagination, centralized handler wrapping, and soft delete
- [x] Connect frontend stores to backend API (React Query; replace 18 Zustand mock stores)
  - All 6 modules wired: Banking ✓ GL ✓ AR ✓ AP ✓ Inventory ✓ HR ✓
  - Hook files: `useBanking.js`, `useGL.js`, `useAR.js`, `useAP.js`, `useInventory.js`, `useHR.js`
  - All 13 list pages read from API; all 10 form pages with API routes write via mutations
  - Field normalization: uppercase API enums ↔ title-case UI values; Prisma Decimal coerced to Number; API-generated numbers (BILL-xxxxx, EMP-xxxxx, etc.) used as display IDs
  - All sub-modules now wired: CreditNote, DebitNote, SalesReturn, PurchaseReturn, CustomerCategories, Warehouses — API routes + React Query hooks
  - `useReturns.js` hook file: credit notes, debit notes, sales returns, purchase returns, warehouses, customer categories
  - Batch import operations (Shopee ImportInvoicesModal) and print item templates still use local Zustand stores as intermediary
- [x] Data migration tool (localStorage → DB for existing users) — `DataMigrationPanel.jsx` in Settings; migrates customers, vendors, items from localStorage Zustand stores to PostgreSQL via API batch POST

### 1.2 Print / PDF Export
- [x] Printable invoice layout (A4) — `src/components/print/InvoicePrintTemplate.jsx`
- [x] Printable bill layout (A4) — `src/components/print/BillPrintTemplate.jsx`
- [x] Printable PO layout (A4) — `src/components/print/PurchaseOrderPrintTemplate.jsx`
- [x] Export to CSV — invoices list + bills list (`src/utils/exportCsv.js`)
- [x] Company letterhead on printed documents (name, address, NPWP, phone, email, logo)
- [x] Report export to PDF
- [x] Report export to Excel / XLSX
- [x] Print preview before printing — one shared preview for sales, purchasing, reports and POS with Print, Download XLS and Download PDF; A4/A5 documents and 80 mm receipts (#305)

### 1.3 Sales Order Module
- Reference flow spec: `docs/feature-flow-costing-and-fulfillment.md`
- [x] Sales Order CRUD (list, create, edit, view) — `SalesOrderWorkbench`, `SOForm`, tabbed detail panel
- [x] Sales Order → Invoice conversion (one-click) — `convertToInvoice()` in store; button on Confirmed/Delivered SOs
- [x] Sales Order status workflow (Draft → Confirmed → Delivered → Invoiced → Closed) — status badges + transitions
- [x] Printable Sales Order layout (A4) — `SalesOrderPrintTemplate.jsx`
- [x] Delivery Note generation from Sales Order — `DeliveryNote` + `DeliveryNoteLine` models; `/api/v1/delivery-notes` route (GET/POST); `DeliveryNotes.tsx` list view with create modal; DN confirmation updates `SalesOrderItem.deliveredQty` and SO status
- [x] Partial fulfillment tracking (qty delivered vs ordered) — `deliveredQty` + `invoicedQty` on `SalesOrderItem`; SO status progresses to DELIVERED when all lines fulfilled
  - Delivery Note updates delivered qty per line and shows remaining/backorder qty
  - Sales Order status supports partial delivery state before fully delivered/closed
  - Invoice conversion supports invoicing delivered qty now and remaining qty later

### 1.4 Inventory Valuation
- Reference flow spec: `docs/feature-flow-costing-and-fulfillment.md`
- [x] FIFO costing method — `InventoryLot` model tracks cost layers; `consumeFIFO()` in `lib/inventory-costing.ts` consumes oldest lots first
- [x] Weighted Average costing method — `getWeightedAverageCost()` calculates WA across open lots
- [x] First-login / onboarding choice for company costing method — wizard in CompanySetup.tsx when `org.costingMethod` is null
- [x] Settings option to switch costing method later with confirmation flow — "Change Method" modal with effective date picker and recalculation warning
- [x] Costing method switch recalculation from effective date with audit trail of the change — `/api/v1/inventory/recalculate-costing` collapses/recreates cost layers, creates audit journal entry, updates org settings
- [x] Perpetual inventory + transactional GL posting — every transactional route posts a balanced JournalEntry inside its own `prisma.$transaction` (PR #16):
  - Invoice DRAFT→SENT: `DR AR / CR Sales / CR Output Tax` *plus* `DR COGS / CR Inventory` (per inventory line)
  - Bill POST: one JE per bill — `DR Inventory + DR Expense + DR Input Tax / CR AP` (replaces prior per-line posting; service lines now included)
  - AR Payment: `DR Bank / CR AR`; AP Payment: `DR AP / CR Bank`
  - Credit Note: `DR Sales Returns / CR AR`; Debit Note: `DR AP / CR Purchase Returns`
  - Stock Adjustment: writes `InventoryLedgerEntry` rows *plus* `DR Inventory / CR Variance` (or reverse) — perpetual ledger was unwritten before
  - Shared helper `lib/journal-posting.ts:postJournalEntry` enforces debits = credits on every post
  - Trial-balance smoke verified: `SUM(debit) − SUM(credit) = 0` across POSTED entries
- [x] Sales Returns / Purchase Returns GL posting — `lib/sales-return-posting.ts` / `lib/purchase-return-posting.ts` post inventory legs on approval; wired into both routes
- [x] Tax-amount split on Credit / Debit Notes — `taxAmount` column added; posting splits DR/CR across arTax (Output Tax) / apTax (Input Tax) on apply; forms send the computed PPN portion
- [ ] Account Defaults expansion (Accurate-style): split the flat list into 4 sub-tabs (Barang & Jasa / Perusahaan / Penjualan-Pembelian / Persediaan); add `stockVariance`, `purchaseDiscount`, `incomeTaxExpense` (`inventoryAdjustment`, `salesDiscount`, `roundingAccount`, `openingBalanceEquity` and `retainedEarnings` are mapped) (today the new postings fall back to `cogsExpense` for unmatched cases)
- [x] COGS auto-calculation on invoice line items — `calculateAndPostCOGS()` called per inventory line on DRAFT→SENT transition (CPA timing fix)
- [x] Stock valuation report — `/api/v1/inventory/valuation` route + `StockValuation.tsx` view with category/warehouse filters and Excel export

### 1.5 Bank Statement Import & Reconciliation
- [x] CSV / OFX bank statement import — `lib/bank-statement-parser.ts` auto-detects format; `/api/v1/bank-statements` POST stores BankStatement + lines
- [x] Auto-matching rules (by amount, reference, date) — `/api/v1/bank-statements/match` matches by amount (±0.01) and date (±3 days)
- [x] Manual match/unmatch interface — `PUT /api/v1/bank-statements/[lineId]` + Banking.tsx import panel with per-line match actions
- [x] Reconciliation summary report — `/api/v1/reports/banking?type=reconciliation-summary`; `BankReconciliation.tsx` view; book balance vs statement balance + matched/unmatched counts per account
- [x] Payment reconciliation against bank transactions — `/api/v1/reconciliation/payments` auto-matches AR/AP payments to bank txns; `PaymentReconciliation.tsx` with manual match UI

### 1.6 Data Import / Export
- [x] CSV import for customers, vendors, items, COA, opening balances — `CsvImportPanel.tsx` in Settings (CSV Import tab); `/api/v1/import/[entity]` route with dry-run; 7 entity types including opening journals, invoices, bills
  - [x] Opening balance fields on customer/vendor/item CSV templates (openingBalance, openingStock, openingValue)
  - [x] Opening Balance Journal import — CSV with accountCode/debit/credit, auto-validates balanced journal, creates POSTED `source=OPENING` JournalEntry
  - [x] Opening AR Invoices import — import old unpaid invoices with original dates, matched by customerName, created as POSTED
  - [x] Opening AP Bills import — import old unpaid bills with original dates, matched by vendorName, created as APPROVED
- [x] CSV export for all list views — `exportToCsv` utility added to 18+ list pages (Customers, Vendors, Payments, POs, COA, Journal Entries, Inventory, Employees, etc.)
- [~] Bulk invoice import from marketplace exports — Shopee + TikTok Shop done via the shared 6-step wizard (`ImportInvoicesModal.tsx` + multi-platform parser in `shopeeImport.ts`); Tokopedia / Lazada not started
- [x] PDF bill import — upload supplier invoice PDF → extract text → auto-match vendor + items → review → create bill (`lib/bill-imports.ts` + `/api/v1/bill-imports/` routes)
- [~] Faktur (purchase invoice) image import — OCR-based extraction from scanned faktur images to Accurate-style purchase invoice import format
  - [x] Image upload endpoint (JPEG/PNG/TIFF and additional supported formats) with type/size validation — `bill-imports` API
  - [x] OCR text extraction — Tesseract in `lib/faktur-ocr.ts`
  - [x] Indonesian faktur field parser (nomor faktur, NPWP, DPP, PPN, tanggal) — implemented; representative scanned-document accuracy validation remains
  - [~] Auto-match vendor by name in bill analysis; extracted NPWP available — verify reliable NPWP matching with real samples
  - [x] Auto-match items by SKU/description and saved vendor mappings
  - [x] Review UI with editable extracted lines before creating the bill
  - [ ] Export to Accurate-compatible Excel format (optional)
  - [ ] Batch upload support (multiple faktur images at once)

### 1.7 Financial Reporting Foundation
- [x] Reporting workspace exists with Sales and AR reports, print view, and CSV export
- [x] GL financial statements in Reports module — Trial Balance, Balance Sheet (standard + multi-period comparison), and Profit & Loss fully implemented in `src/app/api/v1/reports/gl/route.ts` and `src/views/reports/Reports.tsx`; `lib/gl-reporting.ts` migrated to TypeScript
- [x] AP aging and vendor balance reports — `/api/v1/reports/ap` with type=aging/vendor-balance/overdue-list; APAging.tsx now API-driven
- [x] Cash / bank movement reports — `/api/v1/reports/gl?type=cash-flow` with inflow/outflow per bank account
- [x] Inventory stock movement and valuation reports — `/api/v1/reports/gl?type=stock-movement` + `/api/v1/inventory/valuation`; all three new reports added to Reports.tsx

### 1.8 Operational Controls & API Hardening
- [x] Pagination on high-risk list endpoints (accounts, items, customers, vendors, employees)
- [x] Accounting period CRUD + close/lock action — monthly close/reopen with a real audit stamp; see 2.4 for the close checklist and the enforcement path (`assertPeriodOpen`)
- [x] Department and Position CRUD
- [x] Warehouse CRUD
- [x] Soft delete for master data
  - Customers, vendors, employees, and items now deactivate instead of hard deleting
  - Bank accounts, item categories, and vendor categories now also deactivate instead of hard deleting
  - SalesInvoice and Bill: `deletedAt DateTime?` added to schema; DELETE routes soft-delete; GET list routes filter `deletedAt: null`
- [x] Credit limit enforcement on invoice and sales-order creation
- [x] Validation + org-scoped FK checks for bills, purchase orders, AR payments, and AP payments
- [x] Validation + org-scoped FK checks for sales orders, stock adjustments, and bank transactions
- [x] Centralized route error-handling utility
  - `withHandler()` wrapper adopted across all route files
  - `requireOrg()` / `requireAuth()` helpers eliminate manual header checks
  - Handles `ApiError`, `AccessError`, `CreditLimitError`, and Prisma errors
  - `logAuditTx()` added for transactional audit logging
- [x] SQL injection hardening — `nextNumber()` uses hardcoded queries per table (no string interpolation)
- [x] Request body size limits — 10 MB cap in next.config.mjs
- [x] Shared monetary utilities — `lib/money.ts` (toNumber, asMoney, roundMoney) replaces duplicate definitions

---

## Phase 2 — Business Critical (Revenue Impact)

> Goal: Features required by target market (beauty clinics, pharmacies, e-commerce sellers).
> Note: POS and pharmacy/cosmetics batch-expiry are now tracked as optional add-on modules so the core accounting roadmap stays focused.

### 2.1 POS (Point of Sale) — Moved to Add-On Module
- [x] Optional browser POS add-on implemented in `src/pos` and `/api/v1/pos`.
- [x] Product/barcode flow, receipts, payment capture and shift closing; online/offline checkout browser tests exist. Hardware printing and merchandise-return drill remain to verify.

### 2.2 Batch & Expiry Tracking — Moved to Add-On Module
- [~] Batch/expiry stock and POS FEFO picking exist; full pharmacy compliance and coverage of all stock movement forms remain incomplete.
- [~] Batch-level stock/expiry APIs exist; expiry alert delivery and consistent picking across back-office movements require validation.

### 2.3 Recurring Invoices / Subscriptions
- [x] Recurring invoice templates (monthly, quarterly, annual) — `RecurringInvoices.tsx` + `/api/v1/recurring-invoices` CRUD
- [x] Automatic recurring invoice/bill generation — shared generation services, startup sweep and 15-minute schedule when `BUSINESS_AUTOMATION_ENABLED=true`; manual batch/Generate Now remains available. Active-admin attribution, approval/period guards, template locks, bounded batches and month-end clamping; deployment enablement remains above.
- [x] Subscription plans with trial period — `SubscriptionPlan` model + CRUD API; trial days configurable per plan
- [x] Subscription status lifecycle (Trialing, Active, Past Due, Cancelled, Expired) — `Subscription` model + status transitions
- [x] Pro-rata billing on cancellation — `lib/subscription.ts` calculates refund based on days remaining in period
- [x] Subscription invoice auto-generation — shared service used by the batch API and business scheduler; per-subscription atomic claims and isolated errors.
- [x] Subscriptions UI — `Subscriptions.tsx` with tab layout (Subscriptions | Plans), full CRUD, cancel with refund display

### 2.4 Multi-User & Role-Based Permissions
- [x] Security & Roles settings UI (Akses Grup) — Accurate-style module group sidebar + permission matrix
- [x] Role definitions persisted in Zustand store (Administrator, Accounting Staff, View Only)
- [x] Per-module CRUD permission matrix: Aktif / Buat / Ubah / Hapus / Lihat
- [x] Sidebar RBAC filtering — nav items hidden based on user role permissions
- [x] User ↔ Role assignment (Daftar Pengguna)
- [x] User switcher in header replaced with real auth — JWT login, real username/org displayed, Logout button
- [x] Access time & day restrictions per role (Pembatasan Akses)
- [x] User authentication — Login page, JWT httpOnly cookie (`msm_token`), `ProtectedRoute` wrapper, session persistence on refresh
- [x] Login UX refresh — modern/minimalist responsive sign-in layout aligned with current product theme tokens
- [x] Document-level permissions (invoice ownership + per-role "all" vs "own" visibility)
- [x] Audit log (who changed what, when) — `logAudit()` wired into all 38 API route handlers (POST/PUT/DELETE); `AuditLog` Prisma model; `/api/v1/audit-logs` endpoint; `AuditLogPanel.jsx` UI; `useAuditLog.js` React Query hook
- [x] Enforce RBAC on routes (redirect to /403 if user navigates directly to restricted URL) — `PermissionRoute` wrapper component; `Forbidden.jsx` page with smart fallback navigation; wired into App.jsx for all module routes
- [x] Server-side read permissions (#234) — every API `GET` needs `view` on its module; shared lookups accept view on any module whose screen reads them (`lib/authz-read-scopes.ts`); the approvals inbox is scoped to what the caller can approve or submitted; the coverage test checks each handler on its own
- [x] Master/Categories permission split — `ar_customers` ("Customers Master") + `ar_customer_categories`, `ap_vendors` ("Vendors Master") + `ap_vendor_categories` so a user can be denied the master without losing categories (and vice versa)
- [x] Per-module action flags beyond CRUD — `ModulePermission` extended with optional flags (`reprint`, `overridePrice`, `sellBelowCost`, `invoiceWithoutSO`); `MODULE_EXTRA_ACTIONS` metadata + `useExtraAction(moduleKey, action)` hook; rendered as indented sub-rows in the role editor; gates Print buttons + line-price input + invoice-without-SO save

### 2.5 Email Integration
- [x] Send invoice PDF to customer via email — `/api/v1/invoices/[id]/send-email`; updates status to SENT + audit log
- [x] Finance due reminders — scheduled once after 08:00 in the company timezone, with completed payments/discounts/applied credits deducted; customer reminders remain available through the manual endpoint. Deploy/provider verification remains open.
- [x] Finance notification settings drive automatic payment alerts, due reminders and daily digests to the saved company finance email; persistent outbox, lease/retry/provider idempotency and recipient/toggle rechecks. Implementation/migration deployed; email toggles intentionally disabled until provider setup and live delivery verification. See `docs/BUSINESS-AUTOMATION.md`.
- [x] Send PO to vendor via email — `/api/v1/purchase-orders/[id]/send-email`
- [x] Email templates (customizable) — `EmailTemplate` model + CRUD API; `EmailTemplates.tsx` in Settings; `lib/email.ts` renders templates with `{{variable}}` substitution; fallback to hardcoded HTML; 3 default templates (Invoice, Reminder, PO)

### 2.6 Vendor Categories
- [x] Vendor category CRUD (like Customer Categories)
- [x] Category-specific defaults (payment terms, GL account)
- [x] Filter vendors by category

### 2.7 Accounting Governance
- [x] Settings IA: Features / Restrictions / Approval Rules tabs (Accurate-style)
  - **Features tab** — org-wide on/off toggles for whole modules (Sales Orders, Sales Returns, Recurring, Subscriptions, Delivery Notes, Customer/Vendor Categories, Approvals, Shop Integrations, Purchase Orders, Item Categories, Fixed Assets, HR & Payroll, Tax). Disabled modules disappear from the sidebar for everyone. `useSettingsStore.features` + `SUBITEM_FEATURE_MAP` in `Sidebar.tsx`
  - **Restrictions tab** — single home for org-wide rules (`enforceLimit`, `blockSellBelowCost`, `requireSalesOrder`); moved out of Customers & Sales tab so policies don't mix with master defaults
  - **Approval Rules tab** — per-module require-approval toggles (10 modules across AR/AP/Inv/HR). server-side approval routing and finalizers enforce live document transitions; backend tests cover all three approval phases
- [x] Credit limit enforcement using outstanding AR balance + new document amount
- [x] Approval workflow for invoices / purchase orders — `ApprovalInbox.tsx`; submit/approve/reject routes for invoices + POs; `ApprovalRequest` model; `PENDING_APPROVAL` status on invoice/PO
- [x] Payment reconciliation against bank transactions — `/api/v1/reconciliation/payments` auto-match + manual match; `PaymentReconciliation.tsx`
- [x] Accounting period close checklist and reopen flow — `/close-checklist` health check drives the confirm modal; `/close` blocks on unposted journals (counted by entry DATE — `periodId` is only set when a client passes it, so the old periodId count closed straight over unposted work) and stamps `closedAt`/`closedById`; `/reopen` lifts the lock and clears the stamp, with the previous closer kept on the audit row; `/generate` backfills a fiscal year's twelve months for companies predating the bootstrap. UI in Company Setup → Accounting Periods
- [x] Fiscal-year close with a closing journal entry — `/api/v1/fiscal-year/close` posts one `CLOSING` entry dated the year end that zeroes every revenue and expense account and books the result to Retained Earnings (`lib/fiscal-year-close.ts`); requires all twelve months closed; `/reopen` deletes the entry; `FiscalYearClose` records the event with `closingEntryId @unique` as the idempotency token. Every posting path refuses a date inside a closed fiscal year, even a month with no period row or a deleted closed month, and shares the fiscal-year lock with close/reopen (#263, INV-02 #170). UI in Company Setup → Fiscal Year Close
- [x] Closed-period warning on transaction forms — `ClosedPeriodBanner` + `src/lib/periodLock.ts` mirror `assertPeriodOpen` client-side and warn while the date is being chosen, across the journal, invoice, bill, AR/AP payment, note, return, banking and inventory-adjustment forms. Advisory only — the server guard stays the gate. Also retires the journal form's hardcoded four-month period dropdown, which was validated against and then never sent
- [x] **CPA Audit Controls**: Document immutability (block edit/delete on non-DRAFT), COGS timing fix (post on SENT), BillStatus APPROVED enum, payment allocation validation
- [x] **Edit-after-post (Accurate-style)** — relaxes the blanket non-DRAFT immutability above into a period-bounded edit: an authorized user can edit a posted OPEN/SENT bill or invoice **while its accounting period is open**; the route reverses the journal (`lib/repost.ts`) and re-posts in one transaction so the GL stays in sync (bounded by `assertPeriodOpen` = the monthly-close window). Blocked when payments / returns / credit-debit notes reference the doc (→ void to change). Reuses the module `edit` permission; `AuditLog` records `{ reposted, before, after }` (who changed what). Covers non-inventory docs **and inventory bills** (reverse deletes the cost lots — throwing if the stock was already consumed — and the re-post re-books them; GL + ledger + lots reconcile). PR #62.
- [~] **Edit-after-post: inventory invoices** — new sales record exact lot draws and current posting journal IDs. Sent/Overdue corrections restore original lots and reverse only the active posting before re-posting; a later void restores only the current sale. Form/API, rollback, dependency/period and concurrency journeys are covered in `e2e/inventory-invoice-corrections.spec.ts`. Requires migration `20261009060000_invoice_lot_draws`; deployment remains pending. Historical/negative-stock movements, missing or revalued lots and weighted-average draws whose lot value differs from recorded COGS remain void-first. The form explains the Weighted Average limit; both restored and corrected sale values are checked. Voided credit notes no longer block corrections; linked returns retain their original-line restriction. Purchase returns share sorted item locking, verified against concurrent correction. Remaining: weighted-average lot/ledger valuation reconciliation and historical recovery without guessed draws.
- [~] **P1 — stock-adjustment item locking** — forward adjustments and reversals acquire sorted item locks before cost-layer reads/writes and journal numbering. Stock counts lock before reading live quantities; direct adjustment creation locks before adjustment numbering. Seven isolated PostgreSQL races cover sales, adjustments, counts, void rollback, invoice corrections and purchase returns; existing invoice-correction browser journeys remain covered. Deployment is pending. Broader inventory-writer locking and weighted-average valuation reconciliation remain separate work.
- [ ] **Edit-after-post: PO-sourced bills** — reconcile the PO `receivedQty` + GR/IR clearing on reverse/re-post (today these couple to the PO receiving state machine, so PO-sourced bills stay void-first).
- [x] **INV-01 — remaining inventory writers and reversals (engineering)** — merged #161/#162 cover return posting/voids, opening stock and batch receipts with one stock-lock order and seventeen PostgreSQL cases. Exact lot/ledger/GL assertions and one-time reversal regressions pass. Release validation remains listed separately above; Weighted Average valuation remains INV-02.
- [~] **P1 — purchase stock item locking** — direct inventory bills lock only newly written stock layers; GR/IR-only bills acquire no item locks. Goods receipts acquire sorted item locks before stock writes and journal numbering. Purchase reversals re-read balances under locks; bill corrections acquire original/replacement locks together. Goods un-receipts serialize with PO receiving and keep PO row changes before item locks. Eight PostgreSQL races cover sale/receipt/void/correction contention, GR/IR helper re-post ordering and PO rollback; deployment remains pending. Other inventory writers and Weighted Average valuation reconciliation remain separate work.
- [x] **Transaction-date restriction (Accurate "Pembatasan Tanggal Transaksi")** — Settings → Restrictions configures a window of N days before/after today, per organization, in WARN (banner, save allowed) or BLOCK (422) mode. Enforced inside `assertPeriodOpen`, so it inherits that guard's coverage of every journal-writing path; scope is journaled documents only. The override is SETTINGS/edit — the right that edits the window — rather than a new permission or a per-user list; automated paths have no actor and stay held to the window. `lib/transaction-date-policy.ts` is the single definition, read by the screen, the API and the guard alike.
- [ ] **Dedicated "edit posted transaction" permission** — edit-after-post currently reuses the module `edit` permission; optionally split posted-edit rights from draft-edit rights (Accurate Security & Roles style).
- [x] Server-side enforcement of `approvalRequirements` on supported posting/finalization paths, including recurring and subscription billing; browser multi-user approval coverage remains open above.

---

## Phase 3 — Growth Features

> Goal: Compete with mid-tier ERP systems. Unlock larger clients.

### 3.1 CRM Module
- [ ] Lead capture (manual + web form)
- [ ] Lead status pipeline (New -> Contacted -> Qualified -> Won/Lost)
- [ ] Opportunity tracking with expected value
- [ ] Kanban board view for pipeline
- [ ] Quotation / Proforma Invoice generation
- [ ] Quotation -> Sales Order conversion
- [ ] Activity log per lead (calls, emails, notes)
- [ ] Sales person assignment & commission tracking

### 3.2 HR & Payroll (Employee Master Data & Payroll Run)

Payroll follow-ups from PR #203 review (not part of its implementation):

- [ ] **Verified YTD payroll opening entry — pilot blocker for mid-year adopters.** Capture audited per-employee/year taxable gross, PPh 21 withheld, employee JHT/JP, months worked and coverage dates with duplicate/overlap guards and finance confirmation. No screen/import exists yet; December/final-pay stays blocked without complete posted history. Do not fabricate payroll history.
- [ ] **Separate payroll approval and payment.** Draft → Calculate → Review → Approve/Post should credit Salary Payable. A distinct Record payment step should debit that liability and credit selected Bank/Cash on the actual pay date, with approvals, locks and partial/retry/reversal handling. Current posting pays net salary immediately; this remains unchanged in #203.
- [ ] **Attendance date-range bulk entry.** Support selected scheduled dates, skip approved leave/holidays, preserve certified sick/half-days and review before writing. Current workflow is per-date bulk entry.
- [ ] **Variable allowance and overtime refinements.** Add explicit per-attendance allowance rules; until then variable allowances pay in full for partial months. Validate 18-hour weekly overtime across month boundaries using adjacent-month records; current enforcement only sees the run month.


Payroll accounting/dated eligibility fixes are implemented for review on `codex/payroll-correctness`; see [setup, acceptance and scope](docs/PAYROLL-CORRECTNESS.md). Historical module checkboxes below do not establish statutory or pilot readiness. Finance verification and deployment remain open.
- [x] **Employee Master Data:**
  - [x] Personal info (Name, KTP, DOB, Contact, Address)
  - [x] Employment details (Join Date, Department, Job Title, Employment Status)
  - [x] Bank details (Bank Name, Account Number, Account Holder)
  - [x] Government IDs (NPWP, BPJS Kesehatan, BPJS Ketenagakerjaan)
  - [x] Salary Structure (Basic Salary, Default Allowances, Default Deductions)
- [x] **Attendance & Leave Management:**
  - [x] Time tracking / Daily attendance (manual entry + bulk entry) — `Attendance.tsx` with calendar date strip, status filter, bulk entry modal; `/api/v1/attendance` CRUD with upsert
  - [x] Leave types (Annual, Sick, Maternity, Paternity, Unpaid, Other) — `LeaveType` model + CRUD; configurable entitlement + carry-over
  - [x] Leave balance management — `LeaveBalance` model per employee/year; auto-initialized with carry-over; `/api/v1/leave-balances` API
  - [x] Leave request workflow (submit → approve/reject) — `LeaveRequest` model; balance validation on submit; balance decrement on approve; `LeaveManagement.tsx` with 3-tab layout
- [x] **Payroll Processing & Generation:**
  - [x] Monthly batch run (generate payslips for all active employees) — `PayrollRun` + `PayrollLine` models; `/api/v1/payroll-runs/[id]/calculate` batch endpoint
  - [x] Variable component entry (Overtime hours, Allowances, Deductions per employee)
  - [x] PPh 21 Tax calculation (TER 2024 rates) — `lib/payroll-calc.ts` with full bracket tables for categories A/B/C up to 1.4B/month
  - [x] BPJS calculations (Employer vs Employee portions) — Kesehatan (1%/4%), JHT (2%/3.7%), JP (1%/2%), JKK (0.24%), JKM (0.3%) with 2024 ceilings
  - [x] Payroll Run UI — `PayrollRun.tsx` with summary cards (gross/deductions/tax/BPJS/net), employee line detail table, CSV export
  - [ ] Salary slip PDF generation
- [x] **Accounting Integration:**
  - [x] Auto-post Payroll Summary Journal Entry upon approval — `/api/v1/payroll-runs/[id]/post` creates JE (Debit Salary Expense, Credit Cash + Tax Payable + BPJS Payable)

### 3.3 Asset Management
- [x] Fixed asset register — `AssetRegister.tsx` with search, category/status filters, summary cards (total assets, cost, book value); `/api/v1/assets` CRUD with auto-generated ASSET-XXXXXX numbers
- [x] Asset categories (Furniture, Equipment, Vehicle, etc.) — `AssetCategory` model with depreciation defaults; `AssetCategories.tsx` CRUD UI
- [x] Depreciation methods (Straight Line, Declining Balance, Double Declining) — `lib/depreciation.ts` with salvage value floor; configurable per asset or category default
- [x] Automated monthly depreciation journal entries — `/api/v1/assets/depreciation/run` batch processes all ACTIVE assets; creates `AssetDepreciation` records + GL journal entries (Debit Depreciation Expense, Credit Accumulated Depreciation) to the asset category's accounts; refuses the whole run (422, nothing recorded) when an asset that depreciates that month has a missing or unusable category account, so book value never drops without a journal (#232); auto-marks FULLY_DEPRECIATED
- [x] Asset disposal / write-off — `/api/v1/assets/[id]/dispose` calculates gain/loss; creates journal entry (Debit Cash + Accum Dep, Credit Asset + Gain/Loss); `AssetDetail.tsx` disposal modal with gain/loss preview
- [x] Asset movement tracking (location, custodian, department, serial number)
- [ ] Asset maintenance schedule

### 3.4 Budget Controls
- [ ] Budget definition per GL account / cost center / department
- [ ] Budget periods (monthly, quarterly, annual)
- [ ] Budget vs Actual report
- [ ] Budget enforcement modes: Warn, Block, or Silent
- [ ] Budget variance alerts

### 3.5 E-Commerce Auto-Posting
- [~] Shop connections + per-shop settings in `useIntegrationStore.js`; Integrations.jsx manages shop list
- [~] Auto-import orders: Shopee + TikTok Shop done (shared 6-step wizard, Excel parse, item mapping, upsert by Order ID); Tokopedia / Lazada not started
- [ ] Auto-create invoices from marketplace orders
- [~] Shopee/TikTok settlement import posts mapped fees; live automatic platform ingestion and remaining marketplaces are not implemented.
- [ ] Platform wallet balance tracking
- [~] Settlement import/account mapping exists; complete platform-payout to bank reconciliation browser coverage remains.
- [ ] Sales channel dimension in reports

### 3.6 Procurement Improvements
- [~] **PO auto-close from PO date and approver reopen (DIST-01 #178)** — deadline counts from the PO date (or reopen date); staff with Purchase Orders approve can reopen a closed PO with an undelivered balance. Unit/route tests pass; PostgreSQL integration, browser check, pre-deploy `scripts/audit-po-auto-close-basis.sql` and pilot acceptance are pending.
- [ ] Request for Quotation (RFQ) to multiple suppliers
- [ ] Supplier quotation comparison (side-by-side)
- [ ] Material Request (auto from low stock)
- [ ] Landed cost allocation (freight, duty, customs)
- [ ] Supplier scorecard / performance tracking
- [ ] Purchase price history per item per vendor

### 3.7 Advanced Inventory
- [ ] Serial number tracking (per-unit)
- [ ] Item variants (size, color, weight)
- [ ] Product bundles / kits
- [ ] Multiple UOM (purchase UOM vs stock UOM vs sales UOM)
- [ ] Auto-reorder alerts with configurable min/max levels
- [x] Stock opname / physical count module with variance report — Stock Count feature: count-session document auto-seeds a worksheet by scope, two-step review, on post generates a `StockAdjustment` (book = counted) via the lot-sync engine; full count→submit→post→journal lifecycle; RBAC reuses `inv_adj`
- [ ] Multi-price tiers (wholesale, retail, VIP)
- [ ] Quality inspection on receipt

---

## Phase 4 — Advanced / Enterprise

> Goal: Full ERP capability. Multi-company, manufacturing, project management.

### ~~4.1 Manufacturing / BOM~~ — Moved to separate project (MSM Manufacturing)

> Manufacturing (BOM, work orders, production planning, MRP) will be developed as a
> standalone premium add-on that integrates with MSM Accounting via API.
> See: MSM Manufacturing (separate repo).

### 4.2 Project Management
- [ ] Project CRUD with tasks and milestones
- [ ] Task dependencies and Gantt chart view
- [ ] Timesheet tracking linked to projects
- [ ] Project-based billing
- [ ] Project cost & margin tracking
- [ ] Project templates for repeatable work

### 4.3 Multi-Company Support
- [x] Separate Chart of Accounts per company — every org bootstraps its own from the standard template (`lib/organization/bootstrap.ts`)
- [x] Company selector in UI — post-login company picker (`src/views/CompanyPicker.tsx`) plus the header switcher; each tab pins to one company via the `?org=` handshake, so two tabs can run two companies at once
- [x] Self-service company creation — "New company" on the picker and in Settings → Companies; a signed-in user with no company yet can bootstrap their first one
- [ ] Inter-company transactions
- [ ] Consolidated financial statements (Balance Sheet, P&L)
- [x] Company-specific user permissions — roles and permission matrices are per-membership, so the same login can hold different rights in each company

### 4.4 Workflow / Approval Engine
- [x] Configurable approval chains per supported document type — `lib/approval` engine.
- [x] Multi-level approval steps, quorum, rejection/finalization and concurrency backend checks.
- [x] Approval holds and document-specific finalization/status transitions.
- [ ] Email notifications on pending approvals
- [ ] Approval delegation

### 4.5 REST API
- [ ] Full REST API for all entities (customers, invoices, items, etc.)
- [ ] API key authentication
- [ ] Webhook support (on invoice created, payment received, etc.)
- [ ] API documentation (Swagger / OpenAPI)
- [ ] Third-party integration framework

### 4.6 Advanced Reporting
- [ ] Custom report builder (drag-and-drop fields)
- [ ] Scheduled report email delivery
- [ ] Dashboard with interactive charts (bar, line, pie, donut)
- [ ] Drill-down from summary to transaction level
- [ ] Multi-currency report conversion
- [ ] Comparative reporting across companies

---

## Add-On Modules

> Optional modules that extend MSM for specialized operating models without bloating the core accounting workspace.

### A1. Retail POS Add-On
- [x] Browser-based POS interface
- [x] Product search + barcode scanning
- [x] Cart with qty adjustment, discount per line
- [x] Multiple tender methods and split-tender posting — `lib/pos/tender.ts`; verify physical provider/device flows separately.
- [x] Cash change calculation
- [~] Receipt view/printing exists; real thermal-printer compatibility requires hardware validation.
- [x] POS closing / end-of-day summary
- [x] IndexedDB outbox and offline sync; browser replay and exact-once posting checks.
- [~] Company/register/warehouse and cashier attribution exist; verify the intended per-user profile workflow.

### A2. Pharmacy & Cosmetics Compliance Add-On
- [ ] Batch number field on inventory items
- [ ] Expiry date per batch
- [ ] Expiry alerts (30 / 60 / 90 day warnings)
- [ ] FEFO picking (First Expiry, First Out)
- [ ] Batch selection on invoice / PO / stock movements
- [ ] BPOM / product registration number field
- [ ] Batch-level stock report

### A3. POS Front-of-House (Kasir) — Accurate POS Parity
> Mimics the "Kasir" module group from Accurate POS. Core Outlet POS / register / shift / offline flow is already delivered (`src/pos/`, `PosRegister`/`PosShift`/`PosSale`). These are the remaining cashier-facing features, prioritized. Manufacturing group (Pekerjaan Pesanan / Bahan Baku) is explicitly **out of scope**.

**High priority**
- [x] **Tipe Penjualan (Sales Type)** — categorize each sale by channel (offline storefront vs online/e-commerce). A sales type carries: name, sales category (Umum / Online), optional service-charge rule, and tax on/off. At checkout the cashier picks a type; the system applies its price category, auto-calculates any service charge, and tags the `PosSale` so reporting can split online vs offline. Ref: [Accurate — Tipe Penjualan](https://help.accurate.id/product/accurate-pos/pengaturan-utama/kasir/tipe-penjualan/melakukan-transaksi-dengan-tipe-penjualan/)
- [x] **Modifier** — per-item add-ons / option groups (esp. for salon services and configurable products) applied in the POS cart, adjusting price and line description. Implemented cart/API pricing and modifier stock handling; backend tests exist.

**Medium priority**
- [ ] **Promo** — discount-rule engine (item / cart / time-bound promos) applied automatically or by code at checkout
- [x] **Biaya (POS service charge)** — expose invoice-level charges as POS-cart-level fees (feeds Tipe Penjualan service charge)

**Low priority**
- [ ] **Customer Display** — second-screen display mirroring the cart for the customer

---

## Phase 5 — Domain-Specific Features

> Goal: Specialized features for MSM's target verticals.

### 5.1 Beauty Clinic
- [ ] Service package bundling (multiple treatments at one price)
- [ ] Practitioner / therapist assignment on invoices
- [ ] Treatment room scheduling
- [ ] Duration tracking per service
- [ ] Client treatment history
- [ ] Appointment booking system
- [ ] Membership / loyalty points

### 5.2 Pharmacy
- [~] Batch & expiry now tracked under Add-On Modules (A2)
- [ ] Drug interaction warnings
- [ ] Prescription tracking
- [ ] Controlled substance log
- [ ] BPOM compliance fields
- [ ] Supplier return for expired stock

### 5.3 E-Commerce Seller
- [~] Marketplace integration partially covered in Phase 3.5
- [ ] Multi-channel inventory sync (stock across all platforms)
- [ ] Shipping label generation
- [ ] Return/refund automation per platform
- [ ] Marketplace performance dashboard
- [ ] Profit per SKU per channel report

---

## Technical Debt & Infrastructure

> Ongoing improvements that support all phases.

| Item | Status | Priority |
|------|--------|----------|
| Migrate to real database (Phase 1.1) | Done — PostgreSQL + Prisma; auth + API routes; core modules and credit/debit notes plus sales/purchase returns wired | Critical |
| Add TypeScript | [x] Full-stack TypeScript — all 96 frontend JS/JSX files migrated to TS/TSX; `src/types/index.ts` shared frontend interfaces created; `@types/xlsx`, `@types/jspdf`, `@types/file-saver`, `@types/pdf-parse` installed; 0 tsc errors, 88/88 tests passing | Medium |
| Unit tests for stores & utils | [x] Broad unit and real-PostgreSQL suites; current verified counts/evidence tracked in `docs/TESTING.md` | High |
| E2E tests (Playwright/Cypress) | [~] Both back-office and POS Playwright projects run in CI; representative accounting/security journeys exist; full-browser gaps listed above | Medium |
| Error boundaries & error handling | [x] ErrorBoundary component with page/widget variants; wraps App, Dashboard, and each widget | High |
| Loading states & skeleton screens | [~] `LoadingSkeleton.jsx` (`SkeletonBlock`, `TableSkeleton`) added; not yet applied to all pages | Medium |
| Mobile responsive layout | [x] Mobile top nav bar (hamburger + slide-over); sidebar hidden on mobile; dashboard widgets responsive grid; tables overflow-x-auto; filter bars flex-wrap | Medium |
| Accessibility (a11y) audit | Not started | Low |
| Virtual scrolling / lazy-load for large lists (Accurate pattern) | [~] Virtualized tables and server pagination/search deployed; catalog browser regression checks pass. Remaining custom filter combinations and detail/export limits need validation | **Critical** |
| Performance optimization (large datasets) | [~] PostgreSQL report aggregation/indexes deployed and large read/mixed-load retests passed; shared-stock/large-history posting validation pending | High |
| App language switching (English / Bahasa Indonesia) | Deferred until core workflows stabilize; no partial-language selector release | Low |
| CI/CD pipeline | [x] `.github/workflows/ci.yml` — GitHub Actions: tsc + vitest + prisma db push on every push/PR; Vercel deploy via GitHub integration | Medium |
| Backup & restore functionality | [x] In-app Backup & Restore (PR #45) — automatic twice-daily `pg_dump --format=custom`, manual "Back up now", synced-folder cloud/external destinations, guarded admin-only restore (safety backup + type-RESTORE), backup history, `node-cron` scheduler via `instrumentation.ts`, `SYSTEM_BACKUP` RBAC | High |
| API route hardening | [x] `withHandler()` + `requireOrg()`/`requireAuth()` across all routes; `@ts-nocheck` removed; duplicate utility functions consolidated; FNV-1a advisory lock hashing; body size limits | **Critical** |
| Duplicate file cleanup | [x] Removed `apiClient.js` (kept `.ts`), `useAuthStore.js` (kept `.ts`) | Medium |
| Frontend TypeScript migration | [x] Complete — 96 files converted (all views, components, utils, hooks, tests). `mockData.js` has since been deleted along with the five stores that read it, so `vite.config.js` is the only JS left | Medium |

### Language support — deferred

- [ ] While building new screens, keep user-facing text easy to translate; keep UI language separate from the organization's accounting locale and number/date formatting.
- [ ] After the core accounting workflows are stable, translate and review complete flows in **English and Bahasa Indonesia** (including forms, validation/errors, navigation, reports, and print output).
- [ ] Add the login language selector and in-app switcher only when the main workflows are translated and tested end-to-end, so users do not encounter a mixed-language interface. No Chinese translation is planned.

---

## UX Patterns — Inspired by Accurate Online

> Key design patterns observed from iris.accurate.id to adopt in MSM.

### Sidebar Navigation (Implemented v0.5.1)
- [x] 55px icon-only rail with dark navy gradient
- [x] Red hover/active indicator (#e01e2c)
- [x] Flyout sub-menu on hover for ALL sidebar items (consistent behavior)
- [x] Tooltip for label on hover
- [x] Flyout closes on sub-item click
- [x] **RBAC-based visibility** — sidebar items & sub-items filtered by user role (Accurate Akses Grup pattern)

### Access Control (Akses Grup) — Implemented v0.5.1
- [x] **Accurate-style Hak Akses UI** — split panel with module group sidebar + permission checkbox table
- [x] Module groups: Dashboard, General Ledger, AR, AP, Inventory, Banking, HR & Payroll, Integrations, Reports, Company, Settings
- [x] Permission columns: Aktif (Active/View), Buat (Create), Ubah (Edit), Hapus (Delete), Lihat (View)
- [x] Select All toggle per group
- [x] Pembatasan Akses (time & day restrictions) per role
- [x] Persisted via Zustand + localStorage (`msm-access` key)
- [x] Sidebar dynamically filters based on current user's role permissions
- [x] Route-level enforcement — auth guard (`ProtectedRoute` + API middleware) + RBAC blocking via `PermissionRoute` → `/403` redirect; the API enforces the same view/create/edit/delete permissions on every handler (#234)
- [x] Per-action enforcement in UI — `useModulePermissions(moduleKey)` hook returns `{ canCreate, canEdit, canDelete }`; all 20+ list/form pages disable Create/Edit/Delete buttons when user lacks permission

### Catalog / List View Pattern
- [x] **Virtual scrolling** — `Table.jsx` supports `@tanstack/react-virtual`, auto-activates when data > 50 rows, per-row `<table>` layout with `colgroup` sync
- [ ] **Lazy-load on scroll** — optional infinite-scroll UX remains; server-backed page navigation exists in current catalog work.
- [~] **Total record count** — implemented as table footer count bar (`RecordCount.jsx`) on all 13 list pages; not positioned next to search bar like Accurate
- [~] **Sticky column headers** — shared Table and current workspace updates support sticky headers; verify every custom catalog panel.
- [~] **Server-side filtering** — invoice and catalog API/query changes deployed and catalog browser regression tests passed; validate remaining filter combinations.
- [~] **Server-side search** — supported by current invoice/catalog pagination work; verify coverage across all lists.
- [~] **Skeleton rows** — loading components exist; consistent application across paginated lists remains to verify.
- [~] Adopt for all catalogs — shared tables and pagination components deployed; verify remaining custom panels and filter combinations.

### Tabbed Document Workspace
- [x] **Tab bar** at top for open documents (like browser tabs)
- [x] Multiple invoices/documents open simultaneously as tabs
- [x] "Data Baru" (New) tab always available for quick creation
- [x] Tab close button (x) to dismiss individual documents
- [x] Tab count indicator
- [~] Pattern implemented across 6 pages (InvoiceWorkbench, AR Payments, AP Payments, CreditNotes, DebitNotes, Customers) but NOT standardized into shared components — each page re-implements tab logic independently
- [x] Extract shared `useDocumentTabs` hook and `DocumentTabBar` component to eliminate duplication — `src/hooks/useDocumentTabs.ts` + `src/components/UI/DocumentTabBar.tsx`; InvoiceWorkbench, Payments, CreditNotes refactored

### Customizable Dashboard
- [x] Per-user widget registry — 7 widgets: Cash on Hand, Overdue Invoices, Net Cash Flow (YTD), Outstanding Bills, Recent Invoices, Recent Payments, Recent Bills
- [x] RBAC-filtered widgets — each widget gated by its module permission (`banking`, `ar_invoices`, `ap_bills`, etc.)
- [x] Edit mode — add/remove widgets, config persisted per user in Zustand + localStorage
- [ ] Drag-and-drop widget reordering
- [ ] Date range filter across all dashboard widgets

### Module Landing Page (Grid Tiles)
- [x] Removed — tile-grid landing pages for AR/AP/HR/Inventory deleted (redundant with sidebar flyout)
- [x] Replaced with direct Navigate redirects: `/ar`→`/ar/invoices`, `/ap`→`/ap/bills`, `/hr`→`/hr/employees`, `/inventory`→`/inventory/items`

---

## Feature Comparison Summary: MSM vs ERPNext

| Module | MSM | ERPNext | Gap Level |
|--------|-----|---------|-----------|
| General Ledger / COA | Yes | Yes | Low |
| Journal Entries | Yes | Yes | Low |
| Accounts Receivable | Yes | Yes | Low |
| Accounts Payable | Yes | Yes | Low |
| AR/AP Payments | Yes | Yes | Low |
| Sales/Purchase Returns | Yes | Yes | Low |
| Purchase Orders | Yes | Yes | Medium |
| Inventory (basic) | Yes | Yes | Medium |
| Banking | Yes | Yes | Medium |
| Financial Reports | Partial | Yes | Medium |
| Tax (PPN) | Yes | Yes | Low |
| E-Commerce Integration | Partial | Full | High |
| Sales Orders | Yes (CRUD + Convert to Invoice + Print) | Yes | Low |
| Delivery Notes | Yes (DN from SO, delivered qty tracking) | Yes | Low |
| Print / PDF | Yes (Invoice, Bill, PO, SO — A4 templates + CSV export) | Yes | Low |
| Inventory Valuation | Yes (FIFO/WA, cost layers, stock valuation report) | Yes (FIFO/WA/LIFO) | Low |
| Bank Statement Import | Yes (CSV/OFX, auto-match, reconciliation report) | Yes | Low |
| POS | Yes (optional add-on; online/offline checkout and shifts) | Yes | Low; hardware/return validation pending |
| CRM | No | Yes | High |
| HR & Payroll | Yes (Employee + Attendance + Leave + Payroll with PPh 21 + BPJS + GL posting) | Yes | Low |
| Asset Management | Yes (Register + Categories + Depreciation SL/DB/DDB + Disposal + GL) | Yes | Low |
| Manufacturing / BOM | Separate project (MSM Manufacturing) | Yes | N/A |
| Project Management | No | Yes | Medium |
| Multi-Company | Partial (per-company COA/roles/data, post-login company picker, self-service company creation; no inter-company transactions or consolidated statements) | Yes | Medium |
| Workflow Engine | Yes (supported document types; approval chains/finalizers) | Yes | Medium; delegation/notifications pending |
| REST API | Partial (internal Next.js API routes live for core modules; no public API key/docs yet) | Yes | Medium |
| Multi-User Auth | Yes (JWT + httpOnly session + API middleware + RBAC route enforcement + server-side view/write permission on every API handler + document-level perms + audit log) | Yes | Low |
| Faktur Import (OCR) | Partial (image upload/OCR/parse/review → bill) | N/A (Accurate feature) | Medium; batch/accuracy validation pending |
| Budget Controls | No | Yes | Medium |
| Subscriptions | Yes (Plans + Lifecycle + Pro-rata + Invoice Generation) | Yes | Low |
| Quality Management | No | Yes | Low |
| Helpdesk / Support | No | Yes | Low |
| Loan Management | No | Yes | Low |
| Website Builder | No | Yes | N/A |

---

## Historical version sequence (not the active delivery order)

```
v0.5.x — DB infrastructure done (PostgreSQL + Prisma schema applied; customizable dashboard done)
v0.6   — Print/PDF Export done (invoice/bill/PO A4 templates; CSV export on list pages)
v0.7   — Auth Foundation done + Sales Orders module done
          Login page + JWT httpOnly cookie sessions
          Next.js middleware protecting /api/v1/* routes (except /auth/*)
          Organization seed + admin user (admin@demo.com / admin123)
          ProtectedRoute — unauthenticated users redirected to /login
          Sales Order CRUD, 4-tab detail workbench, Convert to Invoice, A4 print template
          Report export to PDF & Excel, Print Preview Modal across transaction workbenches

v0.8   — Complete API Routes — all CRUD for all modules (Phase 1.1 cont.)
          AR: invoices, payments, customers (~12 routes)
          AP: bills, payments, vendors, POs (~12 routes)
          GL: journal entries, COA, periods (~8 routes)
          Inventory: items, warehouses, adjustments (~8 routes)
          Banking: accounts, transactions (~6 routes)
          HR: employees (~4 routes)
          Install React Query for async data layer.
          Backend `next build` green after Next 15 dynamic route signature updates
          Shopee bulk invoice import: 6-step wizard, Excel parser, item mapping, upsert

v0.9   — Frontend → Backend Connection (Phase 1.1 complete) ✓
          All 6 modules wired (reads + writes): Banking ✓ GL ✓ AR ✓ AP ✓ Inventory ✓ HR ✓
          Core list/form pages and return/note submodules connected to backend

v1.0   — Multi-User Auth live + all data in PostgreSQL ✓
          ↑ First production-ready release (Phase 1.1 + 2.4 complete)
          Audit log — logAudit() in all 38 API route handlers + AuditLogPanel UI
          RBAC route enforcement — PermissionRoute + Forbidden.jsx + App.jsx wiring
          Data migration tool — DataMigrationPanel in Settings (localStorage → PostgreSQL)
          Loading skeletons — SkeletonBlock + TableSkeleton components

v1.0.1 — Code Quality & Hardening
          API route migration to withHandler() + requireOrg()/requireAuth()
          Remove @ts-nocheck from all route files
          Shared lib/money.ts (toNumber, asMoney, roundMoney)
          FNV-1a advisory lock hashing + hardcoded SQL queries (no interpolation)
          Transactional audit logging (logAuditTx)
          Request body size limits (10 MB)
          Duplicate file cleanup (apiClient.js, useAuthStore.js)
          Faktur/purchase invoice image import (OCR → bill creation)

v1.1   — Inventory Valuation + Bank Statement Import (Phase 1.4, 1.5) ✓
          Costing method switch recalculation with audit trail
          Bank reconciliation summary report
          CSV export on all list pages + CSV import tool in Settings (7 entity types)

v1.2   — Recurring Invoices + Subscriptions + Email Templates (Phase 2.3, 2.5) ✓
          Recurring invoice templates (monthly/quarterly/annual) + auto-generation
          Subscription plans with trial periods + pro-rata billing + lifecycle
          Customizable email templates (invoice, payment reminder, PO)
          Approval workflow for invoices & POs (Phase 2.7)

v1.3   — CPA Audit Controls + Soft Delete (Phase 1.8) ✓
          Document immutability (only DRAFT editable/deletable)
          COGS posting on DRAFT→SENT (not at creation)
          Payment allocation validation (no over-allocation)
          Soft delete for invoices & bills (deletedAt)

v1.4   — HR & Payroll full (Phase 3.2) ✓
          Attendance tracking (daily entry, bulk import, calendar view)
          Leave management (types, requests, approval, balances)
          Payroll run (PPh 21 TER 2024, BPJS, overtime, proration)
          Payroll GL journal posting (salary expense, tax/BPJS liabilities)

v1.5   — Asset Management (Phase 3.3) ✓
          Fixed asset register + categories
          Depreciation: Straight Line, Declining Balance, Double Declining
          Asset disposal with gain/loss calculation
          Automated monthly depreciation journal entries

v1.6   — Payment Reconciliation (Phase 2.7 cont.) ✓
          Two-panel match UI (bank transactions vs AR/AP payments)
          Auto-match suggestions + manual match/unmatch

v1.7   — Batch/Expiry Tracking (Phase 2.2)
v1.8   — POS add-on implemented; hardware and cashier-return validation pending
v1.9   — CRM (Phase 3.1)
v2.0   — E-Commerce Auto-Posting + Budget Controls (Phase 3.4, 3.5)
v3.0   — Multi-Company + REST API + Workflow Engine (Phase 4)
         Manufacturing / BOM developed separately as MSM Manufacturing add-on
v4.0   — Domain-specific verticals (Phase 5)
```

---

*This roadmap is a living document. Update as features are completed or priorities change.*
