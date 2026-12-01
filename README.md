# Saleem Super Store — Retail Management & POS System

Electron desktop application for supermarket billing, inventory, purchasing,
credit, payroll, accounting and reporting. **Full v1 implementation of PRD v1.1
(Phases 1–4)** plus the **Store Front Operations feature pack** (salesperson
logins & role-based access, camera/photo barcode scanning, hardware scanner
wedge, printable barcode label sheets, operator-named receipts) — offline-first,
PKR currency, Windows-ready.

## Feature pack — Store Front Operations

| Area | Delivered |
| --- | --- |
| **Users & roles** | Multi-user login beside the Admin (migration v4 `users` table, salted scrypt per user). **Admin** owns everything; **Salesperson** can bill at the POS, hold carts and see **their own invoices only** — every privileged IPC channel (catalogue writes, stock, purchasing, finance, reports, settings, users, backups) rejects salesperson sessions with a `FORBIDDEN` error, enforced in the main process, not just hidden in the UI |
| **User management** | Settings → Users & roles (admin only): add users, reset passwords, deactivate/reactivate; last-active-admin and self-deactivation guards; demo salesperson `bilal / bilal123` is seeded |
| **Operator attribution** | Invoices record the signed-in operator (`created_by`), Sales History gains an Operator column + “my invoices only” filter (pinned for salespersons), receipts print the operator name, audit entries record the acting user |
| **Camera & photo scanning** | POS → 📷 Scan opens a live camera decoder (ZXing: EAN-13/EAN-8/UPC-A/UPC-E/Code128/Code39) with beep feedback; a **Scan from photo** fallback decodes a label photo through the same reader; manual entry stays available |
| **Hardware scanner wedge** | USB/Bluetooth “keyboard-wedge” scanners are captured **anywhere on the POS screen** (rapid digit bursts + Enter, human typing ignored) — no need to focus a field first |
| **Barcode label printing** | Products → 🏷 Labels: live EAN-13 preview (own spec-exact encoder in `src/shared/ean13.ts`), copy count, A4 label sheets (46×25 mm, 4×10 per page, dashed cut guides, store name + price) to printer or PDF |
| **EAN-13 correctness** | All demo barcodes are now check-digit-valid EAN-13s (e.g. rice `8001234500016`) so printed labels scan on real hardware |
| **Store branding** | The official **Saleem Super Stores logo** (embedded in `src/shared/logo.ts`) appears in the app UI (login card + sidebar) and at the top of **every printed receipt** — 58/80 mm thermal and A4 layouts, on-screen preview, thermal/PDF print — logo is 30/36/44 mm wide respectively, centred above the store name |

## What is included (PRD coverage)

### Phase 1 — Foundation
| Area | Delivered |
| --- | --- |
| **Admin login** (SYS-03) | First-run admin setup, salted scrypt password hash, session token in the main process, idle auto-lock, lock button (Ctrl+L) |
| **Products** (INV-01..04) | Product master (SKU, category, brand, supplier, cost, price, tax, units, reorder level, location), multiple barcodes per SKU, auto-generated internal EAN-13 codes, pack conversions, CSV import with validation preview, CSV export, archive (never delete with history) |
| **Inventory** (INV-05..09) | Complete stock ledger with running balances, batch/expiry tracking with FEFO allocation, expired stock blocked from sale, damage/expiry write-offs to quarantine buckets, physical count sessions with variance posting, low/out-of-stock/near-expiry/expired/slow-moving alerts, moving weighted-average costing and valuation |
| **POS** (POS-01..POS-09) | Draft cart starts on first scan, keyboard-wedge scanner support, unknown-barcode alert, manual search (name/SKU/barcode/category), decimal quantities, line/invoice discounts, tax categories, **split payments (cash/card/bank/wallet/credit)**, change calculation, hold/resume carts, invoice history with duplicate printing and PDF |
| **Checkout integrity** (POS-06) | One atomic SQLite transaction per sale (invoice, items, payments, stock movements, ledger entry), idempotent retry protection via cart token, overselling blocked, price-override reasons audited, below-cost confirmation |
| **Receipts** (POS-07) | 58 mm / 80 mm thermal and A4 layouts with the store logo at the top, duplicate marker on reprints, PDF fallback |
| **Backups** (SYS-05) | Manual + scheduled `VACUUM INTO` backups, retention pruning, integrity verification, restore-with-restart, backup history |
| **Audit trail** (SYS-04) | Every sensitive action logged — cannot be edited or deleted from the app |

