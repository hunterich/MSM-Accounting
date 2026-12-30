# Changelog — MSM Accounting Software

All notable changes to this project are documented here.
Format follows [Keep a Changelog](https://keepachangelog.com/en/1.0.0/).

---

## [Unreleased]

### Security — invoice edits accept only invoice fields (#330)
- Editing an invoice no longer passes the request body straight to the database. Only the invoice's own header fields are written; anything else in the body, including writes to linked records such as the customer or the invoice's creator, is ignored. Previously anyone with invoice edit rights could change data outside that permission. Operator action: deploy promptly.
- Edit dates may now be sent as `YYYY-MM-DD` as well as full timestamps.

### Fixed — sales invoice and sales order lifecycle (#330)
- An invoice edit can change status only from Draft to Sent (the send, which posts). A draft can no longer become Overdue or Paid, or count as an open receivable, without a journal entry.
- An invoice with a sales return (posted, draft or pending) can't be voided until the return is voided or deleted. Voiding on top of a posted return used to put the returned stock back twice and drive COGS negative.
- Sales orders follow Draft → Confirmed → Invoiced. Only confirmed orders convert to an invoice, so approval can no longer be skipped. Invoiced and awaiting-approval orders can't be edited, a cancelled order can only be reopened as a draft, and a client can no longer set Invoiced or Pending Approval directly.
- Deleting a draft invoice or voiding a posted one hands its sales order back as Confirmed, so it can be invoiced again instead of staying stuck as Invoiced.

### Added — supplier prices on purchase orders (#309)
- Purchases → **Supplier Prices**: record a price per supplier and item with an effective date; corrections are audited. A purchase order fills in the price effective on its order date (the latest one on or before it), falling back to the item's recorded cost. Prices typed by hand and prices on saved order lines are never replaced.
- Operator action: apply migration `20261203110000_supplier_prices` with the deployment. Finance should confirm that orders dated before and on an effective date pick the expected price.

### Added — warehouse pages in Inventory (#308)
- A company setting, **Multiple Warehouses**, shows two Inventory pages: Warehouses (create and edit, with optional description, contact and address) and Item per Warehouse (posted stock on hand by item and business date; stock without a warehouse shows as Unassigned). The migration adds the optional warehouse fields.

### Changed — TikTok settlement fees and Shopee payment mode (#306)
- TikTok settlement previews break fees down by category, post signed fees to their mapped accounts, check each mapped fee total against the statement and keep non-order adjustments visible for review. PPN on fees (#244) follows the sign of each fee.
- The saved Shopee payment mode now applies to new sales: **Paid** records the clearing receipt at once; **Unpaid** creates it at settlement and posts the mapped fees in the same transaction. New invoices keep the mode and shop so reconciliation can enforce them.

### Added — print previews with XLS and PDF downloads (#305)
- Sales, purchasing, reports and POS open one shared print preview with Print, Download XLS and Download PDF. Spreadsheets keep numbers numeric and identifiers with leading zeroes; paginated aging reports export the full filtered result. Documents print on A4 or A5, POS receipts at 80 mm, with row-aware PDF pages.

### Changed — confirm before discarding unsaved changes (#307)
- Closing a workspace tab or the shop settings with unsaved changes (one at a time, in bulk or at the tab limit) asks first; Keep editing preserves the draft and Discard removes it from tab history. The browser warns before leaving while changes are pending.

### Fixed — migration wizard rejects malformed amounts (#304, toward #167)
- Amounts are read strictly in Indonesian format (`1.234,56`): text such as `12oops` or `1.2.3` is rejected with a visible error instead of being staged as 12 or 0, numeric spreadsheet cells are kept as they are, and a blank required opening amount is refused. Downloaded template headers (e.g. `accountCode`) now map automatically. Text in English decimal format (`1234.56`) is reported as invalid rather than guessed.

### Security — five of the nine moderate dependency advisories cleared (#303)
- `next` 15.5.28 → 15.5.29 ([GHSA-7qx7-33qx-rqx2](https://github.com/advisories/GHSA-7qx7-33qx-rqx2), [GHSA-f3mh-rxg3-f5g2](https://github.com/advisories/GHSA-f3mh-rxg3-f5g2), [GHSA-pc58-hwjq-p385](https://github.com/advisories/GHSA-pc58-hwjq-p385)). Exposure was low: the API does not use `next/image` and the middleware runs on the Node.js runtime, not Edge.
- `google-auth-library` 10.6.1 → 10.9.1 brings `gaxios` 7.3.1, which no longer depends on `rimraf`. That removes the flagged `rimraf` → `glob` 10 → `minimatch` 9 chain (30 packages fewer in the lockfile).
- Indirect `terser` 5.48.0 → 5.51.4 ([GHSA-6jpm-p5cq-9q44](https://github.com/advisories/GHSA-6jpm-p5cq-9q44)).
- `npm audit` now reports 4 moderate entries, all in the PWA build tooling (`vite-plugin-pwa` → `workbox-build` → `glob` 11 / `minimatch` 10). They run only at build time, and the latest `workbox-build` (7.4.1) still requires `glob` 11, which has no patched release. No application code changes.

### Added — encrypted, monitored backups with an offsite copy (#285, toward #250)
- Backups are encrypted before they reach disk (OpenSSL CMS, AES-256-GCM, RSA-OAEP to a fingerprint-pinned public certificate; the private recovery key never lives on the server). A platform admin can choose **Linux M8 (SFTP)** or **offsite S3** in Settings → Backup & Restore once an operator provisions it; **Test destination** sends only a synthetic encrypted sample and verifies the remote copy (SHA-256 readback or object size).
- In production a verified remote copy is required; the app warns after 24 hours without a successful backup, and monitoring can alert on failures, missed runs and low disk space. See `docs/BACKUP-OPERATIONS.md`.
- Operator action: do not deploy until the updated Compose configuration, the migration, an approved destination, recovery-key custody and alert routing are ready. #250 stays open for deployment and restore acceptance.

### Changed — marketplace order imports (#288, #289; completes #245)
- Unsupported platforms are blocked (#288): shop creation offers only Shopee and TikTok, an existing shop's platform is read-only, and parsing, review and posting refuse unsupported shops and exports from the other platform.
- Large files are reviewed in requests of up to 100 orders and posted in sequential batches of up to 50 (#289). Each batch is checked against the shop and tax settings shown in the review, and posting stops if they changed. If a response is lost, reviewing again recognises the posted orders, so nothing is duplicated.

### Fixed — migration wizard keeps rejected rows visible (#299, toward #167)
- When an upload has rejected rows, the wizard stays on the preview, shows the accepted count and each error, and asks for the complete corrected file before moving on. A failed or lost staging response counts as unconfirmed, because the server may already have saved part of the file.

### Security — invoice email respects invoice access (#296); common passwords refused (#298)
- Emailing an invoice now applies the user's own-or-all invoice access before finalizing or sending, so a user limited to their own invoices cannot email (or finalize) another user's.
- New passwords on a short local list of common choices (e.g. `password123`, `qwerty123`) are refused, including case and surrounding-space variants. Existing passwords are unaffected. Partial progress on #237.

### Tests — shop VAT settings journey (#293)
- A browser journey changes a shop's VAT treatment through the settings screen, confirms it persists, that wallet and fee/note mappings are preserved, that only future import reviews change, and that editing settings posts nothing.

### Added — gross profit on the profit and loss statement (#241)
- The P&L now reads: Revenue (net of returns and discounts) − Cost of Goods Sold = **Gross Profit**; − Operating Expenses = **Operating Profit**; + Other Income − Other Expenses = **Net Profit**. The comparison report adds gross profit, and the CSV export carries the new subtotals.
- No setup needed. An account's report group decides its line when it names one ("Harga Pokok Penjualan", "Pendapatan Lain-lain", "Beban Lain-lain", or an explicit operating group). Otherwise the accounts the app already posts to decide it: cost of goods sold, inventory variance and purchase return variance, and every item's COGS account, are COGS; late fees, purchase discounts and gains on asset disposal are other income; losses on asset disposal are other expenses. Nothing is guessed from "the first account of a type".
- Totals that other screens rely on (total revenue, total expense, net income, and so the balance sheet and year-end close) are unchanged. The dashboard's COGS figure now uses the same rules.

### Added — PPN on marketplace fees can be claimed as input tax (#244)
- New shop setting under settlement fee accounts: **Platform fees include PPN**, with an input tax (PPN Masukan) account and the effective rate in the fee (default 11, for 12% PPN on DPP 11/12). It is off by default, so existing shops post exactly as before.
- When on, each PPN-bearing fee in a settlement (commission, service/affiliate, order processing, transaction, campaign, Growth Xtra, free-shipping Xtra and other platform fees) posts its net amount to the fee account and the PPN (fee × rate ÷ (100 + rate), rounded per fee) to input tax. Discounts, vouchers, shipping, withholding tax and refunds are not split. The wallet still releases exactly the statement amount.
- A settlement is refused, with nothing posted, if the setting is on without an active, postable asset account for input tax.
- Not yet covered: recording the platform's monthly tax invoice number and reconciling it to the PPN posted.

### Security — critical and high dependency advisories cleared (#295)
- `react-router-dom` / `react-router` 7.18.4 → 7.18.5 (high: [GHSA-2rq8-3rm6-2w8f](https://github.com/advisories/GHSA-2rq8-3rm6-2w8f), [GHSA-qhgm-jj2j-75wj](https://github.com/advisories/GHSA-qhgm-jj2j-75wj)) and the indirect `cross-spawn` 7.0.6 → 7.1.2 (critical, Windows only: [GHSA-ghv9-86vm-4v8m](https://github.com/advisories/GHSA-ghv9-86vm-4v8m)). Both stay within their current major versions; no application code changes.
- `npm audit --audit-level=high` passes again, so the CI dependency audit is green. The nine moderate findings (Next.js, the Google sign-in chain, the PWA build tooling, terser) remain visible as warnings and are tracked in SEC-06; several need major upgrades.

### Fixed — purchase returns post when saved from the form, and the clearing account reconciles with debit notes (#220)
- **Returns saved with "Save & Create Debit Note" now post.** The form saves them as *Pending Debit Note*, and only *Approved* returns used to post, so returned stock stayed on the books and each debit note credited the clearing account with nothing to offset it. Sales returns already posted on both statuses; purchase returns now match.
- **A purchase return is booked at the agreed supplier value.** The return debits `1-1500 Purchase Returns Clearing` with the net amount the supplier will credit (from the bill price, before PPN), credits inventory at the stock's carrying cost, and posts the difference to a new *Purchase Return Cost Difference* account (default `5-1900 Inventory Variance`, changeable in Settings). The debit note credits clearing with the same net amount and reverses the PPN, so clearing is zero once the supplier credits the agreed value; any balance is the credit still owed.
- **Non-stock return lines** (services, expenses) now credit the account their bill line was charged to, instead of leaving a credit in clearing. Returning a line bought as a fixed asset is refused; record its disposal instead.
- **No guessing for the clearing and variance accounts.** The clearing role dropped keywords that also match unrelated accounts and no longer falls back to the first asset or expense account (it once resolved to Cash and Bank); posting stops with a clear message instead. When the supplier credit equals the stock cost no variance account is needed.
- Voiding a return reverses the whole entry, variance included, and stays blocked while an applied debit note exists. Posted journals are not changed.
- A credit or debit note can no longer be applied or submitted while its linked return is still awaiting approval: the return has not posted yet, so the note would credit the returns account with nothing to offset it. A draft note can still be prepared.
- A purchase return's chosen returns account must be an active, postable account of the same company when it posts. Returning a line bought as a fixed asset is refused at any price, including zero.
- Not covered: a debit note with no linked return (for example a price allowance) still credits the account chosen on the note, which defaults to clearing. Choose the right account on those notes until an allowance default is agreed. Returns already saved as *Pending Debit Note* before this change were never posted; review them if any exist.

### Security — a production server starts empty: no demo company or data (SEC-05)
- With `NODE_ENV=production` (always set in the backend Docker image) `npm run db:seed` now applies the raw indexes and creates only the first administrator from `SEED_ADMIN_EMAIL` (optional `SEED_ADMIN_NAME`), with a one-time password printed once or `SEED_ADMIN_PASSWORD` (published demo passwords refused), and a forced change at first sign-in. That person creates the company in the app, which writes the standard chart of accounts and roles. Before, the production seed created the demo company with its customers, vendors, items, postings and demo logins.
- Existing users are never changed; on an empty database without `SEED_ADMIN_EMAIL` the seed stops with instructions. Existing installs keep their data: the seed no longer touches the demo company there.
- `SEED_DEMO_DATA=true` loads the demo company on a production image anyway, for throwaway benchmark or demo installs only. `scripts/performance-setup.ps1` and `scripts/ram-test-setup.ps1` now pass it, with `ALLOW_DEMO_PASSWORDS=true` on the seed and backend; since #277 they could no longer sign in with the demo password.
- Development and the browser-test database keep the demo seed unchanged. `deploy/README.md` and `README.md` describe the new first sign-in.
- Verified against PostgreSQL: empty database without and with `SEED_ADMIN_EMAIL` (0 companies, customers and journals), re-run (password unchanged), demo password refused, the benchmark opt-in and the development seed (demo company, 6 customers, 4 vendors, 5 items).

### Security — hardening batch (SEC-07)
- **Signing out ends the session on the server.** Tokens now carry an id; sign-out records it until the token's expiry, and the middleware, `/auth/me` and `/auth/refresh` refuse it. Other sessions of the same user stay signed in. Tokens issued before this change have no id and simply expire (at most 8 hours). Requires migration `20261130100000_revoked_sessions` (new table, no data change).
- **Unexpected server errors no longer show internals.** Database client errors and programming errors (TypeError and similar) return "Something went wrong on the server" with a short reference, and the full error is logged under it. Deliberate messages from posting and import logic are still shown. Applied to the shared handler and the 30 routes that formatted their own 500 responses; email-sending routes still report the provider's error.
- **Upload limits:** bank statements 5 MB and supplier bills 10 MB, checked against the declared size before the form is parsed and against the file itself (413). The `next.config.mjs` comment that implied a 10 MB API limit is corrected: that setting covers Server Actions only.
- **Email escaping:** values inserted into email templates (customer, vendor and company names, numbers, dates) are HTML-escaped, as are all values in the built-in invoice, reminder and purchase order emails, including the purchase order's personal note, which was inserted raw. The template preview renders inside an empty sandboxed frame instead of the page.
- **Sign-in email is case-insensitive:** `Budi@company.com` now finds `budi@company.com` (exact lowercase match first, then a case-insensitive match for older mixed-case rows), for password and Google sign-in.
- **Unknown emails take as long as wrong passwords:** sign-in runs the same password check against a decoy when there is no account, so response time does not reveal which emails exist.
- New tests: sign-out revocation against PostgreSQL (refused everywhere, other sessions unaffected, expired rows pruned), unit tests for logout, error masking, upload limits, email escaping and the sign-in lookup and timing.

### Fixed — sales returns and discounts reduce revenue instead of appearing as expenses (#220)
- New companies post sales returns and credit notes to `4-1100 Sales Returns`, and customer payment discounts to `4-1200 Sales Discount`. Both are contra-revenue accounts (revenue type, credit normal side), so the P&L revenue section shows net sales: sales revenue less returns and discounts. The standard chart no longer creates `5-2000 Sales Returns` or `5-3000 Sales Discount Expense`.
- The return and discount roles never guess any more. They used to fall back to the first expense account (in the test chart, Cost of Goods Sold) and matched loose keywords such as "allowance", "beban administrasi" and "discount", which also match purchase-return, admin-expense and purchase-discount accounts. With no matching account, posting now stops with a clear error.
- Existing companies keep their current accounts: an expense-type returns or discount account still resolves, and any account set in Settings is used as before. When both a revenue-type and an expense-type match exist, the revenue one is preferred. Posted journals are not changed.
- The sales return, credit note and customer payment forms now offer revenue-type accounts for the return and discount fields (they were limited to expense accounts).
- `npm run db:backfill-accounts` now lists, in its dry run, every role whose account would change once the missing standard accounts are added (for example `arReturn: 5-2000 Sales Returns -> 4-1100 Sales Returns`), so the switch can be reviewed or pinned in Settings before `--apply`.
- Purchase-return clearing (the second half of #220) is not part of this change.

### Added — review gate for AI-written changes (SEC-08)
- Every pull request now gets a plain-language review comment for the owner: verdict, what changes in business terms, risks, whether the finance reviewer must sign off, and steps before merging, with technical notes collapsed (`.github/workflows/claude-review.yml`, using `anthropics/claude-code-action@v1`). It is advisory, never a required check, and skips with a notice until a repository admin adds the `ANTHROPIC_API_KEY` or `CLAUDE_CODE_OAUTH_TOKEN` secret. It runs only for authors with write access, refuses bots and skips forks; it can read and comment, not push, approve or merge.
- New pull request template: plain-language summary, "does this touch money" (finance sign-off when yes), steps after merging, and how it was tested.
- New `docs/REVIEW-PROCESS.md`: how to turn on the `main` branch ruleset (required unit, integration and browser checks; branches up to date before merging, so two pull requests cannot reach `main` untested together as #278 and #279 did; no bypass, no force pushes), how to add the review secret, and the owner's merge checklist.
- No application code change. Branch protection itself is a GitHub setting and still has to be turned on by a repository admin.

### Security — weak session secrets are refused in production (SEC-02)
- In production the backend refuses to start, and refuses sign-in and session checks, when `JWT_SECRET` is an example value from the env templates, contains a placeholder marker, is shorter than 32 characters or is too repetitive. Before, any non-empty value was accepted, and whoever knew it could sign a session for any user. Development and tests still accept any non-empty value.
- `deploy/.env.example` now generates the secret with a cryptographic random generator (`openssl rand -base64 48`, or `RandomNumberGenerator` in PowerShell); the previous PowerShell one-liner used `Get-Random`, which is not suitable for secrets.
- Operator action: a server whose secret fails the check will not start after upgrading. Set a new secret; everyone signs in again.
- Verified with a production build and `next start`: the example value and a 22-character secret stop startup with the message above and every request fails; a generated secret serves sign-in normally.

### Fixed — asset disposal can no longer post an unbalanced or misdirected journal (SEC-04)
- Disposals post through the shared balanced-journal helper and refuse (422, nothing posted, asset unchanged) when the asset's stored book value does not equal cost less accumulated depreciation. Before, the gain/loss was computed from the stored book value and the journal was saved even when debits ≠ credits.
- The gain/loss account is no longer guessed from names such as "pendapatan lain" / "beban lain". New account defaults **Gain on Asset Disposal** and **Loss on Asset Disposal** (Settings → Accounts) resolve to standard-chart accounts `4-9300` / `5-9100`, a specific disposal account name, or the account chosen in Settings, and never to an arbitrary first account. The fixed-asset and accumulated-depreciation accounts come only from the asset category and must be active, postable Asset accounts. Every missing account is named in one refusal.
- The asset category form now also offers the **Fixed-asset account** (Asset accounts only), beside the depreciation accounts added for #232. Disposal and asset purchases from bills require it, and it could previously be set only through the API.
- New companies get `4-9300 Gain on Asset Disposal` and `5-9100 Loss on Asset Disposal`. Existing companies: run `npm run db:backfill-accounts -- --apply`, or choose accounts in Settings, before disposing of an asset at a gain or loss. No migration.
- New PostgreSQL cases cover the inconsistent book value, a chart with only "Pendapatan Lain-lain", and a Settings-chosen account; all three fail against the previous route. The disposal and disposal-concurrency tests now use real fixed-asset accounts (they had used an Expense account as accumulated depreciation, which the route now refuses). Full local PostgreSQL suite: 837 of 837 passed.


### Added — independent code health and security audit (docs only)
- New `docs/AUDIT-2026-11-26.md`: a plain-language review of login, permissions, company separation, accounting integrity, deployment defaults and the development process, graded against an internal-team, pre-production deployment.
- Before go-live: the setup script's demo administrator (`admin@demo.com` / `admin123`), which every re-run resets and re-enables (SEC-01); `JWT_SECRET` strength is not enforced (SEC-02); the repository is public (SEC-03, owner decision). No secrets were found in the git history.
- Medium: asset disposal writes its journal without the central balance check and picks gain/loss accounts by account name (SEC-04); demo customers, vendors and items are seeded into the real company (SEC-05); six moderate dependency advisories (SEC-06). Low-severity hardening is grouped as SEC-07; the review-process recommendation is SEC-08. All are tracked in ROADMAP.md.
- SEC-01 was fixed in parallel by the #236/#252 entry below; SEC-05 (demo company and data on a production server) remains open.
- Verified locally: 1,728 of 1,728 unit tests passed; five spreadsheet-dependent test files could not load because the audit environment blocks the SheetJS download. PostgreSQL integration and browser suites were not run locally; CI passed them on recent `main` merges. No code, schema or stored-data change.

### Fixed — depreciation account settings
- Asset categories now let users choose the depreciation expense and accumulated depreciation accounts used by the depreciation run. Only active, postable accounts of the appropriate type are offered, and existing unavailable selections remain visible until corrected.
- Saving a category now keeps the form open and shows the error if the request fails. No migration or historical posting change.

### Fixed — seeded default passwords and the demo login on the sign-in page (#236, #252)
- Re-running `npm run db:seed` no longer resets the demo admin and cashier passwords, reactivates them or restores their roles. The seed only creates these accounts when they do not exist.
- In production (`NODE_ENV=production`) the seed creates new demo accounts with a random one-time password printed once (or `SEED_ADMIN_PASSWORD` / `SEED_CASHIER_PASSWORD`), and requires a change at first sign-in.
- In production, signing in with a published demo password (`admin123`, `cashier123`) forces a password change before anything else is reachable, which covers existing installs. These passwords can no longer be chosen as a new password. `ALLOW_DEMO_PASSWORDS=true` keeps the old behaviour for throwaway benchmark or demo installs.
- The sign-in page no longer pre-fills or prints the demo login on live deployments; it appears only in development or in a build made with `VITE_DEMO_LOGIN=true`.

### Fixed — password resets and session invalidation (#235)
- Only a company administrator can reset another user's password. Resets are refused for accounts with memberships in another company, including inactive memberships; shared-account recovery needs a separate secure process.
- Password changes and resets invalidate existing sessions, including session refresh. A user changing their own password receives a new session; all users must sign in again when this change is first deployed.
- Password changes and their audit records are saved together. No schema migration is required.

### Fixed — one cent-rounding rule across accounting workflows ([PR #267](https://github.com/hunterich/MSM-Accounting/pull/267))
- Journals, vendor bills, sales invoices, sales-order conversion, recurring invoices/bills and POS now round money to two decimals, half up, using one shared rule (`lib/money-decimal.ts`). Previews, saved documents and GL postings use the same totals, so a form no longer shows Rp6.66 while the ledger posts Rp6.67.
- Journals must balance exactly at the saved two-decimal amounts. The old half-cent tolerance is removed.
- PPN: sales invoices round PPN once on the document tax base, and only the taxable share of a document discount reduces that base. Bills round PPN per line or charge. Bill totals are now calculated on the server from the lines and charges; finalized bill imports keep the supplier's totals.
- Partial documents no longer lose or gain a cent. Partial sales and purchase returns, credit and debit notes, and partial PO receipts are each valued as their cumulative share less what earlier documents already recorded. Example: a Rp6.67 PO line received in two halves saves Rp3.34 and Rp3.33, records Rp6.67 in inventory, and clears GR/IR when both bills post. A voided return or receipt leaves no stranded cent.
- Banking: bank transactions save their cash amount (base + PPN). Statement matching and payment reconciliation compare that exact signed amount (Rp40.51 no longer matches Rp40.52). Older transactions fall back to their journal's cash leg.
- Marketplace: imports use the seller-side line amounts, rounded per line before invoice totals and PPN. Shopee/TikTok settlements compare the payout with the saved invoice, the original wallet receipt, mapped fees and linked refunds at their posted values. **Behaviour change:** any unexplained difference, including Rp0.01, now leaves the payout open for review by default. The older adjustment-account fallback needs an explicit `requireMappedCharges: false`. Settlement is also refused when the invoice, its marketplace receipt and the allocation disagree.
- Follow-up ([PR #268](https://github.com/hunterich/MSM-Accounting/pull/268)): a purchase return at the billed price now uses the saved bill line, carrying its discount and allocated PPN through the final returned quantity, so the return and debit note match the bill (the second half of a Rp6.67 receipt returns Rp3.33). Editing only the notes on a posted invoice keeps its imported line amounts, journals and stock movements; an actual price change still recalculates and reposts.
- Reports and period close: dashboard sales and the accounting-period/fiscal-year lock compare dates as UTC timestamps, so results no longer depend on the PostgreSQL session time zone. Jakarta accounting dates are unchanged.
- Requires five migrations, all additive: `20261123100000_recurring_line_tax_treatment`, `20261123110000_sales_return_line_tax_amount`, `20261123120000_purchase_return_line_tax_amount`, `20261123130000_bank_transaction_cash_amount`, `20261123140000_po_receipt_amounts`. They add nullable columns plus `InventoryLot.poReceipt` (default false). No historical amount is recalculated.
- Evidence: 1,777 unit tests and 822 PostgreSQL 16 integration tests passed on a fresh database (39 migrations, including backup restore), plus type-checks; all four CI jobs passed on the merged head. Browser journeys for penny rounding through every form remain open (see ROADMAP).

### Fixed — depreciation run could lower book value without posting a journal (#232)
- The depreciation run now posts every asset to its category's depreciation expense and accumulated depreciation accounts, and always writes the journal. Accounts are no longer guessed from account names.
- If any asset that depreciates in the run has a missing, inactive, non-postable or wrong-type account, the whole run is refused (422) and nothing is recorded; the message names each asset, its category and the account to fix. Assets with nothing to depreciate that month do not block the run.
- Companies whose asset categories have no depreciation accounts must set them before running depreciation. No migration or stored-data change. Integration tests and browser not run locally.

### Security — read endpoints now enforce the role's view permission (#234)
- Every `GET` under `/api/v1` now needs `view` on its module, the same module its create/edit/delete already use. Before, most reads only checked that the caller belonged to the company, so any member could call the API directly and read invoices, journals, bank transactions and payroll compensation (`GET /employees/{id}`), whatever their role allowed in the screens.
- Records that many screens share (accounts, customers, vendors, items, item categories, warehouses, bank accounts, accounting periods, and invoices/bills listed by payment and return screens) can be read with `view` on any module whose screen reads them. Each list, and the screens behind it, is in `lib/authz-read-scopes.ts`. `DASHBOARD` alone unlocks none of them.
- The approvals inbox lists only requests for document types the caller can approve, plus requests they submitted; administrators see all. Bank payment matching needs BANKING view. The period-close checklist and fiscal-year close preview need SETTINGS or COMPANY view. The next-SKU counter needs Items create.
- Behaviour change: subscriptions and subscription plans now need SETTINGS view, the same as their writes, so an AR user without SETTINGS gets an error on the Recurring Billing → Subscriptions tab. Departments and positions are readable with HR Employees or HR Attendance view. The built-in POS Operator and Cashier roles still load every screen they could before.
- The permission coverage test now checks each exported handler on its own, so a guarded `PUT` no longer hides an unguarded `GET` in the same file. Open handlers (sign-in, own password, company creation, company profile) are listed with a reason. New PostgreSQL tests cover the 403 on `GET /employees/{id}` without HR Employees view, journals, invoices, the account picker and approvals scoping.
- No migration or stored-data change. Custom roles that relied on reading data without a view right need that right added.

### Fixed — postings dated in a closed fiscal year (INV-02 #170)
- Every posting path now refuses a date inside a closed fiscal year, even where that month has no accounting-period row. Before, a year could be closed while some months had no row (later years only get rows when generated), or a closed month without linked manual journals could be deleted afterwards. Sales, receipts and stock adjustments dated in that month were then posted after the closing entry, leaving it stale and retained earnings wrong. The check shares the fiscal-year lock with year close and reopen, so a posting in flight makes the close wait and is included, and a posting that arrives during the close waits and is refused. Reopening the year lifts the refusal.
- New PostgreSQL acceptance cases (`inventory-route-year-close-acceptance.int.test.ts`): the real HTTP PO receive route against a held sale, a FIFO-to-WA switch and a month close, plus three concurrent receives of one PO line; and sales and stock adjustments against a fiscal-year close in both orders, including a year with no period rows and a deleted closed month.
- No migration or stored-data change. Not run against PostgreSQL locally; CI runs the integration suite.

### Fixed — an account with postings could become a header and vanish from the statements (#228)
- An account that already has posted journal lines can no longer be switched to Group / Header; the posting mode is now locked like type, normal side and parent, in the API and in the Chart of Accounts form. A header that already carries postings can still be made postable again.
- Trial Balance, Balance Sheet, P&L, Cash Flow Statement and the dashboard P&L now read every account that has posted lines, whatever its posting flag, so existing headers with postings get their balances back. Headers without lines still do not appear.
- Trial Balance and Balance Sheet (including the comparison view) show a red warning with the difference when debits ≠ credits or assets ≠ liabilities + equity.
- No posting, migration or stored-data change. Not verified in a browser.

### Fixed — Stock Movement opening balance and Sales by Type dates (#239)
- Stock Movement now shows one row per item: opening quantity and value before the start date, quantity in and out, and closing quantity and value. Before this, the running balance started from zero, and the API returned ledger lines that the Reports screen could not display. Totals are summed in the database, so the report no longer loads the whole stock ledger into memory. A new warehouse filter also applies to the opening balance. The closing quantity and value equal Stock Valuation as of the end date, and the company-wide closing value equals the GL inventory account.
- Sales by Type now uses Jakarta business-day boundaries like every other report, instead of server-local midnight. It returns 400 for an invalid date or a start date after the end date. Its permission and screen location are unchanged.
- Sales History's silent 500-invoice cut (part 1 of #239) is fixed by the #240 entry below, which stops with a "narrow the date range" message instead of truncating.
- No posting, migration or stored-data change.

### Fixed — sales reports share one basis and reconcile to the P&L (#240)
- All sales reports (Sales by Customer, Monthly chart, Share by customer, Sales by Item, Item × Customer, Share by item, Sales History) now use amounts excluding PPN. Gross is invoices after invoice discounts; returns are applied credit notes; net is gross less returns, each on its own date, with known voids reversed on their void date. The report header and CSV export state this basis.
- Item reports group by master item (SKU), not the free-text line description, and show sold, returned and net quantity. Lines with no item are combined into one "No item" row. Invoice charges and credit notes that cannot be tied to return lines appear as separate unallocated rows, so every report totals to the same net sales.
- PostgreSQL test: selling 4 units for 600,000 + PPN and returning 1 shows 4 sold, 1 returned, 3 net and net sales of 450,000, equal to P&L revenue less the sales returns account. Returns still post to an Expense-type account (#220); the reports do not change P&L posting.

### Fixed — stock adjustment offset accounts
- New stock adjustments post lot-derived differences to the chosen line accounts; older adjustments and stock counts retain variance-default posting. Existing journals and costing are unchanged.

### Changed — purchase order auto-close counts from the PO date; approvers can reopen (DIST-01 #178)
- Auto-close now counts the configured days from the PO date instead of the expected delivery date, so orders without an expected date also close. The company default stays a Purchase setting (off, 30 days unless changed); the distributor pilot sets on, 7 days for its company.
- New `POST /api/v1/purchase-orders/[id]/reopen` and a Reopen button on closed POs, limited to staff with the Purchase Orders approve right. A reopened PO returns to Approved or Partially received, clears its auto-close mark, records `reopenedAt` and an audit entry, and its auto-close (if on) restarts from the reopen date in the company timezone. Fully received, cancelled or open orders are refused.
- Requires migration `20261113120000_purchase_order_reopen` (nullable column). Open orders with auto-close on get a new deadline: run the read-only `scripts/audit-po-auto-close-basis.sql` on each database before deploying, because orders whose PO-date deadline has passed close on the first 15-minute check. Not yet verified against PostgreSQL or in a browser.

### Added — AR/AP control reconciliation reports (ACC-02)
- Expose the existing independent per-control reconciliation through Receivables and Payables report cards, with cutoff filters, named issues, component balances and complete CSV/PDF output. Opposing differences remain flagged even when company totals agree; failed refreshes cannot export stale results. No posting or close-policy change.
- Explicitly register the jsPDF table plugin so report PDF exports work in the ESM browser build. Actual AR/AP download regressions reproduce the previous failure.
- Fixed examples and acceptance limits: [Control reports](docs/ACC-02-CONTROL-REPORTS.md).

### Fixed — payroll review regressions
- A posted FINAL run no longer blocks REGULAR salary for continuing employees. Recalculation skips already-paid salaries while retaining duplicate, stale-basis and frozen-run guards.
- Approved maternity, paternity and sick leave are paid; OTHER leave has explicit paid/unpaid setup. Snapshots retain paid/sick/leave counts and classifications. Add read-only employee pre-check lists for January PTKP and legacy inactive end dates. December/final-pay for mid-year adopters remains a documented pilot blocker pending verified YTD entry support.
- Restore original formatting in unchanged payroll-adjacent blocks for review. Document full variable allowances, single-date attendance entry and cross-month overtime limits; track separate salary-payable/payment posting in ROADMAP.

### Fixed — payroll accounting and dated Indonesian payroll rules
- Employee deductions credit their mapped receivable/payable; cash decreases only by net pay. Required salary, PPh 21, BPJS and cash accounts fail clearly when missing; posting and approval refuse AR/AP controls and stale calculations atomically.
- Correct monthly TER gross, paid annual/certified sick leave, half-days and missing-attendance review. Add PTKP/year, inclusive employment end dates, contract review, daily statutory overtime, effective-dated BPJS settings, December/final-month Article 17 reconciliation and explicit THR/final/correction runs. Existing posted payroll and employee history are preserved.
- Setup, verified examples, migration behavior and acceptance limits: [Payroll correctness](docs/PAYROLL-CORRECTNESS.md).

### Security — dependency refresh (2026-10-27)
- Patch Next.js to 15.5.28, Zod to 4.6.7 and Vitest to 4.1.12; update DOMPurify, fast-uri and serialize-javascript to compatible patched releases. Keep the dependency audit enabled. Adapt the numeric validation error option to Zod 4 while preserving its message. Keep omitted update fields absent under Zod 4, so status-only payment replays remain idempotent and unrelated edits cannot reset status, balances, permissions or other create defaults.

### Security — Vite development tooling
- Update Vite from 7.3.6 to patched 7.3.7 for the launch-editor advisories flagged by CI. The npm lockfile audit now reports zero known vulnerabilities; security checks remain enabled.

### Fixed — Inventory carrying-value diagnostic (INV-02)
- The read-only Inventory book audit now compares stored carrying values per item/warehouse with nonnegative ledger book values and names missing initialization for positive stock. Offsetting warehouse errors remain visible even when company ledger and GL totals agree. Original receipt prices remain distinct from carrying values; no balances are repaired.
- Added PO receipt/outbound/method/monthly-close lock-order acceptance and real Receive Goods, successive Weighted Average sale and reversal journeys. Historical/finance/release acceptance remains open under #170.

### Fixed — migration openings enter once (ACC-02)
- A migration batch that carries opening balances is refused with 409 while another committed batch already holds openings. Openings are an opening journal, opening invoices/bills or opening stock. Previously, re-importing the same file without invoice numbers committed again and silently doubled the opening trial balance, open documents and customers/vendors. GL and subledger doubled together, so no reconciliation could show a difference. To import openings again, roll back the earlier batch (allowed only before live activity). Batches with only accounts, customers, vendors or items without stock still commit. Concurrent commits are serialized, so exactly one opening batch enters.
- Acceptance cases run a full cutover through the actual migration routes: an opening trial balance with customers, vendors and open invoices/bills, then later invoices, bills, receipts and payments. They check fixed trial-balance, aging, party-balance, statement and control-GL values. No schema migration and no change to committed batches.

### Fixed — shortage receipt reversals and zero-value PO receipts (INV-02)
- Voiding a bill or un-receiving a PO receipt with repeated item lines now removes all lines before reconciling their warehouse pools. Settlements reopen atomically, without mistaking the intermediate removal state for corrupt negative stock. Dependent stock issues still refuse reversal.
- Zero-price PO receipts now record received stock and settle tracked Weighted Average shortages at actual zero cost. They create no zero-value Inventory/GRIR journal; any shortage COGS adjustment and its reversal remain linked to the receipt. Original sale costs stay unchanged.

### Fixed — invoices without a sales posting can no longer be voided or edited as if they had one (ACC-02)
- Voiding or editing a non-zero invoice now requires its own sales posting. Migrated opening invoices carry no journal of their own (the migration's opening journal holds their receivable), and a send that skipped AR posting left none. Previously a void marked them VOID without any reversal, so the AR control kept the amount while aging, balances and statements dropped the invoice from every date, including dates before the void. An edit re-posted the amount on top of the opening journal. Both now return 422 with guidance to record a reviewed correction with finance, and change nothing.
- Zero-value invoices that posted nothing still void normally, and invoices with tracked postings keep reversing exactly the entries they recorded. How a migrated opening invoice should be corrected (reversing against opening equity or another account) remains a finance decision; no GL correction is invented and no historical data is rewritten.

### Added — independent AR/AP control-account reconciliation (ACC-02)
- `GET /api/v1/reports/control-reconciliation?kind=ar|ap&asOfDate=YYYY-MM-DD` reconciles each AR or AP control account separately: the configured default, earlier defaults that documents actually posted to, and every document-level override. The subledger side is rebuilt from document amounts (invoice/bill totals, receipt/payment cash + discount - penalty, applied credit/debit notes including standalone notes, unallocated advances, customer/vendor opening seeds and migrated open documents), not from journal lines.
- Every difference is named rather than netted or forced: postings that differ from their document (legacy refunds that reduced the control, voids never reversed, invoice charges or bill lines coded to the control), journals no customer/vendor document owns (for example historical manual reclasses), and a separate opening line comparing opening journals with opening seeds and migrated documents. A zero company total no longer hides offsetting differences between two control accounts. Documents voided after the cutoff remain in earlier snapshots.
- The monthly close checklist lists control accounts with named differences at period end. It is informational and does not block close; no blocking policy has been agreed. Read-only: no journal, document or balance is changed. Historical links still use posting memos; structured original/reversal links remain a separate schema follow-up.

### Fixed — refund notes cannot bypass customer/vendor control balances
- Credit/debit-note refunds refuse designated AR/AP control accounts when creating, editing, submitting or posting through approval. Active, postable cash/bank and holding asset accounts remain available; a cash refund does not reduce source invoice/bill debt or restock goods.
- Refund pickers exclude configured and document-designated controls. Existing invalid selections remain visible as disabled history, with English/Bahasa guidance and valid replacement choices. Approval refusal rolls back its claim and journals; legitimate refunds and reversals, including reversal of an old incorrect refund, remain available.
- Credit notes created from returns use the bank default for refunds, rather than the return's AR control. Empty selections do not show a historical unavailable-account option. Control metadata is requested only with `withControlFlags=1`; both refund forms opt in, while ordinary account-list requests avoid the historical control lookup.
- Supplier refund drafts hydrate when notes arrive after account defaults, so an existing refund remains visible and repairable regardless of request order.
- The company-scoped read-only `scripts/audit-note-refund-accounts.ts` identifies existing invalid refund accounts before an authorized release. No migration or historical rewrite. Bill/invoice charge and stock-adjustment offset validation is already covered by #194.

### Fixed — cent-exact AR/AP settlement (ACC-02)
- An invoice or bill is marked Paid only when payments, discounts and applied notes clear its full total to the cent. Previously it became Paid with 0.01 still owed, while aging, its settlement panel and the control account still showed that cent outstanding. Such documents stay Sent/Open until the last cent is paid.
- The over-allocation check rounds each payment, discount and penalty amount half-up to the cent, as the database stores it. Previously an unrounded amount such as 150.105 against a 150.10 balance was accepted and held for approval, stored as 150.11, then refused when approved. It is now refused when submitted.
- Isolated PostgreSQL acceptance cases drive receipts and payments through the actual create, approve, reject and void routes. They cover cash plus discount minus penalty, partial then full settlement, multi-document allocation, cent rounding, rejected and failed approvals, and voids dated after the cutoff. Each case checks document status, aging, discount/penalty GL and control GL. No schema migration. Existing document statuses are not rewritten: a document already marked Paid with a one-cent balance changes only when another payment or void touches it.

### Fixed — reversed stock issues no longer block WA inbound voids (INV-02 WIP)
- A sale, supplier return or stock decrease that has since been voided, and the removal row of another receipt's void, no longer block a Weighted Average receipt void. Such rows are now marked `reversedAt`; each pair nets to zero, so the pool stays exact. Voiding a later bill and then an earlier one, or a receipt after its sale was cancelled, now succeeds. Active later issues still refuse. This replaces the `reversesLedgerEntryId` link merged in #174: `20261018120000_inventory_reversal_marking` copies existing links into `reversedAt`, then drops the column. Legacy unmarked rows still block, and the refusal names their date instead of an internal ID.

### Fixed — migration staging, cutover and rollback coordination
- Concurrent staging edits merge the latest batch data under a row lock. Commit rechecks the batch status, staged snapshot and current control-account reconciliation before opening writes; stale requests return 409 and leave records unchanged.
- Rollback performs its checks and batch-scoped deletions in one serializable transaction. Existing financial or stock activity, including zero-value movements with no journal, blocks rollback. A closed/locked cutover month refuses it; close/rollback overlap follows the same period lock.
- Migration openings, manual journal creation and ordinary automatic postings share the journal-number allocator. Retryable database conflicts recheck rollback eligibility; dependent records remain protected. No schema migration is required for these safeguards; production rollback and deployment remain operator-controlled.

### Fixed — Weighted Average inbound void follows stock issue order (INV-02 WIP)
- Mixed-price receipts alone no longer block WA bill/receipt/return/adjustment reversals or posted bill edits. The original value is removed and the remaining pool reallocated, provided no later stock issue exists for that item and warehouse. A later issue blocks the action with its document identifier. FIFO retains the carrying-value guard.
- Requires `20261016093000_inventory_posting_order`: future stock movements receive a database posting sequence and new lots link to their inbound movement. Legacy chronology stays unset and uncertain reversals require review. No historical value rewrite, receipt-void COGS variance or production migration is performed.

### Fixed — exact stock receipt line values (INV-02 work in progress)
- Direct bills and PO goods receipts retain their exact net line values when creating inventory layers and ledger movements, rather than reconstructing value from a unit price rounded to two decimals. Six-decimal receipt unit prices remain traceable; customer-return layers also receive their exact recorded restock value. Three units net 1,000 now book stock value 1,000, matching Inventory GL, rather than 999.99.
- This unfinished branch requires the carrying-value schema migration and remaining negative-stock acceptance; existing historical values are not rewritten or silently balanced.

### Fixed — Weighted Average successive-sale book value
- Weighted Average outbound cost uses the remaining inventory ledger value divided by its remaining quantity. Oldest-first physical lot draws no longer change the average merely because original purchase prices differ; successive sales and final-unit rounding consume the booked value exactly. Original receipt prices and historical postings are preserved.
- Positive or zero-quantity pools that disagree with physical stock, negative values with positive stock, and value remaining without quantity refuse posting with reconciliation guidance. Mixed warehouse/unscoped history may trigger this refusal; run the read-only `scripts/audit-weighted-average-pools.sql` before release. No automatic repair or schema migration. Separate lot carrying values, negative-stock acceptance and full INV-02 reversal/release verification remain tracked in #170.

### Fixed — AR/AP control posting and financial approval close policy
- Ordinary manual journal creation/editing and direct bank categorisation refuse designated AR/AP controls, including document-level alternate controls. Use customer/vendor documents for settlements; controlled opening/migration imports remain supported. Setting a public journal's source to Opening or System grants no exemption. Bank edit refusal rolls back its reversal, journal and cached balance changes.
- Monthly close and its checklist block pending financial documents dated in that period, including valued-stock returns/adjustments and payroll period-end postings. Orders that post no GL, other periods and other companies do not block close. Approve or reject the pending documents first; nothing is automatically redated.
- Financial approval submission locks the document and shares the same period lock as posting, so concurrent submission and close cannot leave a newly pending financial document inside a closed month. The close dialog explains the blocking items in English/Bahasa. No schema migration or historical data rewrite is required; independent AR/AP reconciliation remains separate ACC-02 acceptance work.
- Explicit invoice Submit for approval uses the same period lock and checks Draft status inside its transaction, including when automatic approval routing is disabled. Closed-month submission refuses without a request/status change; existing pending requests on a Draft are reused, and concurrent posting/submission cannot overwrite a Sent invoice.

### Fixed — linked return and credit/debit-note eligibility
- Applying or submitting a linked credit/debit note requires the same company, customer/vendor and source invoice/bill as its return. Draft or voided returns are refused, including through approval finalization and cash refunds. Standalone notes retain their existing behavior; note creation still saves Draft.
- API integrations must supply the return's source invoice/bill on a linked note; an omitted or mismatched source now returns 422 when applying or submitting. The app forms already copy this source from the return.
- Note application/submission holds the return row before source-document and journal locks. Return voids recheck applied and pending linked notes after claiming that row, before reversing stock or journals. Pending approval blocks voiding until the approver decides; rejection returns the note to Draft and permits the return void. Draft notes do not block voiding, but cannot subsequently be applied against that voided return.
- Isolated PostgreSQL regressions cover both race orders, approval/rejection, changed links after lock waits, refunds and exact stock/lot/ledger/control/clearing rollback. No schema migration or historical journal rewrite is required. Aggregate note-value caps remain a separate finance-policy decision in #164.

### Fixed — return stock and reversal concurrency
- Customer-return voids take the same per-invoice return lock as posting/editing before re-reading status and checking eligibility. Return posting then acquires sorted item locks; reversals re-read lot balances or stock movements under those locks before journal numbering.
- A consumed return layer cannot be deleted using a pre-sale snapshot. Supplier-return voids lock their restored items as well. Failure rolls back status, inventory and journals; existing one-time void claims, original return costs and separate credit/debit-note settlement remain intact.
- Eight isolated PostgreSQL races/regressions check the deletion primitive, sale/void overlap, per-invoice return totals, a changed source invoice while void waits and supplier-return restoration, with exact lot/ledger/GL reconciliation. A changed invoice identity refuses the void with 409 before claiming status or reversing stock. No schema migration or historical data rewrite is required.

### Fixed — concurrent stock adjustments and counts
- Stock adjustments acquire sorted item locks before reading or changing cost layers and before journal numbering. Voids use the same order, re-read stock under those locks and roll back when an added layer has been consumed.
- Stock counts lock items before reading live on-hand and generating their variance adjustment. Direct adjustment creation uses item locks before adjustment numbering, avoiding a lock cycle with counts.
- POS locks all materialized item IDs in sorted order before FEFO allocation and numbering, including inventory-linked modifiers and ordinary non-batch items. An opposite-order cart/adjustment PostgreSQL regression verifies both complete and reconcile.
- Seven isolated PostgreSQL races verify FIFO costs, count quantities, consumed-stock rollback, adjustment numbering and concurrent sales, corrections and purchase returns. Existing costing and adjustment-shortfall rules remain unchanged. No migration or data backfill is required.

### Fixed — report tabs refresh and keep their filters
- Open reports have a Refresh button that reloads the report with the same filters. Re-running "Ubah Filter" without changing anything also reloads instead of silently showing the previous result.
- A report run while the tab limit is reached keeps its filters through the "make room" prompt instead of asking for them again.
- Running the same report with different filters opens a separate tab, so periods can be compared side by side; identical filters refocus the existing tab. Report tab titles show their period and update after "Ubah Filter".

### Fixed — notification freshness and subscription dates
- Finance notifications are not queued without a provider key; payment checkpoints advance while offline so later setup does not replay that interval. Existing unattempted reminders, summaries and payment alerts expire after 24 hours from queue creation, retaining cancelled audit rows. Attempted deliveries keep existing idempotency/retry safeguards. No production notification rows were changed during development.
- Subscription invoice and posting dates use the company's business-day label rather than the exact run instant, including Jakarta midnight. Subscription claims, approvals and retries retain their existing behavior.
- Paginated catalogs validate known status/type/settlement filters before database queries and return 400 for invalid values. Shared catalogs and invoices debounce search typing by 300 ms; filter and page navigation remain immediate.
- Full-list CSV export, bulk-payment digests and visible automation run errors remain separate roadmap features. Current page export and per-payment alert behavior are unchanged. No schema migration is required.

### Fixed — AR/AP posting accounts and dashboard sales
- Banking-to-GL resolution ignores identifiers shorter than three characters, matches exact codes/names or whole words/phrases, and accepts only unique matches. Inactive Banking records cannot authorize extra assets in AR/AP cash pickers or posting guards.
- Item sales reports and exports explicitly show gross invoice line subtotals excluding PPN and credit notes. Customer/month totals remain net including PPN; explanatory text makes clear that all applied credits, including goodwill discounts and price adjustments, reduce net sales.
- Customer receipt and supplier payment posting reject foreign, inactive, non-postable and non-cash/bank cash accounts at creation, completion and approval. Both cash pickers and posting validation accept the resolved bank default and company Banking-mapped assets, including named BCA/Mandiri and marketplace holding accounts without cash keywords, while retaining company/active/postable/asset checks. POS register and marketplace receipt callers pass their server-resolved configured deposit account explicitly; these workflows require the same basic asset checks without cash keywords. Cash keywords match whole words, so Kasbon Karyawan and its children are excluded from automatic cash classification; automatic bank resolution no longer chooses an arbitrary first asset.
- AR/AP control, discount and penalty journal accounts must belong to the company, be active and postable, and have a type allowed for their role. A validation failure rolls back the payment transition and journal entry.
- Sales This Month and Customer Sales are labeled as including PPN and deduct applied credit-note gross amounts (including refunds) in the credit note's own Jakarta period. Returns do not count as paid sales. Gross invoices and credit notes remain visible; settlement figures describe the current state of selected-period invoices. Customer daily/monthly summaries use the same net-sales basis, including negative return-only periods.
- Added a read-only dashboard sales timing/EXPLAIN command for existing companies. No historical-company timing result is claimed; the local terminal was unavailable.
- Dashboard aging and Overdue Invoices subtract gross applied linked credit notes as well as completed receipts and discounts. Draft, pending, void, refund and other-company notes are excluded. Days overdue follow Jakarta calendar dates independently of the database session timezone.
- Isolated database checks reconcile aging with the sales widget at Jakarta midnight; API journeys exercise account rejection/rollback and valid default/child cash accounts. No migration or historical journal rewrite is required.

### Fixed — stale note approval recovery
- Over-allocation during credit/debit-note approval now explains how to recover: reject the approval to return the note to Draft, then edit or delete it. The failed approval still rolls back without posting.
- Rejection atomically claims the pending request before locking and reverting the note, matching approval's lock order and preventing concurrent approval/rejection from both succeeding. Draft notes remain editable without an early balance check; the live balance is enforced at application.
- Isolated PostgreSQL approval races and AR/AP API recovery journeys passed; no migration is required.

### Fixed — opening stock and POS batch receipt coordination
- Opening-stock posting keeps its existing per-item opening claim, then acquires the shared item lock before stock reads/writes and journal numbering. POS batch receiving takes the item lock before reading physical batch quantity, updating it and adding valued stock.
- Valued opening batch receipts refuse with 422 when no usable Inventory Asset or Opening Balance Equity account is available, before any physical batch, cost-layer or movement write. Zero-cost quantities remain valid without a journal. The migration-only opening-stock option still avoids duplicate GL posting.
- Nine isolated PostgreSQL tests cover account refusal on new/existing batches, zero-cost stock, overlapping receipts to one batch, existing once-only opening behavior and invoice/POS overlap. This coordinates additions and prepares valuation work; it does not claim additions previously oversold stock. The batch helper remains an opening/setup helper, not ordinary AP purchasing. No migration or historical rewrite is required.

### Fixed — purchase stock contention
- Direct inventory bills lock only the items whose stock layers they create; GR/IR-only bills and already-booked receipts take no item locks. PO goods receipts acquire sorted item locks before stock writes and journal numbering. Purchase-layer reversals discover affected items first, then re-read balances under those locks so consumed stock cannot be deleted using a stale snapshot.
- Bill voids and corrections remove stock before reversing journals. Corrections lock original and replacement item IDs together, including edits that introduce stock into an expense bill. Goods un-receipts serialize with receiving the same PO and update PO quantities before item locks; any consumed-stock failure rolls back PO changes, soft-delete and journals together.
- Eight isolated PostgreSQL races verify stock visibility, FIFO costs, bill and un-receipt rollback, replacement-item corrections, concurrent PO receiving/un-receiving and a GR/IR-only helper re-post holding journal numbering while a sale holds the item. Posted PO bill editing remains blocked by the API. No migration, historical rewrite or change to costing rules is required.

### Added — corrections to posted inventory invoices
- Sent/Overdue invoice forms offer Save correction within open accounting periods. Corrections restore original stock lots, reverse only the current posting journals and re-post the edited lines atomically. A later void restores only the current sale, preserving lot identity and FIFO order across repeated edits.
- New sales record exact lot draws and current posting journal IDs. Invoice locks serialize corrections with receipts/voids; item locks are taken in sorted order before journal numbering. Linked note/return creation also locks the source invoice. Status-only requests cannot revive a void invoice or change a posted invoice's derived status.
- Corrections require complete lot tracking and agreement between lot value and recorded COGS for both the original and corrected sale. Historical stock invoices, negative-stock shortfalls, missing/revalued source lots and weighted-average movements with differing source-lot value remain void-first. Weighted Average forms explain this limit before saving; matching-value corrections remain available. Receipts, returns, non-void credit notes and closed original/repost periods block corrections. Voided credit notes retain their audit history without blocking edits; returns still retain references to the original invoice lines. No historical lot draws are guessed.
- Purchase returns acquire their stock-item locks in the same sorted order as invoice corrections, avoiding opposite-line-order lock clashes. Isolated PostgreSQL coverage exercises both operations concurrently and rejects corrected weighted-average cost mismatches after later purchases without changing the document, stock or journals.
- Save correction and the Weighted Average notice follow the selected interface language, including Bahasa Indonesia; the browser journey verifies both labels after reload.
- Requires migration `20261009060000_invoice_lot_draws`. Isolated PostgreSQL and browser coverage includes repeated corrections followed by void, replacement items, fractional quantities, rollback, period/dependency guards and concurrent correction/payment/void requests. Deployment remains pending.

### Fixed — note-aware Paid/reopened document status
- Invoice/bill status now includes completed payment principal/discounts and applied linked credit/debit-note gross amounts. Fees, drafts, approval holds, cash refunds and standalone credits do not clear source-document debt.
- Note application and approval finalization update the source status; note/payment reversals reopen it when a balance remains. Document locks and sorted payment-document ordering serialize status derivation. Reversal paths acquire document locks before journal numbering to match posting lock order.
- Added AR/AP API/database journeys for mixed settlements, note approvals, replacement notes, refund exclusion, simultaneous note/payment reversals and full-note settlement/reopening without payments. No schema migration is required; existing open documents covered by applied notes can be reconciled with the dry-run-first `db:backfill-note-status` script.

### Fixed — financial dashboard widget rollout and language
- Users with a customized dashboard now receive the Sales This Month, Profit/Loss This Year and Customer Sales widgets once at the top of their saved layout (settings store v10). Removing them afterwards is respected.
- Widget text follows the interface language instead of mixing Bahasa titles with English labels; English is the source text and Bahasa Indonesia translations are included, including period dates.
- The profit/loss ring now shows how income was used (COGS, expenditure and remaining profit) instead of placing income and costs in one ring. A loss shows the cost split only.

### Fixed — credit/debit-note settlement and lifecycle guards
- Linked note application uses the same document locks and live debt validation as payments, excluding the note itself when its route has already marked it applied inside the transaction. Competing payments/notes and stale note approvals cannot clear more than the current balance. Refund and standalone credit paths retain their existing behavior.
- Note row locks serialize edits, posting and draft deletion. Pending notes reject edits, deletion and direct application; void notes cannot be revived through status changes. Draft party/source edits validate company ownership before writing.
- Added real API/PostgreSQL races for both AR and AP, unchanged application retries, void terminality, pending-note guards, cross-company edits and approval rollback. Broader reversal races and note-aware document status derivation remain on the roadmap.

### Fixed — payment posting safeguards
- Customer and supplier payment creation, draft editing and shared approval posting validate current document balances under ordered document locks. Discounts and applied credit/debit notes reduce outstanding debt; duplicate or other-party allocations and allocated cash/fees exceeding the payment total are rejected. Excess unallocated cash remains supported as an advance.
- Posted, pending and void payments reject financial/status edits; only unposted drafts can be deleted. Completing an already completed payment remains an unchanged retry. The list/detail Edit action is enabled only for drafts. Posting now rejects missing cash/control accounts or a nonpositive payment instead of silently leaving a completed payment without a journal.
- Added real API/database checks for immutable payment history, concurrent final settlement and approval rollback after another payment clears the balance. Concurrent note application versus payment and broader reversal/status races remain on the roadmap.
- Processing payments remain unposted until status-only completion, which uses the same approval and live-balance guards. This keeps ledger posting consistent with settlement reports; legacy processing payments already linked to journals remain immutable.
- Validation: 1,194 unit tests, all 19 accounting browser journeys and 20 focused PostgreSQL tests for settlement, concurrent voids, approvals and report reconciliation passed. Application/test TypeScript checks and the frontend production build passed. Changes are local and have not been deployed.

### Added — partial customer and supplier payments
- Customer receipts and supplier payments now accept an amount to settle for each selected document. Full outstanding settlement remains the default. Discounts reduce principal cash and clear debt; fees increase cash without clearing additional debt. Zero, negative and excessive settlements are rejected by the forms.
- Payment list payloads preserve saved allocations, references and bank/account IDs. Reopening a partial draft retains its entered settlement, discount and fee rather than resetting to the document total.
- Added partial-payment calculation regressions and real database/browser journeys for draft reload, discount/fee posting and remaining balances. The existing AP/AR partial-payment/void journeys now enter the initial partial payment through the real form.
- Validation: 1,188 unit tests and all 17 accounting browser journeys passed on the separate disposable PostgreSQL instance; application/test TypeScript checks and frontend production build passed. Changes are local and have not been deployed. Direct API/edit/approval payment safeguards remain a separate roadmap item.

### Fixed — partial purchase receipts
- Both receiving dialogs now use the real PO/detail line IDs returned by the API. Previously they submitted an undefined PO ID and line IDs, preventing browser receipts despite working API-only tests; the dialog also shows the actual PO number and vendor.
- Goods-receipt requests reject zero/negative/non-numeric quantities, missing line identifiers and repeated PO lines before any stock or accounting writes. Both receiving screens omit lines left at zero, support fractional deliveries, disable invalid submissions and respect receipt-creation permissions. Receiving refreshes cached purchasing, stock and reports; server rejection messages are displayed.
- Added real-form partial receipt journeys for the PO catalog and Receive goods page, with exact inventory/GRIR and stock assertions; the full PO-to-payment journey now uses the receipt modal.
- Validation: all six receipt/core accounting browser journeys passed against a dedicated disposable PostgreSQL container, 19 focused API/posting tests passed, both TypeScript checks and the frontend production build passed. Changes have not been deployed.

### Deployed — Windows and homelab, 2026-10-08
- Merged PR #146 and deployed matching backend/web images pinned to `sha-3be13ca` on Windows and homelab. All five pending migrations applied successfully. CI and deployed login/session, catalogs, reports, security headers, update-board dismissal/reopen and service-restart checks passed. Posted ledger counts and debit/credit totals match each server's pre-upgrade baseline. Evidence and remaining checks: `docs/DEPLOYMENT-20261008.md`.
- Windows automatic billing is enabled; its startup checkpoint advanced again after restart. No recurring templates or subscriptions currently exist, so a real due-template run remains to be verified. Homelab background jobs remain disabled as a recovery copy.
- At the operator's request, payment alerts, invoice reminders and daily summaries are disabled on both installations until email-provider setup is ready. Finance recipients belong in company Settings → Notifications, rather than individual user accounts. No finance notifications were queued or sent.

### Added — dismissible app update board
- The notification bell opens a What’s new board showing user-facing updates bundled with the frontend version. New notes open automatically after company selection; Close, Got it and Escape remember dismissal per user on the current browser. The bell can reopen the board, including on mobile. English and Indonesian labels and notes are supported.
- Notes distinguish supported automatic billing/finance email from administrator enablement. Maintain entries and unique version IDs in `src/lib/appUpdates.ts` when publishing matching application images; an older deployed frontend cannot announce newer Git changes. Desktop/mobile dismissal, refresh persistence, per-user isolation, keyboard behavior and damaged preference recovery passed browser checks. Deployed dismissal and reopening passed on Windows and homelab.

### Added — homelab recovery environment
- Installed and verified Docker, Compose and Buildx on the operator-authorized `haely-linux` homelab. PostgreSQL 16 dump/restore tools and a cached Caddy image passed runtime checks. Docker is enabled on boot and available to the SSH user.
- Restored the actual Windows Docker deployment to a private homelab Compose project with independent PostgreSQL/Caddy volumes and staging secrets. Fresh exported-snapshot dump and exact deployed backend/web images (revision `6d0c89d638713802ce3ea4b6856d994efcde846f`) passed transfer checksums. All 93 tables and 56,383 rows match before staging-only QA changes. Added capture/browser verification scripts under `scripts/recovery/`.
- Recovered HTTPS app at `https://192.168.68.102:8446` passed login/company selection, existing invoice/bill retrieval, payments/items/journals, financial reports, tenant isolation, view-only/locked-period posting rejection and restart persistence. Direct posted-ledger sums match the pre-test trial balance: debit = credit = 502,788,116.26. A 123.45 test posting and compensating reversal preserve every account net balance. Original Windows accounts and business data were not changed.
- The recovered September 30 application predates the new scheduler-disable flag; its restored `BackupSettings` was disabled before startup. Recovery uses no outbound email credentials, staging backup paths and separate TLS CA. No attachment content existed in this deployment, so positive file recovery remains unproven. Detailed evidence and limits: `docs/RECOVERY-DRILL.md`.

### Added — automatic business billing and release validation tracking
- Shared recurring invoice/bill and subscription generation services now support an opt-in backend startup sweep and 15-minute scheduler. Company feature toggles, active-admin approval attribution, approval holds and accounting-period/date guards remain enforced. Dev/build imports do not enable business automation; `BACKGROUND_JOBS_ENABLED=false` suspends all startup schedulers for recovery/QA.
- Recurring generation serializes each template and rechecks the selected due occurrence to prevent overlapping batch runs from generating it twice. Batches are bounded; failed documents retain their due date for retry. Calendar advancement clamps month-end/leap-day dates, and recurring invoices use the organization's canonical invoice-number allocator.
- Reconciled stale roadmap entries for POS, OCR, approval enforcement, note/return APIs, settlement imports and current pagination/capacity work. Added an isolated full-system recovery procedure in `docs/RECOVERY-DRILL.md`. Existing catalog/pagination changes were already present in this working tree.

### Added — scheduled finance notifications
- Finance settings now control payment-posted alerts every 15 minutes and daily due/overdue reminder plus prior-day activity digests after 08:00 in the company timezone. Messages go to the saved finance email; customer email remains manual. The operator authorized the detailed finance contents and destination on 2026-10-08. Reminder balances deduct completed allocations, discounts and applied gross credit notes.
- A PostgreSQL outbox/checkpoint migration supports restart catch-up, unique message keys, worker leases, bounded retries, Resend idempotency and current-recipient/toggle checks. Uncertain deliveries beyond the provider idempotency window stop for review. First setup skips historical payment alerts; daily digests do not backfill outage days. Deployment examples now pass automation/email settings to the backend. See `docs/BUSINESS-AUTOMATION.md` for enablement, monitoring and remaining UI/retention work.

### Remaining — release and recovery checks
- Verify live due templates, approval holds, locked-period failure/retry and duplicate-free document catch-up after restart; migration and Windows scheduler startup/restart are verified. Email is intentionally deferred: supply a Resend API key and verified sender, re-enable desired company finance toggles, and verify actual delivery.
- Extend the completed Windows-to-homelab recovery with actual attachment/download/print fixtures and a multi-company dataset; independently reconcile AR/AP and inventory control accounts. The tested snapshot has one company and zero attachments; baseline equality and balanced ledger totals passed, but these additional checks remain open.
- Complete browser coverage for tax-inclusive rounding, multi-user approvals and POS merchandise returns/batch restocking; extend bank/recurring/payroll/assets journeys. PO receipt inputs, initial partial payments and full purchase-to-payment now pass browser tests.
- Deployed security headers and migrations passed. Still validate Google sign-in under CSP, old-tab recovery and POS worker scope, campaign-peak imports, shared-item contention and posting into the large historical company. Keep account-default expansion and posted inventory/PO-bill editing as explicit remaining work.

### Fixed — account access and dependency security
- API access checks the current active account and company memberships, including current roles, on every request. Removed memberships and downgraded administrators cannot retain access through an older login token. Approval authorization checks current membership, account status and role before applying permissions or self-approval exceptions.
- Password and Google sign-in reject inactive accounts even when a company membership remains active; the session endpoint also rejects inactive accounts.
- Generated temporary passwords use 192 bits of cryptographic randomness instead of an email-derived value. Business APIs require the temporary password to be changed first; the password-change endpoint remains available.
- Updated vulnerable framework, spreadsheet, PDF, image, routing and build dependencies, with patched transitive dependencies pinned through overrides. Spreadsheet imports use SheetJS CE 0.20.3 from the maintainer's distribution. CI checks dependency advisories at high severity or above.

### Added — account security regression tests
- Tests cover removed and downgraded administrators with existing tokens, spoofed identity headers, inactive accounts, Google/password sign-in, temporary-password gating and current-role approval rules. Browser tests exercise the real password-change form and verify immediate revocation against PostgreSQL.

### Fixed — debt reports reconcile with dated accounting entries
- Credit/debit note amounts are treated as gross totals: VAT is no longer added twice in settlement screens or statements. Applied notes now reduce aging balances; cash refunds stay separate from invoice/bill credits.
- Supplier refund notes debit the selected cash/bank asset account instead of AP, with account ownership and validity checked before posting. Payment discounts and penalties now post separately so the control-account movement agrees with the amount settled.
- AR/AP reports retain historical invoices, bills, payments and notes when their reversals occur after the selected cutoff. Payment voids preserve allocation history while current settlement ignores VOID payments; documents with applied notes must have those notes voided first.
- Opening debt and unapplied payments are included in party balances. Aging distinguishes gross debt, credit balances and the net position; print/CSV output includes credits and historical-data warnings. Older deleted allocations or inconsistent original postings are flagged for review, without rewriting posted journals.
- AR, AP, GL and dated stock valuation use explicit Jakarta business-day boundaries. Stock Valuation now accepts an As of Date and retains historical stock for items that have since been exhausted or deactivated.

### Added — report-to-ledger reconciliation regression tests
- Real PostgreSQL tests compare statements, aging, party balances and dated AR/AP journals across tax notes, refunds, discounts, penalties, opening balances, unapplied credits, later-month voids, and midnight cutoffs. FIFO and weighted-average inventory snapshots are compared with the same-date inventory GL balance.

### Added — accounting edge cases, POS and restore verification
- Browser tests verify partial PO receipts and GR/IR clearing, over-receipt rollback, partial AP/AR payments, exact debit/credit reversals and restored stock, duplicate submission after a lost response, tax-inclusive decimal rounding, period locks, view-only permissions and company isolation.
- POS browser tests now create their own stock and register fixtures. Online checkout checks revenue, VAT, COGS, cash and shift reconciliation; offline checkout checks queued transactions sync exactly once. Both POS and back-office projects run in CI.
- A real PostgreSQL backup/restore test restores into a separate disposable database and compares accounts, documents, allocations and journal lines. Testing commands and coverage are documented in `docs/TESTING.md`.

### Fixed — partial-payment balances and invoice void action
- AP and AR payment forms fetch the document's current outstanding balance, so a partially paid document applies only its remainder. Saving waits for settlement data and stops if it cannot be loaded.
- The invoice detail Void button now confirms and submits the reversal, requires delete permission, prevents repeated clicks while saving and displays API errors.
- Customer credit notes settled as Refund now credit the selected refund asset account instead of Accounts Receivable. Invalid or foreign-company refund accounts are rejected before posting; tests cover tax splitting and reversal. Existing posted entries are not rewritten.

### Added — transaction form and accounting regression tests
- Purchasing and sales browser journeys verify the records actually stored in PostgreSQL, exact journal accounts and debit/credit amounts, stock movements, payment allocations and settlement status, and trial balance / profit-and-loss / balance-sheet totals. The PO journey uses the real goods-receipt API between the PO and bill forms and checks GR/IR clears without booking stock twice.
- Expense-bill coverage checks a failed network submission followed by retry, draft reopening, selected expense accounts, discounts, tax, withholding, additional costs, and duplicate supplier-invoice rejection. Sales coverage checks that drafts do not post and repeated approval does not duplicate journals or stock consumption.
- Browser tests are now type-checked in CI. `npm run test:accounting` runs the focused accounting journeys; [the testing guide](docs/TESTING.md) explains where tests belong, how to run them, and how to maintain them with changes.

### Changed — stronger browser-test verification
- The sales-return / credit-note journey checks every journal line's exact debit and credit, including tax, rather than only checking account presence and a balanced total.
- Playwright starts the installed Next.js and Vite CLIs using the current Node executable, supporting Windows shells where npm is not on PATH.

### Fixed — reopening draft invoices retains accounting details
- Opening or reloading a draft invoice now waits for the saved record before autosaving, so an empty loading form cannot replace it. Editing retains the inventory item link and saved tax settings; approving the reopened invoice posts its inventory reduction and cost of goods sold correctly. Saved addresses, PO reference, invoice type and document discount are also restored.


### 🚑 Fixed — stale deployments no longer break lazy-loaded pages
- **A tab left open during an upgrade could fail with "Failed to fetch dynamically imported module"** when its old app shell requested a hashed page chunk already replaced by the new container. The back-office entry now refreshes once on Vite preload failures, the error screen's retry performs a real reload for chunk errors, and Caddy revalidates HTML/service-worker metadata while caching hashed assets immutably.
- **The offline POS worker no longer controls the accounting application.** Its scope is narrowed from `/` to `/pos.html`; both entries remove the legacy root-scoped registration, and Workbox immediately claims the corrected worker while cleaning obsolete precaches.

### ✨ Added — reversible item deactivation
- **Inactive items stay out of new business without erasing history.** The item master now has Active / Inactive / All views and can reopen an inactive item for reactivation. New invoices, sales orders, purchase orders, ad-hoc bills, recurring templates and POS sales reject inactive item IDs server-side, so a stale browser or direct API call cannot bypass the picker. Existing document lines remain editable, PO receipts and returns can finish, and recurring generation stops with the retired SKU named.
- **Deactivation is not an inventory write-off.** Inactive items with residual stock remain in valuation and stock counts, inventory adjustments can clear them, and historical report filters include them. POS hides both inactive products and modifier options backed by inactive inventory items.

### 🔒 Hardened — sign-in throttling and browser security headers
- **Sign-in is rate-limited.** Ten failed attempts on an account within fifteen minutes (or fifty from one address) answer 429 with `Retry-After` and a plain message; a correct password clears the account's counter. `lib/login-throttle.ts` keeps the counters in process memory, which fits the single API container the deploy runs — a multi-instance deploy would need them behind a shared store
- **Security headers.** The API now sends `X-Content-Type-Options`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Cache-Control: no-store`, a deny-all CSP and, in production, HSTS. The SPA's headers live where the SPA is served: `deploy/Caddyfile` adds the same plus a same-origin Content-Security-Policy (inline styles and data:/blob: images allowed, nothing third-party). Verify the CSP against the real deployment once — it cannot be exercised from the dev servers

### 🚑 Fixed — invoice numbers, stray workspace tabs, and error messages that named nothing
- **The invoice form previewed one number and the server saved another.** The form built `INV/2026/09/000009` from Settings → Document numbering while every invoice-creating path saved `INV-000009` and ignored those settings. `lib/organization/document-number.ts` is now the one formatter (`PREFIX/YYYY/MM/SEQ` monthly, `PREFIX/YYYY/SEQ` yearly, the legacy `PREFIX-SEQ` for "never", so existing rows keep counting), `nextInvoiceNumber` reads the org's settings and scopes the sequence to the issue date's period, and the two private copies of the allocator (sales-order conversion, subscription billing) go through it. The form's "Auto" preview is the server's own answer (`GET /api/v1/invoices/next-number`), and "Manual" finally does what it says: a typed number is saved, a duplicate is refused with 409
- **A tab titled "403", another titled "Ar".** The Forbidden page and the bare area paths the router redirects (`/ar`, `/ap`, `/inventory`, `/hr`) no longer become workspace tabs; the content host renders them straight from the router over the (still mounted) tabs
- **"Duplicate record" now says which value collided** ("Duplicate record: code already exists"), a schema `.parse()` that throws answers 400 with the field named instead of a 500, and the invoice route returns the first validation message instead of "Invalid invoice payload"

### 🚑 Fixed — direct links to forms, and a chart of accounts that showed Rp 0 everywhere
- **A link straight to a "new document" form opened on "No open tabs".** The route→tab mapping in `WorkspaceShell` deliberately skipped `/ar/invoices/new`, `/ap/bills/new`, `/banking/payment` and the like, because the New button opens the tab itself and then syncs the URL — so a pasted link, a bookmark, or "open in new tab" landed nowhere (21 routes). `newDocumentTabForPath` now resolves those URLs to the same tab the button would open, or focuses the draft already open for that form; a link to `/ap/bills/edit` or `/ap/vendors/edit` with no record lands on the list. `/ar/delivery-notes/new` had no route at all and rendered a blank page
- **Every account on the Chart of Accounts read Rp 0,00.** The screen rolled up an empty balance map. New `GET /api/v1/accounts/balances` (guarded by GL_COA, so anyone who can see the chart sees the figures) returns net posted balances per account; the chart rolls them into headers and shows each on the account's normal side, so a liability with a credit balance reads positive. The CSV export carries the same figures

### 🚑 Fixed — five launch blockers from the pre-launch QA pass
- **The manual journal form could not save.** Every Post Entry / Save Draft was a bare 400: `buildJEPayload` sent the entry type in Title case (`Manual`) where the API enum is `MANUAL`, and `description: null` where the schema takes an optional string. The hook now maps the entry type both ways (so an existing entry also re-opens with the right option selected) and omits empty descriptions; the POST route returns the first zod message instead of "Invalid journal entry payload". `src/hooks/__tests__/useGL.test.ts` parses the hook's output with the server's own schema, so the two cannot drift apart silently again
- **The administrator was locked out of Fixed Assets, customer and vendor categories, POS settings and two reports.** The server bypasses the permission matrix for an ADMIN role; the client check did not, so any module without a matrix row was a 403 in the browser even though the API would serve it. `useAuthStore.hasPermission` now mirrors the server. The three client-only keys (`assets`, `ar_customer_categories`, `ap_vendor_categories`) that no role could ever hold now use the key the API guards those routes with (GL_JOURNAL, AR_CUSTOMERS, AP_VENDORS), and the admin role template covers `POS_RETAIL` / `POS_REPORTS`, which it had skipped
- **A new company could not add a customer or vendor from the UI.** Bootstrap created no categories, the forms required one, and the category screens were forbidden (above). Bootstrap now seeds an "Umum" customer / vendor / item category and a "Kas" cash register; the client no longer requires a category (the API never did — and the vendor form was validating a field it does not even hold, so vendor saves failed silently); a customer saved without a category still gets a `CST-nnnn` code
- **Paid invoices stayed "Sent" and paid bills stayed "Unpaid".** Outstanding amounts were always derived from allocations, but nothing wrote PAID back to the document, so a settled invoice kept its live Pay / Void buttons. `lib/settlement-status.ts` rolls COMPLETED-payment allocations (cash applied plus cash discount, the aging report's rule) up into `SalesInvoice.status` / `Bill.status`, called from payment create, update, approval finalize, void and POS sale; a voided receipt puts the document back to SENT / OPEN. A migration backfills documents that were already settled
- **Dashboard cash on hand never moved.** It summed the Banking register's cached `currentBalance`, which only bank-transaction screens update — an AR receipt or AP payment posts to the bank GL account and never touches the cache. `lib/cash-accounts.ts` reads the ledger instead (posted lines on the cash & bank accounts, found by name, report group or parent header), the same source the trial balance uses. The register's cached balance is unchanged and still drives bank reconciliation

### ✨ Added — Transaction-date restriction (Accurate "Pembatasan Tanggal Transaksi")
- **A window around today that documents must be dated within**, configured in Settings → Restrictions: N days before, N days after, either side optional. Separate from the monthly period lock — closing a month freezes it for good, while this catches a date that is merely implausible, like a mistyped year
- **Warn or block, per organization.** WARN shows the form banner and lets the save through; BLOCK refuses server-side with a 422, the same shape the period lock returns. Tightening this on a working team is not a flag-flip, so both exist
- **Enforced inside `assertPeriodOpen`**, which the policy gate below proves every journal-writing path reaches — so the window covers every posting path by construction rather than by hand. The period lock is reported first when a date breaks both rules: reopening a month is a different action from widening a window
- **Whoever holds SETTINGS/edit can post outside it** (`canOverrideTransactionDate`). Mapped onto that existing right rather than a new permission because it is the right that edits the window — someone who can widen it to anything is not restrained by it, and a separate flag would only add a second place to look. Automated paths (depreciation, recurring bills, payroll, settlement import, POS, marketplace) have no actor and stay held to the window; they post dated today
- **`src/lib/transaction-date-policy.ts`** is the single definition. The Settings screen, the API and the guard all read a stored policy through the same `parseTransactionDatePolicy`, and the API stores the parsed shape — so a policy cannot be saved in a state the guard would read differently

### 🚑 Fixed — four posting paths ignored the period lock
- **Opening stock on item create/update, the CSV opening-balance journal, the migration cutover journal, and marketplace settlement posting** all wrote POSTED journal entries without calling `assertPeriodOpen`. A closed month did not stop any of them. The migration cutover was the worst of the four: it is dated the cutover, which can be any past date, so it was the write most likely to land in a month already signed off
- The guard on opening stock sits **after** the `postGl` early return, so the migration path still imports its cost layers into a closed month — it writes no journal there, and there is nothing to guard

### ✨ Added — period-guard policy gate
- **`src/app/api/v1/__tests__/period-guard-policy.test.ts`** — a file that writes a journal entry must call `assertPeriodOpen`, or every non-test file that imports it must. The second clause lets a shared helper like `bill-posting.ts` stay clean while its five callers each guard, and fails the moment a sixth is added that does not; a file nothing imports (every route) has to guard itself, so coverage is never vacuous. Three documented exemptions: the shared writer `journal-posting.ts` (its callers guard, and it cannot guard unconditionally because the year-end close posts *into* the period it closes), `fiscal-year-close.ts` itself, and `pos/batch-stock-in.ts` (reachable only from the integration suite)
- It found the four gaps above. Like the dead-module gate, it is a ratchet rather than a proof — it matches text, so it cannot tell that a guard is on the right date, only that a posting path never mentions one


### 🚑 Fixed — screens that showed fixtures instead of the database
- **Sales orders never appeared in their own list.** `SOFormV2` saved to `/api/v1/sales-orders`, while the list and detail panes read a browser-local zustand store seeded with three fixtures ("Acme Corp", "Globex Inc"). Saving an order looked like it worked and then the order was nowhere. Both panes now read the API through `src/lib/salesOrderView.ts`, which maps the API's field names onto the ones the panes already render and derives the order total the same way `computeTotals` does — pinned by a test, so the list and the form can't show different numbers for the same order
- **Every printed bill and purchase order came out with an empty line table.** Both print previews pulled line items from a local fixture keyed by document id, and no real bill or PO id ever matched one of those keys. Both list endpoints have included their lines all along, so the printout is now the real document
- **Opening a saved employee showed an empty form.** The employee list links by the real record id; `EmployeeForm` looked that id up in a fixture store whose ids (`EMP-0001`) nothing in the database ever matched, so View and Edit both opened blank — and saving from that state would have written the blanks back. The form now loads through `useEmployee`, and `normalizeEmployee` carries the ten fields it was dropping (KTP, date of birth, employment type, bank details, NPWP, both BPJS numbers)
- **Department and position pickers were a hardcoded list of five and four strings**, with an "add" that persisted only in that browser. New `useDepartments` / `usePositions` hooks read the real tables; the API already creates either by name when an employee is saved with a new one
- **The employee form invented an employee number** (`EMP-nnnn`, computed from the fixtures) that the create route discarded — it assigns `employeeNo` itself
- **The sales-order list's date-range filters did nothing.** The panel has always offered From and To; nothing read them

### 🧹 Removed (dead code)
- **`src/data/mockData.js` and five zustand stores deleted (~1,700 lines)** — `useInvoiceStore`, `useBillStore`, `useSalesOrderStore`, `usePurchaseOrderStore`, `useHRStore`, the last of the pre-database client state layer. `src/data/` is now empty. The `module-reachability` gate added in the earlier cleanup caught the final orphan on its own

### 🧪 Testing
- **The e2e suite can be run twice without re-seeding.** `returns-to-ledger.spec.ts` asserted on whole-table counts ("the database starts with no credit notes") but created an applied credit note it could not remove — an applied note is deliberately immutable, and void reverses it with a second entry rather than deleting it. Its assertions now name what *this run* created. Two further assertions were unscoped in the same way: `choose()` matched `.cursor-pointer` across the whole page, so on a second run it grabbed a hidden catalog row carrying the same customer name instead of the dropdown option, and the total was matched anywhere on the page rather than in the form. The safety property the count guarded is structural anyway — `playwright.config.ts` forces the `_e2e` suffix onto whatever `DATABASE_URL` it is given


### ✨ Added — Closed-period warning on transaction forms
- **Transaction forms now say a date is in a closed period while it is being chosen**, instead of only after the save attempt. `ClosedPeriodBanner` is wired into the journal entry, invoice, bill, AR/AP payment, credit note, debit note, sales return, purchase return, banking (transfer / payment / receive) and inventory adjustment forms — every form whose date reaches `assertPeriodOpen`
- **`src/lib/periodLock.ts`** mirrors the server guard exactly (`startDate <= date <= endDate`, blocked on `CLOSED` **or** `isLocked`, a date outside every period is open). It warns, it does not block: the submit button stays enabled because the server is the real gate and a stale cached period list must never be able to stop a legitimate post. Backed by the same `['accounting-periods']` query Company Setup uses, so one fetch serves every open form and a close performed elsewhere shows up as soon as it invalidates

### 🚑 Fixed
- **The journal entry form's "Accounting Period" dropdown was fabricated** — a hardcoded four-month list (`2026-01` … `2026-04`) with January marked closed, validated against, and then dropped: `buildJEPayload` never sent it, so the choice reached nothing and the API resolved the period from the entry date regardless. A company whose fiscal year sat outside those four months had no selectable period at all, while a genuinely closed month was offered as open. The field is now a read-only display of the period the date actually resolves to, with its real status, and `journalEntryHeaderSchema` no longer requires a `period` the form does not collect

### ✨ Added — Fiscal-year close
- **Close and reopen a fiscal year** from Company Setup → Fiscal Year Close. Closing posts one journal entry (`source: CLOSING`, dated the last day of the year) that debits every revenue account by its credit balance, credits every expense account by its debit balance, and books the difference to Retained Earnings — so the next year starts from a clean P&L. Requires every month of the year to be closed first, which is what makes the balances final
- **Balances are the year's movements, not all-time**, so a second year closes on its own activity instead of sweeping up every year already closed. Covered by a test that closes two consecutive years
- **`retainedEarnings` account default** — resolves to `3-1000 Retained Earnings` on the standard chart, distinct from `openingBalanceEquity` (`3-9000`), and overridable in Settings → Account Defaults
- **New `FiscalYearClose` model** recording the year, its closing entry, and who closed it. Deliberately not an `AccountingPeriod` row: periods are monthly and the table forbids overlapping ranges, so a year-spanning period would collide with all twelve of its own months. `closingEntryId @unique` is the idempotency token — two concurrent closes race to insert and the loser gets a 409
- **Reopening deletes the closing entry** rather than reversing it, inside one transaction; the `FiscalYearClose` row cascades from the entry, so the lock and the entry cannot drift apart. The year's monthly periods stay closed — reopen those separately. The audit row keeps the deleted entry number and the previous closer
- **`POST /api/v1/fiscal-year/close`**, **`/reopen`**, and **`GET /close-preview`** — the preview drives the confirm modal *and* is re-checked by the close route, so the button can never offer a close the API refuses

### ✨ Added — Month-end close
- **Close and reopen a monthly accounting period** from Company Setup → Accounting Periods. Closing is what makes `assertPeriodOpen` start refusing any post, edit, or void dated inside the period; reopening lifts it again. Both are gated on SETTINGS/edit and take the same `FOR UPDATE` row lock the guard's `FOR SHARE` conflicts with, so a post can never slip through a half-closed period
- **A real close audit trail** — `AccountingPeriod.closedAt` / `closedById` (nullable, plus a `closedBy` relation), stamped on close and cleared on reopen, and shown in the period table. The reopen audit-log row carries `previouslyClosedById` so the trail survives the stamp being cleared
- **`POST /api/v1/accounting-periods/reopen`** — new route. **`POST /api/v1/accounting-periods/generate`** — backfills a fiscal year's twelve monthly periods from the same `buildFiscalYearPeriods` the company bootstrap uses. Idempotent: existing months are skipped by name *and* by date overlap, so re-running is safe
- **Pre-close checklist in the confirm step** — the existing `close-checklist` endpoint now drives the modal, showing unposted journals, unreconciled bank lines, pending approvals and overdue invoices before you commit

### 🚑 Fixed
- **The pre-close check never actually checked** — both the close route and the checklist counted unposted journals with `where periodId = <period>`, but `JournalEntry.periodId` is only populated when a client explicitly supplies it on a manual journal. Every automatic posting path (invoices on send, bills, payments, returns, depreciation, payroll) leaves it null, so the count was almost always 0 and a period could be closed straight over its unposted work. Membership is now resolved by **date**, the same rule `assertPeriodOpen` enforces on the write side (`lib/period-close.ts`)
- **Company Setup invented period statuses** — the table rendered twelve rows derived from `fiscalYearStart` and labelled any month before the current one "Closed", a claim the database never agreed with, while "Regenerate Periods" only rebuilt that fabricated list client-side. Both are replaced by real data and a real generate action
- **The seed created no accounting periods** — `prisma/seed.ts` builds the demo org by hand rather than through `bootstrapOrganization`, so it skipped them entirely and month-end close had nothing to operate on in dev or e2e

### 🧹 Removed (dead code)
- **28 unreferenced source files deleted (~2,600 lines)** — leftovers from the JS→TS migration and successive UI rewrites that still type-checked and still built, because an unimported file is perfectly valid TypeScript. The bulk is the pre-database client state layer: nine zustand stores (`useAPPaymentStore`, `useBankingStore`, `useCustomerStore`, `useGLStore`, `useIntegrationStore`, `useInventoryStore`, `usePaymentStore`, `useReturnStore`, `useVendorStore`), the `stores/index.ts` barrel, and `useInvoiceWorkbenchStore` + `data/invoiceWorkbenchData.ts` — all superseded by the API hooks. Plus nine superseded components (`DocumentTabBar`, `DocumentActionBar`, `Tabs`, `SplitButton`, `JournalDetailModal`, `InvoiceWorkbenchLayout`, `ResetPasswordModal`, `SettlementCard`, `ReportPrintTemplate` — the tab bars replaced by `TwoLevelTabBar`), two duplicate report views (`reports/APAging.tsx`, `reports/CashFlow.tsx`, both reimplemented inside `Reports.tsx`), and `utils/taxCalculations.ts`, `utils/validation.ts`, `hooks/useDocumentTabs.ts`, `views/ap/PullFromPoModal.tsx`, `pos/views/ExceptionsView.tsx`

### ✨ Added
- **Dead-module gate** (`src/__tests__/module-reachability.test.ts`) — walks the import graph from every real entry point (both Vite mains, the middleware, instrumentation, the seed, every App Router `route.ts`/`page.tsx`, every test) and fails when a source file is reachable from none of them. Runs inside `npm test`, no extra CI infra. Ratchets both ways like the tenant-isolation gate: a new unreferenced file fails, and a baselined file that becomes referenced again must leave the list. The baseline is empty — `.d.ts` files are filtered out as ambient, so every future entry is real debt
- **Company picker is now the first screen after sign-in** (Accurate-style database list) — previously it only appeared for accounts belonging to more than one company, so a single-company user was dropped straight into the workspace and never chose anything. The gate is now the tab's own company pin: a fresh sign-in always picks (single-company accounts see a one-row list), while reloads and in-app navigation go straight through. `shouldShowCompanyPicker` in `src/lib/companyPicker.ts` is the single definition, shared by `ProtectedRoute` and the picker
- **A company can be created from the picker** — the "New company" form bootstraps the standard template (Indonesian COA, main warehouse, default roles, open periods) and drops you straight into the new company. Creation previously lived only in Settings → Companies, which sits behind an active company

### 🚑 Fixed
- **A user with no company could not get anywhere** — `POST /auth/login` refused them outright ("No organization found for user"), and even past that, `POST /api/v1/organizations` sat behind the middleware's active-org gate, so the first company could never be created through the app. Login now issues an identity-only session (empty membership list, `needsOrgSelection: true`) for an ACTIVE account, and company creation is exempt from the org gate via `isOrgOptionalPath`. Tenant-scoped routes still fail closed on that session — `resolveActiveOrg` rejects an empty membership list, and the middleware strips any client-supplied `x-org-id`/`x-role-type` rather than passing them through
- **Company creation authority no longer depends on the tab's active company** — the route reads the caller's memberships from the database (ADMIN of any company, or no company yet, plus an ACTIVE account) instead of trusting the `x-role-type` header, which is absent for exactly the two callers who need this route: a first-time user, and an admin sitting on the picker. A role revoked since the token was issued now takes effect immediately
- **The company pin survived in memory when `sessionStorage` throws** (Safari private mode, blocked site data) — without it the widened picker gate would have bounced such a browser back to the picker after every selection, forever
- **The new-company form's labels were not associated with their inputs** — the shared `Input` only wires `htmlFor` when given an `id`
- **Two imports still addressed `.ts` files by a `.js` extension** (`src/main.tsx`, `lib/__tests__/auth.test.ts`) — a JS→TS migration leftover the bundler papered over
- **A stale `[Unreleased]` note credited Banking's tab bar to `DocumentTabBar`** — Banking is a workspace document module rendered through `TwoLevelTabBar`; the component it named no longer exists

### 🎨 Changed (UI consistency)
- **Banking rebuilt on the standard workbench anatomy** — full-width `PageHeader` (single Export CSV action), Transfer / Payment / Receive actions on the list pane, and an in-page dense detail view (Summary / Audit tabs) matching Payments/Invoices; account cards remain as account filters with a dashed "+ Add Account" ghost card; standalone filter card gains a date-range filter and the table a record count
- **Bank statement import & line matching moved to the Reconciliation page** — rendered with the shared `Table`; manual matching is now a `SearchableSelect` over unmatched transactions (same-amount suggestions first) instead of a free-text transaction-ID input

### 🚑 Fixed
- **Bank statement matching was silently broken** — UI compared statuses against `Matched`/`Unmatched` while the API returns enum `MATCHED`/`UNMATCHED`, so Match buttons and the unmatched banner never appeared; statuses now normalized in `useBanking`
- **Creating bank transactions failed validation** — the form sent lowercase `status`/`taxType` values rejected by the API's zod enums
- **Manual match called a nonexistent endpoint** — now uses the real `PUT /bank-statements/:lineId`; `GET /bank-statements` no longer requires `bankAccountId` and gains a `?statementId=` mode that returns a statement with its lines (the UI previously expected lines the API never returned)
- **Statement line dates shifted back a day** across timezones — full ISO timestamps now preserved
- **Banking RBAC** — viewing a transaction no longer requires create permission

---

## [1.1.0] — 2026-06-11

### 🚑 Fixed
- **Blank white page on boot** — `index.html` still pointed at `/src/main.jsx`, which was renamed to `main.tsx` during the TypeScript migration; the app rendered nothing
- **Dev tooling guarded against stale agent worktrees** — Vite watcher and Vitest now ignore `**/.claude/**`, `dist`, `.next`; the test suite previously ran 19 duplicate copies of itself (2,880 tests instead of 167) with 56 phantom failures
- **"Bayar di tempat" now maps to COD** for marketplace payment imports

### ✨ Added
- **TikTok Shop order import** — the marketplace import wizard (AR → Invoices → Import) now parses TikTok Shop "Semua pesanan" / OrderSKUList exports alongside Shopee reports: English headers aliased onto the shared parser, field-description row skipped, unit price derived from SKU subtotal ÷ quantity, DANA/OVO/GoPay mapped to E-Wallet; wizard copy follows the selected shop's platform. Validated against real Cultusia exports (5,390-row full export and weekly BALANCE file)
- **PPN tax split on credit/debit notes** — new `taxAmount` column on `CreditNote`/`DebitNote`; applying a note now reverses Output Tax (DR arTax) / Input Tax (CR apTax) instead of burying the tax in the return expense; note-level `taxAccountId` overrides the org default
- **Sales Orders: Export CSV** action (previously missing vs Invoices)

### 🎨 Changed (UI consistency)
- **Route-level code splitting** — all 66 views now lazy-load via `React.lazy`; first paint no longer pulls ~280 modules
- **One workbench anatomy** — Sales Orders, Invoices, Payments, Returns & Credits, and Customers all share the same `PageHeader` (title + subtitle + actions) above the shared `DocumentTabBar`; three hand-rolled tab-bar copies removed
- **Sales Order form rebuilt on the Invoice form's layout** — compact single-row header, Item Details / Logistics & Notes tabs, quick-search bar to add items, right-aligned totals card; data model and save logic unchanged
- **Recurring Billing** — Recurring Invoices and Subscriptions merged into one page with Invoice Templates / Subscriptions / Plans tabs; `/ar/subscriptions` redirects to `/ar/recurring?tab=subscriptions`; sidebar trimmed by one entry

---

## [1.0.0] — 2026-03-22

### 🎉 First Production-Ready Release — Phase 1.1 + 2.4 Complete

#### Audit Log
- **`logAudit()` wired into all 38 API route handlers** — every POST (CREATE), PUT (UPDATE), and DELETE operation across all modules now writes a fire-and-forget audit record to PostgreSQL
  - Modules covered: invoices, AR/AP payments, bills, purchase orders, customers, vendors, accounts, journal entries, items, stock adjustments, bank accounts, bank transactions, employees, customer categories, credit/debit notes, sales/purchase returns
- **`/api/v1/audit-logs` endpoint** — list audit events per org with filtering
- **`AuditLogPanel.jsx`** — reusable UI panel showing audit history for any entity
- **`useAuditLog.js`** — React Query hook for fetching audit events

#### RBAC Route Enforcement
- **`PermissionRoute` component** (`src/components/auth/PermissionRoute.jsx`) — wraps protected routes; redirects to `/403` if the current user lacks the required `moduleKey`/`action` permission
- **`Forbidden.jsx`** (`src/pages/Forbidden.jsx`) — polished 403 page with smart fallback navigation (tries the first permitted module before falling back to dashboard)
- **All module routes in `App.jsx` wrapped** with `PermissionRoute` — direct URL navigation to restricted pages now redirects to `/403` instead of rendering the page

#### Data Migration Tool
- **`DataMigrationPanel.jsx`** in Settings — one-click migration of existing localStorage Zustand data to PostgreSQL
  - Migrates: customers, vendors, inventory items (with field mapping/normalization per entity)
  - Per-store progress indicators, error reporting, and idempotent (safe to re-run)

#### Per-Action UI Enforcement
- **`useModulePermissions(moduleKey)` hook** (`src/hooks/useModulePermissions.js`) — returns `{ canView, canCreate, canEdit, canDelete }` derived from the authenticated user's role permissions
- **All 20+ list and form pages wired** — Create / Edit / Delete buttons are disabled (with `opacity-60 cursor-not-allowed`) when the user lacks the required permission; no silent failures
  - Covered: Invoices, Sales Orders, Customers, Customer Categories, AR Payments, Credit Notes, Sales Returns, Bills, Purchase Orders, AP Payments, Debit Notes, Purchase Returns, Vendors, Chart of Accounts, Journal Entries, Banking, Items, Inventory Adjustments, Employees

#### Document-Level Permissions (Invoice Ownership)
- **`InvoiceAccessScope` enum** added to Prisma schema (`ALL` | `OWN`) — roles can be restricted to seeing only their own invoices
- **`invoiceAccessScope` field** on the `Role` model — Admins always get `ALL`; custom roles default to `ALL` but can be set to `OWN`
- **`createdById` field** on `SalesInvoice` — tracks which user created each invoice for ownership filtering
- **`lib/document-access.ts`** — `getInvoiceAccessContext()` server utility that resolves the user's scope from the DB; `AccessError` class for 403 responses
- **`useAuthStore`** updated — `hasPermission(moduleKey, action)` method; `invoiceAccessScope` and `permissions[]` populated from API `/auth/me` response; `hasModulePermission` standalone utility exported

#### Seed Data
- **Cashier role** added to `prisma/seed.ts` — `roleType: CUSTOM`, `invoiceAccessScope: OWN`, permissions: Dashboard (view), AR Invoices (view/create/edit), Customers (view), AR Payments (view/create); working hours Mon–Sat 08:00–18:00

#### Loading Skeletons
- **`LoadingSkeleton.jsx`** — `SkeletonBlock` and `TableSkeleton` components for consistent loading states
- Applied to Banking and Chart of Accounts pages

### 🔄 Changed
- ROADMAP.md updated: all v1.0 items marked complete; version bumped to v1.0.0

---

## [Unreleased] — Roadmap

Features planned for upcoming releases.

### Core items from the original plan — implemented
- Inventory valuation (FIFO/weighted average/COGS), bank statement import/reconciliation, note/return backend routes and vendor categories are implemented. This historical list no longer represents release blockers; use the current Unreleased section and ROADMAP release-validation checklist.

### 🟡 Beauty Clinic
- Service packages — bundle multiple treatments at one price
- Practitioner / therapist tracking on invoices
- Recurring billing for treatment plans
- Duration and room fields on service-type inventory items

### 🟡 E-Commerce
- Marketplace fee auto-posting per platform (Shopee, Tokopedia, TikTok, Lazada)
- Shipping cost field per order/invoice
- Multi-warehouse inventory (stock split by location)
- COGS costing method — FIFO or Weighted Average
- Sales channel dimension in reports
- Bulk invoice import from CSV / marketplace export

### 🟡 Offline Store (Beauty & Pharmacy)
- Batch number & expiry date tracking on inventory items
- Expiry date alerts and low-stock notifications
- BPOM / product registration number field on items
- Multi-price tier — wholesale vs. retail selling price
- Supplier price list / purchase price history
- Stock opname / physical count module

---

## [0.9.0] — 2026-03-22

### ✨ Added — Frontend → Backend Connection (All Modules Wired)
- **All 6 core modules now read/write via React Query hooks** — Banking, GL, AR, AP, Inventory, HR fully wired to PostgreSQL backend
- Hook files: `useBanking.js`, `useGL.js`, `useAR.js`, `useAP.js`, `useInventory.js`, `useHR.js` (all in `src/hooks/`)
- **13 list pages** read from API via `useQuery`; **10 form pages** write via `useMutation`
- Field normalization in hooks: uppercase API enums ↔ title-case UI values; Prisma Decimal coerced to Number; API-generated IDs used as display IDs
- **Sub-module API routes + hooks** — Credit Notes, Debit Notes, Sales Returns, Purchase Returns, Customer Categories, Warehouses
  - 12 new route files in `src/app/api/v1/` (credit-notes, debit-notes, sales-returns, purchase-returns, customer-categories, warehouses)
  - `useReturns.js` hook with full CRUD for all sub-modules + warehouses + customer categories
  - All 11 pages previously importing from `mockData` now use React Query hooks — **zero mockData imports remain in pages/**
- **Error boundaries** — `ErrorBoundary` component with `PageErrorFallback` and `WidgetErrorFallback` variants
  - Wraps entire App router, Dashboard page, and each dashboard widget independently
- **Unit tests** — Vitest installed; 26 tests passing for `formatters.js` and `shopeeImport.js`

### 🐛 Fixed
- **`formatIDR('not-a-number')` returned `'RpNaN'`** — now safely coerces to `Rp0,00` (caught by new test suite)

### 🗑️ Removed — Dead Code Cleanup
- Deleted `src_vanilla/` — legacy vanilla JS codebase (unused since Tailwind migration)
- Deleted empty `src/components/Customers/` directory
- Deleted `PLAN-roadmap-sync-landing-pages.md` — stale execution plan

### 🔄 Changed
- **Manufacturing/BOM moved to separate project** — will be developed as MSM Manufacturing, a standalone premium add-on integrating via API
- Updated ROADMAP.md to reflect v0.9.0 status and manufacturing separation

---

## [0.8.1] — 2026-03-06

### ✨ Added
- **Google OAuth sign-in (credential flow)** integrated end-to-end:
  - Frontend Google provider + sign-in button wiring on Login page (`@react-oauth/google`)
  - Backend endpoint `POST /api/v1/auth/google` verifies Google ID token via `google-auth-library`
  - Successful Google sign-in now issues the same JWT httpOnly cookie session (`msm_token`) as email/password login
  - Access is restricted to already-provisioned users in the database (no implicit auto-registration)

### 🔄 Changed
- **Login page UI refresh** with a cleaner modern/minimalist layout:
  - New responsive split layout (brand/content panel + focused auth card)
  - Updated spacing, hierarchy, and copy for faster scan/readability
  - Kept current theme token system and existing auth form components for consistency

### 🐛 Fixed
- **Google login visibility/config confusion**:
  - Clarified and wired required env vars for both apps (`GOOGLE_CLIENT_ID`, `VITE_GOOGLE_CLIENT_ID`)
  - Google sign-in section now appears correctly when frontend env is configured

## [0.5.1] — 2026-02-25

### 🐛 Fixed — Remaining Tier 1 Form Save Gaps

#### BankingActionForm.jsx
- `handleSave()` now persists data to `useBankingStore` before navigating
  - **Transfer / Expense / Income** actions → calls `addTransaction()` with a properly structured transaction record (signed amount, type, accountId, taxType, costCenter, reference, etc.)
  - **Add Account** action → calls `addBankAccount()` with the new account object

#### SalesReturnForm.jsx
- On "Save & Create Credit Note", now calls `useReturnStore.addSalesReturn()` (or `updateSalesReturn()` in edit mode) to persist the return record with status `'Pending Credit Note'` before navigating to the credit note form

#### PurchaseReturnForm.jsx
- On "Save & Create Debit Note", now calls `useReturnStore.addPurchaseReturn()` (or `updatePurchaseReturn()` in edit mode) to persist the return record with status `'Pending Debit Note'` before navigating to the debit note form

#### Dashboard.jsx
- Replaced all hardcoded mockData stats and recent invoices with live data from Zustand stores:
  - **Cash on Hand** → `useBankingStore.bankAccounts` balance sum
  - **Overdue Invoices** → `useInvoiceStore.invoices` filtered by `status === 'Overdue'`
  - **Net Cash Flow (YTD)** → `useBankingStore.transactions` summed for current year
  - **Recent Invoices table** → last 5 invoices from `useInvoiceStore`, sorted by date descending
  - Added "View All" button on Recent Invoices card → navigates to `/ar/invoices`

---

## [0.5.0] — 2026-02-25

### ✨ Added — Tier 1: Complete Edit Routes & Store Connections

#### Edit Routes
- **`/ar/payments/edit`** — AR Payments now has a dedicated edit route (previously incorrectly reused `/new`)
- **`/ar/credits/edit`** — AR Credit Notes edit route added
- **`/ap/payments/edit`** — AP Payments edit route added
- **`/ap/debits/edit`** — AP Debit Notes edit route added
- **`/gl/journals/edit`** — GL Journal Entries edit route added; list view's View/Edit button navigates to edit form populated with the selected entry

#### Store Connections (Data Persistence)
- **`usePaymentStore` seeded** — was previously initialized as `payments: []` (empty); now seeded with `arPayments` from mockData so AR Payments list shows data on first load
- **`useBankingStore` — transactions added** — store now holds a `transactions` array with seed data + full CRUD (`addTransaction`, `updateTransaction`, `deleteTransaction`, `getTransactionById`); store version bumped to `2`
- **`Banking.jsx`** — accounts now read from `useBankingStore` (was `initialAccounts` from mockData); transactions read from `useBankingStore.transactions` (was hardcoded `MOCK_TRANSACTIONS` constant)
- **`AR Payments.jsx`** — payments list now reads from `usePaymentStore` (was `arPayments` from mockData)
- **`AR PaymentForm.jsx`** — on save, calls `addPayment` (create) or `updatePayment` (edit) on `usePaymentStore`; loads existing payment from store in edit mode
- **`AR CreditNotes.jsx`** — `creditNotes` and `salesReturns` now read from `useReturnStore` (was mockData)
- **`AR CreditNoteForm.jsx`** — on save, calls `addCreditNote` or `updateCreditNote` on `useReturnStore`
- **`AP Payments.jsx`** — payments list now reads from `useAPPaymentStore` (was `apPayments` from mockData)
- **`AP PaymentForm.jsx`** — on save, calls `addPayment` or `updatePayment` on `useAPPaymentStore`; loads existing payment from store in edit mode
- **`AP DebitNotes.jsx`** — `debitNotes` and `purchaseReturns` now read from `useReturnStore` (was mockData)
- **`AP DebitNoteForm.jsx`** — on save, calls `addDebitNote` or `updateDebitNote` on `useReturnStore`
- **`JournalEntries.jsx`** — entries now read from `useGLStore.journalEntries` (was hardcoded `INITIAL_ENTRIES` array); `totalDebit`/`totalCredit` computed live from entry lines
- **`JournalEntryForm.jsx`** — on Save Draft, calls `addJournalEntry`/`updateJournalEntry` with `status: 'Draft'`; on Post Entry, same with `status: 'Posted'`; in edit mode, loads existing entry lines and header from `useGLStore`

### 🐛 Fixed
- **AR Payments Edit button navigated to `/ar/payments/new`** instead of a proper edit route — now uses `/ar/payments/edit`
- **AP Payments Edit button navigated to `/ap/payments/new`** — now uses `/ap/payments/edit`
- **AP Debit Notes Edit button navigated to `/ap/debits/new`** — now uses `/ap/debits/edit`
- **AR Credit Notes Edit button navigated to `/ar/credits/new`** — now uses `/ar/credits/edit`
- **Journal Entries had no edit navigation at all** — View/Edit button in list now navigates to `/gl/journals/edit` with entry data
- **Banking.jsx had no persistence** — bank accounts and transactions were reset on every page refresh; now persisted via Zustand `msm-banking` store (version 2)

---

## [0.4.0] — 2026-02-25

### ✨ Added — Reports: Period Selection & Comparison
- **Balance Sheet & P&L period selector** — both reports now have a date range control (This Month / Quarter / Year / Custom etc.). Previously they showed only the static opening-balance snapshot regardless of period
- **Compare Period toggle** on Balance Sheet & P&L — click "⇄ Compare Period" to enable side-by-side comparison mode:
  - **Period A** selector (left) — primary period
  - **Period B** selector (right) — comparison period, defaults to the previous equivalent (e.g. Last Year when A = This Year)
  - Side-by-side columns: Period A amount | Period B amount | Variance (±) | % Change
  - Variance colored green (positive) / red (negative)
- Supports all comparison types out of the box: **Quarter vs Quarter**, **Year-over-Year**, **Month vs Month**, or any two custom date ranges
- **Period-aware balance computation** (`computePeriodBalances`) — derives account balances for any date range by applying journal entry debit/credit movements on top of the opening balance snapshot; Balance Sheet and P&L now correctly reflect the selected period instead of always showing all-time balances
- All journal entries now read from **`useGLStore`** (persisted) instead of `mockData` seed — new entries posted via Journal Entries form will appear immediately in all reports
- **`isInRange` memoized with `useCallback`** — fixes stale-closure bug where GL Detail, Sales, and Aging reports didn't properly re-filter when date range changed

### 🐛 Fixed
- **Balance Sheet & P&L ignored period filter** — `showDateFilter` excluded them so the date selector never appeared and `buildGroupedRows` always used static `accountBalancesById`
- **`glDetail` useMemo had wrong dependency** — `isInRange` was a plain function defined inside render, not listed as a dependency, so GL Detail never updated when period changed
- **`filteredSalesLines` missing `salesLines` in deps array** — caused stale data when store updated

---

## [0.3.0] — 2026-02-25

### ✨ Added
- **Purchase Order (PO) module** — full CRUD: PO list, POForm (create/view/edit), Zustand store with persist (`msm-po-storage`)
- **Inventory Adjustments** — full CRUD: Adjustments list, AdjustmentForm (create/view/edit), connected to `useInventoryStore`
- **AP Aging Report** — overdue payables breakdown by bucket (Current / 1–30 / 31–60 / 61–90 / 90+), tab added to Reports page
- **Cash Flow Statement** — direct method, segregates operating inflows vs outflows, tab added to Reports page
- **Tax Configuration (PPN 11%)** — `useSettingsStore` with `taxSettings` (rate, enabled, inclusiveByDefault); Settings page has tax UI; InvoiceForm and POForm read global tax rate
- `useSettingsStore` and `usePurchaseOrderStore` added to `src/stores/index.js` central export
- Purchase Orders nav item added to Accounts Payable sidebar section
- Inventory Adjustments nav item added to Inventory sidebar section
- `/ap/pos`, `/ap/pos/new`, `/ap/pos/edit` routes registered in App.jsx
- `/inventory/adjustments`, `/inventory/adjustments/new`, `/inventory/adjustments/edit` routes registered in App.jsx

### 🐛 Fixed
- **`agingInvoices` not imported in `Reports.jsx`** — AR Aging tab crashed at runtime with `ReferenceError: agingInvoices is not defined`; now read from `useReportStore`
- **`salesLines` pulled from `mockData` in `Reports.jsx`** — Sales by Item / Sales by Customer tabs used stale hardcoded data; now read from `useReportStore` (persisted)
- **`Inventory.jsx` used hardcoded `MOCK_ITEMS`** — list page ignored the Zustand store entirely; now reads from `useInventoryStore`; stock status computed from `openingStock` qty
- **`InventoryForm.jsx` never saved to store** — `handleSave` only navigated away without persisting; now calls `addProduct` (create) or `updateProduct` (edit) on `useInventoryStore`
- **`InventoryForm.jsx` item lookup used `INVENTORY_ITEM_SEED`** — edit mode couldn't find items added via the form; now looks up from store first, seed as fallback

---

## [0.2.0] — 2026-02-25

### ✨ Added
- **Tailwind CSS v4** fully integrated with `@tailwindcss/vite` plugin
- Custom design token system via `@theme` block in `index.css` — colors, font sizes, radii, shadows all tokenized
- `tailwind-modules.css` — component-layer CSS using `@layer components` + `@apply` for shared patterns (`form-label`, `grid-12`, `invoice-panel`, `dense-*`, `filter-bar`, `workbench-doc-tab`, `banking-*`, etc.)
- `fcBase` and `fcSmInline` reusable Tailwind class strings for form controls across all form pages

### 🔄 Changed
- **All pages and components migrated from vanilla CSS to Tailwind** — Layout, Sidebar, Dashboard, GL, AR, AP, Inventory, Banking, Reports, Settings, CompanySetup, Integrations
- `grid-12` moved from `layout.css` into `tailwind-modules.css` as a proper `@layer components` block
- `col-span-*` now uses Tailwind v4 built-ins (no longer custom-defined)
- `ar-module`, `ap-module`, `settings-module`, `container-full-width` consolidated into `tailwind-modules.css`

### 🗑️ Removed
- `src/styles/layout.css` — deleted; all active classes migrated or superseded by Tailwind
- Dead CSS from `tailwind-modules.css`: `form-control`, `form-control-sm`, `form-group`, `form-feedback`, `invalid-feedback`, `btn`, `btn-primary`, `btn-secondary`, `btn-tertiary`, `btn-danger`, `btn-medium`, `btn-small`, `btn-large`, `btn-icon`
- `@import './styles/layout.css'` removed from `index.css`
- Previously removed in earlier cleanup: `variables.css`, `reset.css`, `typography.css`, `main.css`

### 🐛 Fixed
- Missing named imports in `Customers.jsx`, `Bills.jsx`, `Vendors.jsx` causing runtime errors on load

---

## [0.1.0] — Initial Build

### ✨ Added
- **General Ledger** — Chart of Accounts with account hierarchy, Journal Entries with balanced debit/credit validation
- **Accounts Receivable**
  - Invoices list + Invoice workbench (multi-tab: Items, Logistics, Attachments, Audit/Journal)
  - Invoice form with line items, discount, tax, numbering modes
  - AR Payments — apply to invoices, discount/penalty adjustment
  - Credit Notes — issue credits against customers
  - Sales Returns — process returned goods
  - Customers list + Customer form (contact, credit limit, payment terms)
  - Customer Categories
- **Accounts Payable**
  - Bills list + Bill form
  - AP Payments — apply to bills, discount/penalty adjustment
  - Debit Notes — issue debits against vendors
  - Purchase Returns — process returned purchases
  - Vendors list + Vendor form
- **Inventory** — item list with stock status, item form (SKU, category, type, unit, cost/price, margin preview, GL account mapping)
- **Banking** — bank account overview, transaction list, transfer/expense/income/account forms
- **Reports** — Balance Sheet, Profit & Loss, Trial Balance, GL Detail, Sales by Item, Sales by Customer, AR Aging (with period presets and custom date range)
- **Company Setup** — company info, NPWP, PKP status, fiscal year, accounting periods
- **Settings** — company info, credit limit config, security roles, notification preferences
- **Integrations** — e-commerce shop connections (Shopee, TikTok, Tokopedia, Lazada) with customer and settlement account mapping
- **Dashboard** — KPI cards (Cash on Hand, Overdue Invoices, Net Profit YTD), recent invoices table
- Indonesian Rupiah (IDR) formatting throughout — `formatIDR` and `formatDateID` utilities
- Zustand stores for AR, AP, GL, Inventory, Banking state management
