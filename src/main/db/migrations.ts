// ─── Database migrations — Phase 1 schema (PRD sections 2, 3, 7) ────────────
import type { Database as DB } from 'better-sqlite3'

export const TS_DEFAULT = "(strftime('%Y-%m-%dT%H:%M:%fZ','now'))"

export interface Migration {
  version: number
  name: string
  up: (db: DB) => void
}

export const migrations: Migration[] = [
  {
    version: 1,
    name: 'phase1-core',
    up: (db) => {
      db.exec(`
      CREATE TABLE IF NOT EXISTS settings (
        key   TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS admin_account (
        id            INTEGER PRIMARY KEY CHECK (id = 1),
        username      TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        salt          TEXT NOT NULL,
        created_at    TEXT NOT NULL DEFAULT ${TS_DEFAULT},
        updated_at    TEXT NOT NULL DEFAULT ${TS_DEFAULT},
        last_login_at TEXT
      );

      CREATE TABLE IF NOT EXISTS audit_logs (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        ts         TEXT NOT NULL DEFAULT ${TS_DEFAULT},
        action     TEXT NOT NULL,
        entity     TEXT NOT NULL,
        entity_id  TEXT,
        old_value  TEXT,
        new_value  TEXT,
        reason     TEXT,
        actor      TEXT NOT NULL DEFAULT 'admin'
      );
      CREATE INDEX IF NOT EXISTS idx_audit_ts ON audit_logs(ts);

      CREATE TABLE IF NOT EXISTS tax_categories (
        id           INTEGER PRIMARY KEY AUTOINCREMENT,
        name         TEXT NOT NULL UNIQUE,
        rate_percent REAL NOT NULL DEFAULT 0 CHECK (rate_percent >= 0 AND rate_percent <= 100),
        is_default   INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS categories (
        id        INTEGER PRIMARY KEY AUTOINCREMENT,
        name      TEXT NOT NULL UNIQUE,
        parent_id INTEGER REFERENCES categories(id) ON DELETE SET NULL
      );

      CREATE TABLE IF NOT EXISTS suppliers (
        id            INTEGER PRIMARY KEY AUTOINCREMENT,
        name          TEXT NOT NULL,
        contact_person TEXT,
        phone         TEXT,
        email         TEXT,
        address       TEXT,
        payment_terms TEXT,
        notes         TEXT,
        is_active     INTEGER NOT NULL DEFAULT 1,
        created_at    TEXT NOT NULL DEFAULT ${TS_DEFAULT}
      );

      CREATE TABLE IF NOT EXISTS products (
        id                  INTEGER PRIMARY KEY AUTOINCREMENT,
        sku                 TEXT NOT NULL UNIQUE,
        name                TEXT NOT NULL,
        category_id         INTEGER REFERENCES categories(id) ON DELETE SET NULL,
        brand               TEXT,
        supplier_id         INTEGER REFERENCES suppliers(id) ON DELETE SET NULL,
        base_unit           TEXT NOT NULL DEFAULT 'pcs',
        avg_cost            REAL NOT NULL DEFAULT 0,
        retail_price        REAL NOT NULL DEFAULT 0 CHECK (retail_price >= 0),
        tax_category_id     INTEGER REFERENCES tax_categories(id) ON DELETE SET NULL,
        reorder_level       REAL NOT NULL DEFAULT 0,
        location            TEXT,
        track_batches       INTEGER NOT NULL DEFAULT 0,
        expiry_warning_days INTEGER NOT NULL DEFAULT 30,
        is_active           INTEGER NOT NULL DEFAULT 1,
        created_at          TEXT NOT NULL DEFAULT ${TS_DEFAULT},
        updated_at          TEXT NOT NULL DEFAULT ${TS_DEFAULT},
        archived_at         TEXT
      );

      CREATE TABLE IF NOT EXISTS barcodes (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
        barcode    TEXT NOT NULL UNIQUE,
        kind       TEXT NOT NULL DEFAULT 'external' CHECK (kind IN ('external','internal')),
        created_at TEXT NOT NULL DEFAULT ${TS_DEFAULT}
      );
      CREATE INDEX IF NOT EXISTS idx_barcodes_product ON barcodes(product_id);

      CREATE TABLE IF NOT EXISTS product_units (
        id            INTEGER PRIMARY KEY AUTOINCREMENT,
        product_id    INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
        unit_name     TEXT NOT NULL,
        base_per_unit REAL NOT NULL CHECK (base_per_unit > 0),
        price         REAL,
        UNIQUE (product_id, unit_name)
      );

      CREATE TABLE IF NOT EXISTS inventory_movements (
        id             INTEGER PRIMARY KEY AUTOINCREMENT,
        product_id     INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
        movement_type  TEXT NOT NULL CHECK (movement_type IN
          ('opening','purchase_receipt','sale','customer_return','supplier_return',
           'damage','expiry','adjustment','count_adjustment')),
        bucket         TEXT NOT NULL DEFAULT 'available'
          CHECK (bucket IN ('available','damaged','expired')),
        quantity       REAL NOT NULL,
        unit_cost      REAL,
        balance_after  REAL NOT NULL,
        batch_code     TEXT,
        expiry_date    TEXT,
        reason        TEXT,
        reference_type TEXT,
        reference_id   TEXT,
        created_at     TEXT NOT NULL DEFAULT ${TS_DEFAULT},
        created_by     TEXT NOT NULL DEFAULT 'admin'
      );
      CREATE INDEX IF NOT EXISTS idx_mov_product ON inventory_movements(product_id, bucket);
      CREATE INDEX IF NOT EXISTS idx_mov_batch ON inventory_movements(product_id, batch_code);

      CREATE TABLE IF NOT EXISTS sales (
        id             INTEGER PRIMARY KEY AUTOINCREMENT,
        invoice_no     TEXT NOT NULL UNIQUE,
        cart_token     TEXT UNIQUE,
        status         TEXT NOT NULL DEFAULT 'completed'
          CHECK (status IN ('held','completed','cancelled')),
        held_at        TEXT,
        customer_name  TEXT,
        subtotal       REAL NOT NULL DEFAULT 0,
        discount_total REAL NOT NULL DEFAULT 0,
        tax_total      REAL NOT NULL DEFAULT 0,
        total          REAL NOT NULL DEFAULT 0,
        cash_received  REAL,
        change_due     REAL,
        notes          TEXT,
        created_at     TEXT NOT NULL DEFAULT ${TS_DEFAULT},
        completed_at   TEXT,
        created_by     TEXT NOT NULL DEFAULT 'admin'
      );
      CREATE INDEX IF NOT EXISTS idx_sales_created ON sales(created_at);

      CREATE TABLE IF NOT EXISTS sale_items (
        id                 INTEGER PRIMARY KEY AUTOINCREMENT,
        sale_id            INTEGER NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
        product_id         INTEGER REFERENCES products(id) ON DELETE SET NULL,
        name_snapshot      TEXT NOT NULL,
        sku_snapshot       TEXT NOT NULL DEFAULT '',
        unit               TEXT NOT NULL DEFAULT 'pcs',
        qty                REAL NOT NULL CHECK (qty > 0),
        unit_price         REAL NOT NULL,
        discount           REAL NOT NULL DEFAULT 0,
        tax_rate           REAL NOT NULL DEFAULT 0,
        tax_amount         REAL NOT NULL DEFAULT 0,
        line_total         REAL NOT NULL,
        unit_cost_snapshot REAL NOT NULL DEFAULT 0,
        price_override     INTEGER NOT NULL DEFAULT 0,
        original_price     REAL
      );
      CREATE INDEX IF NOT EXISTS idx_sale_items_sale ON sale_items(sale_id);

      CREATE TABLE IF NOT EXISTS sale_item_batches (
        id           INTEGER PRIMARY KEY AUTOINCREMENT,
        sale_item_id INTEGER NOT NULL REFERENCES sale_items(id) ON DELETE CASCADE,
        batch_code   TEXT,
        expiry_date  TEXT,
        qty          REAL NOT NULL
      );

      CREATE TABLE IF NOT EXISTS payments (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        sale_id    INTEGER NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
        method     TEXT NOT NULL CHECK (method IN ('cash','card','bank','wallet')),
        amount     REAL NOT NULL CHECK (amount > 0),
        reference  TEXT,
        created_at TEXT NOT NULL DEFAULT ${TS_DEFAULT}
      );
      CREATE INDEX IF NOT EXISTS idx_payments_sale ON payments(sale_id);

      CREATE TABLE IF NOT EXISTS stock_counts (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        status      TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','approved','cancelled')),
        note        TEXT,
        created_at  TEXT NOT NULL DEFAULT ${TS_DEFAULT},
        approved_at TEXT
      );

      CREATE TABLE IF NOT EXISTS stock_count_lines (
        id           INTEGER PRIMARY KEY AUTOINCREMENT,
        count_id     INTEGER NOT NULL REFERENCES stock_counts(id) ON DELETE CASCADE,
        product_id   INTEGER NOT NULL REFERENCES products(id),
        expected_qty REAL NOT NULL,
        counted_qty  REAL,
        UNIQUE (count_id, product_id)
      );

      CREATE TABLE IF NOT EXISTS backups (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        ts         TEXT NOT NULL DEFAULT ${TS_DEFAULT},
        type       TEXT NOT NULL CHECK (type IN ('manual','scheduled')),
        filename   TEXT NOT NULL,
        path       TEXT NOT NULL,
        size_bytes INTEGER NOT NULL,
        status     TEXT NOT NULL DEFAULT 'ok',
        note       TEXT
      );

      CREATE TABLE IF NOT EXISTS counters (
        name  TEXT PRIMARY KEY,
        value INTEGER NOT NULL
      );
      `)
    }
  },

  // ── Phase 2 — Operations (PRD §4 purchasing/suppliers/customers, §5.3 shifts) ──
  {
    version: 2,
    name: 'phase2-operations',
    up: (db) => {
      db.exec(`
      CREATE TABLE IF NOT EXISTS customers (
        id              INTEGER PRIMARY KEY AUTOINCREMENT,
        code            TEXT NOT NULL UNIQUE,
        name            TEXT NOT NULL,
        phone           TEXT,
        address         TEXT,
        opening_balance REAL NOT NULL DEFAULT 0,
        credit_limit    REAL,
        notes           TEXT,
        is_active       INTEGER NOT NULL DEFAULT 1,
        created_at      TEXT NOT NULL DEFAULT ${TS_DEFAULT}
      );

      ALTER TABLE suppliers ADD COLUMN opening_payable REAL NOT NULL DEFAULT 0;
      ALTER TABLE suppliers ADD COLUMN credit_limit REAL;

      ALTER TABLE sales ADD COLUMN customer_id INTEGER;
      ALTER TABLE sales ADD COLUMN shift_id INTEGER;
      ALTER TABLE sales ADD COLUMN employee_id INTEGER;
      ALTER TABLE sales ADD COLUMN credit_due_date TEXT;
      ALTER TABLE sales ADD COLUMN returned_total REAL NOT NULL DEFAULT 0;

      -- Accept 'credit' as a payment method (PRD POS-05, CRM-02)
      ALTER TABLE payments RENAME TO payments_old;
      CREATE TABLE payments (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        sale_id    INTEGER NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
        method     TEXT NOT NULL CHECK (method IN ('cash','card','bank','wallet','credit')),
        amount     REAL NOT NULL CHECK (amount > 0),
        reference  TEXT,
        created_at TEXT NOT NULL DEFAULT ${TS_DEFAULT}
      );
      INSERT INTO payments (id, sale_id, method, amount, reference, created_at)
        SELECT id, sale_id, method, amount, reference, created_at FROM payments_old;
      DROP TABLE payments_old;
      CREATE INDEX IF NOT EXISTS idx_payments_sale ON payments(sale_id);

      CREATE TABLE IF NOT EXISTS purchase_orders (
        id            INTEGER PRIMARY KEY AUTOINCREMENT,
        po_no         TEXT NOT NULL UNIQUE,
        supplier_id   INTEGER NOT NULL REFERENCES suppliers(id),
        status        TEXT NOT NULL DEFAULT 'draft'
          CHECK (status IN ('draft','approved','partially_received','received','cancelled')),
        expected_date TEXT,
        notes         TEXT,
        created_at    TEXT NOT NULL DEFAULT ${TS_DEFAULT},
        approved_at   TEXT,
        created_by    TEXT NOT NULL DEFAULT 'admin'
      );

      CREATE TABLE IF NOT EXISTS purchase_order_lines (
        id           INTEGER PRIMARY KEY AUTOINCREMENT,
        po_id        INTEGER NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
        product_id   INTEGER NOT NULL REFERENCES products(id),
        qty          REAL NOT NULL CHECK (qty > 0),
        unit_cost    REAL NOT NULL CHECK (unit_cost >= 0),
        received_qty REAL NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS idx_po_lines ON purchase_order_lines(po_id);

      -- Goods receipt doubles as the supplier purchase invoice (PUR-02, PUR-03):
      -- one atomic receiving document; stock posts on receipt, cash does not
      -- move until supplier_payments (PRD 4.4 control).
      CREATE TABLE IF NOT EXISTS goods_receipts (
        id                  INTEGER PRIMARY KEY AUTOINCREMENT,
        grn_no              TEXT NOT NULL UNIQUE,
        po_id               INTEGER REFERENCES purchase_orders(id),
        supplier_id         INTEGER NOT NULL REFERENCES suppliers(id),
        supplier_invoice_no TEXT NOT NULL,
        invoice_date        TEXT,
        due_date            TEXT,
        delivery_charges    REAL NOT NULL DEFAULT 0,
        subtotal            REAL NOT NULL DEFAULT 0,
        total               REAL NOT NULL DEFAULT 0,
        paid_amount         REAL NOT NULL DEFAULT 0,
        payment_status      TEXT NOT NULL DEFAULT 'unpaid'
          CHECK (payment_status IN ('unpaid','partial','paid')),
        notes               TEXT,
        created_at          TEXT NOT NULL DEFAULT ${TS_DEFAULT},
        created_by          TEXT NOT NULL DEFAULT 'admin',
        UNIQUE (supplier_id, supplier_invoice_no)
      );
      CREATE INDEX IF NOT EXISTS idx_grn_supplier ON goods_receipts(supplier_id);

      CREATE TABLE IF NOT EXISTS goods_receipt_lines (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        grn_id      INTEGER NOT NULL REFERENCES goods_receipts(id) ON DELETE CASCADE,
        product_id  INTEGER NOT NULL REFERENCES products(id),
        qty         REAL NOT NULL CHECK (qty > 0),
        unit_cost   REAL NOT NULL CHECK (unit_cost >= 0),
        batch_code  TEXT,
        expiry_date TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_grn_lines ON goods_receipt_lines(grn_id);

      CREATE TABLE IF NOT EXISTS supplier_payments (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        supplier_id INTEGER NOT NULL REFERENCES suppliers(id),
        grn_id      INTEGER REFERENCES goods_receipts(id),
        amount      REAL NOT NULL CHECK (amount > 0),
        method      TEXT NOT NULL DEFAULT 'cash' CHECK (method IN ('cash','card','bank','wallet')),
        reference   TEXT,
        note        TEXT,
        paid_at     TEXT NOT NULL DEFAULT ${TS_DEFAULT},
        created_by  TEXT NOT NULL DEFAULT 'admin'
      );
      CREATE INDEX IF NOT EXISTS idx_supplier_payments ON supplier_payments(supplier_id);

      CREATE TABLE IF NOT EXISTS purchase_returns (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        pr_no      TEXT NOT NULL UNIQUE,
        supplier_id INTEGER NOT NULL REFERENCES suppliers(id),
        grn_id     INTEGER REFERENCES goods_receipts(id),
        settlement TEXT NOT NULL DEFAULT 'credit' CHECK (settlement IN ('credit','refund')),
        method     TEXT CHECK (method IN ('cash','card','bank','wallet')),
        reason     TEXT NOT NULL,
        total      REAL NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT ${TS_DEFAULT},
        created_by TEXT NOT NULL DEFAULT 'admin'
      );

      CREATE TABLE IF NOT EXISTS purchase_return_lines (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        return_id  INTEGER NOT NULL REFERENCES purchase_returns(id) ON DELETE CASCADE,
        product_id INTEGER NOT NULL REFERENCES products(id),
        qty        REAL NOT NULL CHECK (qty > 0),
        unit_cost  REAL NOT NULL CHECK (unit_cost >= 0),
        batch_code TEXT
      );

      CREATE TABLE IF NOT EXISTS sale_returns (
        id            INTEGER PRIMARY KEY AUTOINCREMENT,
        return_no     TEXT NOT NULL UNIQUE,
        sale_id       INTEGER NOT NULL REFERENCES sales(id),
        customer_id   INTEGER REFERENCES customers(id),
        subtotal      REAL NOT NULL DEFAULT 0,
        tax_total     REAL NOT NULL DEFAULT 0,
        refund_total  REAL NOT NULL,
        refund_method TEXT NOT NULL CHECK (refund_method IN ('cash','credit_note')),
        reason        TEXT NOT NULL,
        created_at    TEXT NOT NULL DEFAULT ${TS_DEFAULT},
        created_by    TEXT NOT NULL DEFAULT 'admin'
      );
      CREATE INDEX IF NOT EXISTS idx_sale_returns_sale ON sale_returns(sale_id);

      CREATE TABLE IF NOT EXISTS sale_return_lines (
        id           INTEGER PRIMARY KEY AUTOINCREMENT,
        return_id    INTEGER NOT NULL REFERENCES sale_returns(id) ON DELETE CASCADE,
        sale_item_id INTEGER NOT NULL REFERENCES sale_items(id),
        product_id   INTEGER NOT NULL REFERENCES products(id),
        qty          REAL NOT NULL CHECK (qty > 0),
        unit_price   REAL NOT NULL,
        tax_amount   REAL NOT NULL DEFAULT 0,
        refund_amount REAL NOT NULL,
        resalable    INTEGER NOT NULL DEFAULT 1,
        unit_cost    REAL NOT NULL DEFAULT 0,
        batch_code   TEXT
      );

      CREATE TABLE IF NOT EXISTS customer_payments (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        customer_id INTEGER NOT NULL REFERENCES customers(id),
        sale_id     INTEGER REFERENCES sales(id),
        amount      REAL NOT NULL CHECK (amount > 0),
        method      TEXT NOT NULL DEFAULT 'cash' CHECK (method IN ('cash','card','bank','wallet')),
        reference   TEXT,
        note        TEXT,
        paid_at     TEXT NOT NULL DEFAULT ${TS_DEFAULT},
        created_by  TEXT NOT NULL DEFAULT 'admin'
      );
      CREATE INDEX IF NOT EXISTS idx_customer_payments ON customer_payments(customer_id);

      CREATE TABLE IF NOT EXISTS cash_shifts (
        id            INTEGER PRIMARY KEY AUTOINCREMENT,
        shift_no      TEXT NOT NULL UNIQUE,
        status        TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
        opened_at     TEXT NOT NULL DEFAULT ${TS_DEFAULT},
        closed_at     TEXT,
        opening_cash  REAL NOT NULL DEFAULT 0,
        expected_cash REAL,
        counted_cash REAL,
        difference    REAL,
        explanation   TEXT,
        opening_note  TEXT,
        employee_id   INTEGER
      );

      CREATE TABLE IF NOT EXISTS cash_movements (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        shift_id   INTEGER NOT NULL REFERENCES cash_shifts(id) ON DELETE CASCADE,
        kind       TEXT NOT NULL CHECK (kind IN
          ('sale_cash','cash_in','cash_out','refund','customer_collection',
           'expense','supplier_payment','payroll')),
        amount     REAL NOT NULL,
        reference  TEXT,
        note       TEXT,
        created_at TEXT NOT NULL DEFAULT ${TS_DEFAULT},
        created_by TEXT NOT NULL DEFAULT 'admin'
      );
      CREATE INDEX IF NOT EXISTS idx_cash_movements ON cash_movements(shift_id);
      `)
    }
  },

  // ── Phase 3 — Management (PRD §5 HR, §6 finance & dashboard) ──
  {
    version: 3,
    name: 'phase3-management',
    up: (db) => {
      db.exec(`
      CREATE TABLE IF NOT EXISTS employees (
        id                INTEGER PRIMARY KEY AUTOINCREMENT,
        emp_code          TEXT NOT NULL UNIQUE,
        name              TEXT NOT NULL,
        phone             TEXT,
        address           TEXT,
        job_title         TEXT,
        department        TEXT,
        joining_date      TEXT,
        employment_status TEXT NOT NULL DEFAULT 'active'
          CHECK (employment_status IN ('active','inactive','terminated')),
        salary_type       TEXT NOT NULL DEFAULT 'monthly'
          CHECK (salary_type IN ('monthly','daily','hourly')),
        basic_salary      REAL NOT NULL DEFAULT 0,
        emergency_contact TEXT,
        notes             TEXT,
        created_at        TEXT NOT NULL DEFAULT ${TS_DEFAULT}
      );

      CREATE TABLE IF NOT EXISTS attendance (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
        date        TEXT NOT NULL,
        check_in    TEXT,
        check_out   TEXT,
        hours       REAL,
        status      TEXT NOT NULL DEFAULT 'present'
          CHECK (status IN ('present','absent','leave','late','half_day')),
        note        TEXT,
        UNIQUE (employee_id, date)
      );
      CREATE INDEX IF NOT EXISTS idx_attendance_date ON attendance(date);

      CREATE TABLE IF NOT EXISTS payroll_periods (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        label       TEXT NOT NULL UNIQUE,
        status      TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','approved','paid')),
        note        TEXT,
        approved_at TEXT,
        created_at  TEXT NOT NULL DEFAULT ${TS_DEFAULT}
      );

      CREATE TABLE IF NOT EXISTS payslips (
        id              INTEGER PRIMARY KEY AUTOINCREMENT,
        period_id       INTEGER NOT NULL REFERENCES payroll_periods(id) ON DELETE CASCADE,
        employee_id     INTEGER NOT NULL REFERENCES employees(id),
        basic           REAL NOT NULL DEFAULT 0,
        overtime_hours  REAL NOT NULL DEFAULT 0,
        overtime_amount REAL NOT NULL DEFAULT 0,
        allowances      REAL NOT NULL DEFAULT 0,
        deductions      REAL NOT NULL DEFAULT 0,
        advances        REAL NOT NULL DEFAULT 0,
        bonus            REAL NOT NULL DEFAULT 0,
        net_payable     REAL NOT NULL DEFAULT 0,
        is_paid         INTEGER NOT NULL DEFAULT 0,
        paid_at          TEXT,
        method           TEXT,
        UNIQUE (period_id, employee_id)
      );

      CREATE TABLE IF NOT EXISTS expenses (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        category    TEXT NOT NULL,
        amount      REAL NOT NULL CHECK (amount > 0),
        expense_date TEXT NOT NULL,
        method      TEXT NOT NULL DEFAULT 'cash' CHECK (method IN ('cash','card','bank','wallet')),
        payee       TEXT,
        reference   TEXT,
        description TEXT,
        status      TEXT NOT NULL DEFAULT 'paid' CHECK (status IN ('paid','unpaid')),
        created_at  TEXT NOT NULL DEFAULT ${TS_DEFAULT},
        created_by  TEXT NOT NULL DEFAULT 'admin'
      );
      CREATE INDEX IF NOT EXISTS idx_expenses_date ON expenses(expense_date);

      -- Chart of accounts (PRD 8.2 "Accounts, Journal Entries")
      CREATE TABLE IF NOT EXISTS accounts (
        code TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        type TEXT NOT NULL CHECK (type IN ('asset','liability','equity','revenue','expense'))
      );

      CREATE TABLE IF NOT EXISTS journal_entries (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        ts         TEXT NOT NULL DEFAULT ${TS_DEFAULT},
        memo       TEXT NOT NULL,
        source_type TEXT,
        source_id  TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_journal_ts ON journal_entries(ts);

      CREATE TABLE IF NOT EXISTS journal_lines (
        id           INTEGER PRIMARY KEY AUTOINCREMENT,
        entry_id     INTEGER NOT NULL REFERENCES journal_entries(id) ON DELETE CASCADE,
        account_code TEXT NOT NULL REFERENCES accounts(code),
        debit        REAL NOT NULL DEFAULT 0,
        credit       REAL NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS idx_journal_lines_entry ON journal_lines(entry_id);
      CREATE INDEX IF NOT EXISTS idx_journal_lines_account ON journal_lines(account_code);

      INSERT OR IGNORE INTO accounts (code, name, type) VALUES
        ('1000','Cash in Drawer','asset'),
        ('1010','Bank / Card Settlement','asset'),
        ('1100','Accounts Receivable — Customers','asset'),
        ('1200','Inventory','asset'),
        ('2000','Accounts Payable — Suppliers','liability'),
        ('2100','Sales Tax Payable','liability'),
        ('2200','Accrued Salaries','liability'),
        ('3000','Owner Capital','equity'),
        ('3100','Owner Drawings','equity'),
        ('4000','Sales Revenue','revenue'),
        ('4100','Sales Returns','revenue'),
        ('5000','Cost of Goods Sold','expense'),
        ('6000','Salaries & Wages','expense'),
        ('6100','Rent','expense'),
        ('6200','Utilities & Electricity','expense'),
        ('6300','Transport & Delivery','expense'),
        ('6400','Maintenance','expense'),
        ('6500','Supplies','expense'),
        ('6900','Other Expenses','expense');
      `)

      // Backfill: databases created in Phase 1 get an opening-balances journal
      // entry so the ledger reconciles (inventory at cost → owner capital).
      const invRow = db
        .prepare(
          `SELECT COALESCE(SUM(quantity * unit_cost), 0) AS v FROM inventory_movements
           WHERE bucket = 'available' AND unit_cost IS NOT NULL`
        )
        .get() as { v: number }
      const invValue = Math.round((invRow.v + Number.EPSILON) * 100) / 100
      if (invValue > 0) {
        const info = db
          .prepare(
            `INSERT INTO journal_entries (memo, source_type, source_id)
             VALUES ('Opening balances — inventory at cost (Phase 3 migration)', 'migration', 'v3')`
          )
          .run() as { lastInsertRowid: number | bigint }
        const entryId = Number(info.lastInsertRowid)
        db.prepare(
          'INSERT INTO journal_lines (entry_id, account_code, debit, credit) VALUES (?, ?, ?, 0), (?, ?, 0, ?)'
        ).run(entryId, '1200', invValue, '3000', invValue)
      }
    }
  }
,

  // ── v4 — Users & roles: salesperson logins beside the Admin (feature pack) ──
  {
    version: 4,
    name: 'users-and-roles',
    up: (db) => {
      db.exec(`
      CREATE TABLE IF NOT EXISTS users (
        id            INTEGER PRIMARY KEY AUTOINCREMENT,
        username      TEXT NOT NULL UNIQUE,
        display_name  TEXT NOT NULL,
        role          TEXT NOT NULL DEFAULT 'admin' CHECK (role IN ('admin','salesperson')),
        password_hash TEXT NOT NULL,
        salt          TEXT NOT NULL,
        is_active     INTEGER NOT NULL DEFAULT 1,
        created_at    TEXT NOT NULL DEFAULT ${TS_DEFAULT},
        updated_at    TEXT NOT NULL DEFAULT ${TS_DEFAULT},
        last_login_at TEXT
      );

      -- Carry the legacy single Admin account over as the first admin user.
      INSERT OR IGNORE INTO users (username, display_name, role, password_hash, salt, is_active)
        SELECT username, username, 'admin', password_hash, salt, 1 FROM admin_account;
      `)
    }
  }
]

export function runMigrations(db: DB): void {
  db.pragma('journal_mode = WAL')
  db.pragma('foreign_keys = ON')
  db.pragma('synchronous = NORMAL')

  const current = db.pragma('user_version', { simple: true }) as number
  for (const m of migrations) {
    if (m.version > current) {
      const apply = db.transaction(() => {
        m.up(db)
        db.pragma(`user_version = ${m.version}`)
      })
      apply()
    }
  }
}