### Phase 2 — Operations
| Area | Delivered |
| --- | --- |
| **Purchase orders** (PUR-01) | Draft → approved lifecycle, line items with expected date, receiving status tracking (ordered / partially received / received / cancelled) |
| **Goods receipts** (PUR-02) | One atomic receiving document that doubles as the supplier purchase invoice: reference, invoice & due dates, delivery charges, unit costs, batch/expiry capture; stock posts only when the receipt commits; duplicate supplier invoices blocked |
| **Supplier payments** (PUR-03) | Partial payments against receipts or on account, paid/outstanding/partial status, overpay blocked |
| **Supplier returns** (PUR-04) | Stock out with reason, settlement by supplier credit or cash/card refund |
| **Supplier ledger** (§4.2) | Full ledger with opening payable, invoices, payments, returns, closing balance, ageing by due date (current / 1–30 / 31–60 / 60+) and printable statements |
| **Customers** (CRM-01..03) | Profiles with optional registration (walk-ins stay default), opening balances, credit limits, credit sales with due dates, credit-limit enforcement, partial collections, customer ledger + ageing + printable statements |
| **Sales returns** (POS-10) | Locate original invoice, per-line remaining returnable quantities, refund at ORIGINAL prices/discounts/tax, resalable items restock to available, non-resalable to damaged quarantine, cash refund or credit note, invoices never deleted |
| **Cash shifts** (ACC-01..04) | Open shift with float + employee attribution, automatic drawer tracking of cash sales/refunds/collections/expenses/supplier & salary payments, cash in/out with reasons, close shift with expected vs counted and mandatory explanation for material differences, blind-count option, shift history with method totals |

### Phase 3 — Management
| Area | Delivered |
| --- | --- |
| **Employees** (HR-01, HR-05) | Profiles (job title, department, joining date, salary, emergency contact), offboarding keeps all history, employees are records — not logins |
| **Attendance** (HR-02) | Check-in/out with computed hours, present/late/absent/leave/half-day, audited corrections with reason |
| **Payroll** (HR-03) | Monthly periods, auto-generated payslips, overtime at 1.5× hourly, allowances/deductions/advances/bonus, approve → posts Salaries expense, pay → cash movement + audit, printable payslips |
| **Sales attribution** (HR-04) | Optional employee attribution on sales at checkout |
| **Expenses** (FIN-01) | Categories with chart-of-accounts mapping, paid/unpaid, unpaid settle later |
| **Double-entry ledger** (FIN-02) | Balanced journal entries for every financial event (sales, returns, receipts, payments, expenses, payroll, capital movements); unbalanced entries can never save |
| **P&L** (FIN-03, §6.2) | Net sales (excl. tax) − COGS = gross profit; − operating expenses = operating profit; margin %; exact PRD example verified by tests |
| **Cash flow** (FIN-04) | Cash/bank movements by source — deliberately distinct from profit |
| **Trial balance** (REP finance) | Debits = credits with a balanced indicator |
| **Dashboard** (DASH-01..03) | KPI cards (sales, invoices, gross/net profit, COGS, expenses, cash/bank, stock value, receivables, payables, low/expired), 14-day sales & profit trend, expense breakdown, payment mix, best sellers, recent invoices with drill-down, day/week/month/year ranges, last refresh |
| **Reports** (REP-01..03) | 28 reports: sales (by day/month, invoices, payment methods, products, categories, discounts, returns), inventory (stock, low stock, expiry, shrinkage), purchases (register, supplier-wise, returns, unpaid, ageing, outstanding orders), customers (sales, credit, ageing), finance (P&L, cash flow, expenses, trial balance), employees (attendance, payroll, shift closings) — all with CSV export |

### Phase 4 — Launch
| Area | Delivered |
| --- | --- |
| **Formal UAT protocol** (§9.1) | `scripts/uat-launch.ts` executes all 8 PRD acceptance scenarios end-to-end on a fresh seeded database — **33/33 steps pass** — and records the evidence in `docs/uat-figures.json` |
| **UAT & Launch Readiness Report** | `Saleem_Super_Store_UAT_Launch_Readiness_Report_v1.0` (.docx/.pdf): scenario evidence tables, defects found & fixed, owner reconciliation statement (P&L, trial balance, AR/AP, cash flow), launch checklist and release runbook |
| **User Guide & Training Manual** | `Saleem_Super_Store_User_Guide_v1.0` (.docx/.pdf): counter routine, stock, buying, credit, payroll, reports, backups, training plan and troubleshooting |
| **Windows installer config** (SYS-01..06) | electron-builder NSIS config verified (`npm run package:win` on a Windows PC produces the Setup.exe); hardware test-print & troubleshooting built into Settings → Receipts & hardware |
| **Launch hardening** | Fixed in UAT: backup history size display (snake→camel mapping), supplier ageing now allocates credit-settled returns FIFO so ageing reconciles with the ledger; idempotent `closeDatabase()`

## Tech stack

- **Electron** + **React 19** + **TypeScript** (electron-vite, Vite)
- **better-sqlite3** — local database in the user-data folder (WAL mode, 30+ tables)
- Secure by default: context isolation ON, node integration OFF, sandboxed renderer,
  allow-listed IPC channels, database access only in the main process

## Production notes

- **Clean-store go-live**: a packaged production install (`npm run package:win`
  → Setup.exe) starts with a **clean, empty store** — no demo data. The demo
  dataset seeds only in unpacked dev/preview runs (`npm run dev`) for
  evaluation and training. Overrides: `SSS_NO_DEMO_SEED=1` (never seed) or
  `SSS_DEMO_SEED=1` (always seed).
- **Store branding**: the official logo is embedded in `src/shared/logo.ts`
  (base64, no external image files) and prints at the top of every receipt
  (58/80 mm thermal and A4), plus the login card and sidebar.
- **Data location**: local SQLite database in the user-data folder
  (`C:\Users\<user>\AppData\Roaming\saleem-super-store\`), WAL mode, with
  scheduled `VACUUM INTO` backups (Settings → Backups).
- **Windows installer**: `npm run package:win` on a Windows PC produces
  `release/Saleem Super Store-1.0.0-Setup.exe` (NSIS, per-user install,
  desktop shortcut). If the better-sqlite3 native module complains about an
  ABI mismatch, run `npm rebuild better-sqlite3` and retry.
- **Go-live checklist**: create the Admin account → Settings (store name,
  address, currency, receipt paper + printer) → import real products
  (CSV) → enter opening stock → add salesperson accounts → enable scheduled
  backups → print a test receipt.

## Getting started

### Run in development

```bash
npm install
npm run dev        # electron-vite dev mode with hot reload
```

### Verify & build

```bash
npm run typecheck     # both node and web projects
npm test              # 191 automated checks
                      #   (40 Phase 1 + 80 Phase 2/3 + 38 feature pack
                      #    + 33 PRD §9.1 UAT protocol)
npm run build         # production build to out/
npm run package:win   # on a Windows PC: release/…-Setup.exe installer
```

> `npm run package:win` must run on Windows (electron-builder).

### First run

1. The app seeds a demo dataset on first launch (unpacked dev runs only —
   packaged production installs start with a clean store, see
   **Production notes**): ~39 supermarket products with
   PKR prices, a month of sales history, purchase orders & goods receipts with
   partial supplier payments, customers with credit sales and collections,
   employees with attendance, payroll (paid + current draft), expenses, an open
   cash shift with drawer movements, one held cart, and a demo salesperson
   account. The seed only runs when the database is empty.
2. Create the Admin account on the login screen (e.g. `saleem`). A seeded
   salesperson account `bilal / bilal123` is ready to try the restricted
   POS-only view — sign out with **Lock session** and back in as `bilal`.
3. Scan a barcode — e.g. `8001234500016` (Super Kernel Basmati Rice 5 kg) — and
   press **F2** to check out. Unknown barcodes raise a clear alert. Try the 📷
   Scan button for camera/photo scanning, or just fire a hardware scanner
   anywhere on the POS screen.
4. Shortcuts: **F2** checkout · **F4** hold cart · **Ctrl+L** lock session.
5. Try the full Phase 2 flow: **Purchases → approve PO → Receive goods → pay
   partially in Suppliers**, sell on credit in the POS (pick a customer, add a
   Credit payment), collect in **Customers**, then close the day in **Cash
   Shifts** and read the month in **Reports → Profit & Loss**.
6. Print shelf labels: **Products → 🏷 Labels** on any product row, choose the
   copy count, then print or save the A4 sheet.

### Real data

Use **Products → Import CSV** (headers: `sku,name,retail_price` required; optional
`category,brand,supplier,base_unit,purchase_cost,tax_category,reorder_level,
opening_stock,barcode,barcode2,batch_code,expiry_date`) or start with **+ New
product**. Delete the demo database first for a clean store: close the app and
remove `saleem-super-store.db` from the app data folder
(`C:\Users\<user>\AppData\Roaming\saleem-super-store\`).

## Project layout

```
src/
  main/              Electron main process — all business logic & database
    db/              connection, migrations v1–v4 (all phases + users), demo seed
    services/
      auth, settings, audit, backup, receipts         (Phase 1; auth: roles + users)
      products, inventory, pos                        (Phase 1)
      purchasing, customers, shifts, returns           (Phase 2)
      ledger, employees, finance, reports, dashboard  (Phase 3)
      labels                                           (feature pack: label sheets)
  preload/           contextBridge: one allow-listed invoke() function
  renderer/          React UI — 13 pages
    pages/           Dashboard, Pos, SalesHistory, Shifts, Products, Inventory,
                     Purchases, Suppliers, Customers, Employees, Expenses,
                     Reports, Settings
    components/      ui kit + ScanModal (camera/photo scan), LabelModal (labels)
    lib/             api client, ean13 encoder, scanner wedge, beep
  shared/            types + pure ean13 / scanner-wedge modules (main & renderer)
scripts/
  smoke-test.ts      40 Phase 1 checks
  test-phase23.ts    80 Phase 2/3 checks
  test-features.ts   38 feature-pack checks (roles, wedge, EAN-13 roundtrip)
  uat-launch.ts      33-check PRD §9.1 UAT protocol + reconciliation figures
docs/
  uat-figures.json   UAT evidence + launch reconciliation figures (generated)
```

## Key business rules implemented

- **Stock control equation** — closing stock = opening + receipts + resalable
  returns − sales − supplier returns − write-offs ± adjustments; every change is
  a ledger row with a running balance (PRD §3.3).
- **Atomic posting everywhere** — checkout, goods receipts, returns, payments,
  payroll and closing shifts each commit their document, stock movements and
  journal entry in one transaction or not at all.
- **Double-entry integrity** — every journal entry is balanced or the whole
  transaction rolls back; the trial balance check is part of the test suite.
- **PRD 4.4 controls** — receiving stock is not paying the supplier; a payment is
  never a sale/purchase; unposted drafts affect nothing; corrections are new
  documents (returns/credit notes), never edits of posted ones.
- **Moving weighted-average costing** — inbound stock re-costs the average,
  sales snapshot cost at sale time (COGS), returns reverse at original cost.
- **P&L follows PRD §6.2 exactly** — net sales exclude collected tax; paying a
  liability or owner drawings is not an expense; verified with the PRD's own
  example (10 @ 150, cost 100 → gross 500; expenses 200 → operating 300).
- **Ageing reconciliation** — on-account collections/credits are allocated FIFO
  against open invoices so subledgers, ageing and the trial balance agree.

## Decisions & notes

- The demo month shows a net loss — the seeded volume of sales is intentionally
  modest while salaries/rent are realistic; the P&L, cash flow and trial balance
  all reconcile exactly, and loss reporting is a required PRD case.
- Purchase tax on supplier invoices is recorded on the receipt but is not
  capitalised into unit cost (input-tax treatment); delivery charges post to
  Transport & Delivery expense.
- Overtime uses a 208-hour month basis at 1.5×; change `overtimeAmount()` in
  `employees.ts` if the store owner prefers another rule.
- Future PRD items (multi-terminal, loyalty, biometrics) remain excluded per
  PRD v1.1 §8.3. Staff logins — originally listed under §8.3 exclusions — were
  added by request in the feature pack with a deliberately small two-role
  model (Admin / Salesperson) that keeps the single-database, single-terminal
  architecture intact.
