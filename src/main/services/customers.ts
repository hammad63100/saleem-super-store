// ─── Customer management, credit sales & receivables (PRD CRM-01..CRM-03) ──
// Walk-in sales need no customer. Credit sales require an identified customer
// with an authorized credit limit; outstanding balances, collections and
// ageing reconcile from the customer ledger.
import { getDb, round2 } from '../db/connection'
import { logAudit } from './audit'
import { postJournal, ACC, moneyAccount } from './ledger'
import { recordCashMovement } from './shifts'
import type {
  Customer,
  CustomerInput,
  CustomerLedger,
  CustomerLedgerLine
} from '../../shared/types'

function nextCustomerCode(): string {
  const db = getDb()
  const row = db.prepare("SELECT value FROM counters WHERE name = 'customer'").get() as { value: number } | undefined
  const next = (row?.value ?? 0) + 1
  if (row) db.prepare("UPDATE counters SET value = ? WHERE name = 'customer'").run(next)
  else db.prepare("INSERT INTO counters (name, value) VALUES ('customer', ?)").run(next)
  return `C-${String(next).padStart(4, '0')}`
}

function rowToCustomer(r: Record<string, unknown>): Customer {
  return {
    id: r.id as number,
    code: r.code as string,
    name: r.name as string,
    phone: (r.phone as string | null) ?? null,
    address: (r.address as string | null) ?? null,
    openingBalance: round2((r.opening_balance as number) ?? 0),
    creditLimit: (r.credit_limit as number | null) ?? null,
    notes: (r.notes as string | null) ?? null,
    isActive: (r.is_active as number) ?? 1,
    balance: round2((r.balance as number) ?? 0)
  }
}

/** AR per customer: opening + credit invoices − collections − credit notes. */
export function listCustomers(q = ''): Customer[] {
  const db = getDb()
  const like = `%${q}%`
  const rows = db
    .prepare(
      `SELECT cu.*,
        (cu.opening_balance
          + (SELECT COALESCE(SUM(pm.amount), 0) FROM payments pm JOIN sales s ON s.id = pm.sale_id
             WHERE s.customer_id = cu.id AND pm.method = 'credit' AND s.status = 'completed')
          - (SELECT COALESCE(SUM(cp.amount), 0) FROM customer_payments cp WHERE cp.customer_id = cu.id)
          - (SELECT COALESCE(SUM(sr.refund_total), 0) FROM sale_returns sr WHERE sr.customer_id = cu.id AND sr.refund_method = 'credit_note')
        ) AS balance
       FROM customers cu
       WHERE cu.name LIKE ? OR cu.code LIKE ? OR cu.phone LIKE ?
       ORDER BY cu.is_active DESC, cu.name`
    )
    .all(`%${q}%`, like, like) as Record<string, unknown>[]
  return rows.map(rowToCustomer)
}

export function getCustomer(id: number): Customer {
  const row = getDb().prepare('SELECT * FROM customers WHERE id = ?').get(id) as Record<string, unknown> | undefined
  if (!row) throw new Error('Customer not found.')
  return listCustomers().find((c) => c.id === id) ?? rowToCustomer(row)
}

export function getCustomerBalance(customerId: number): number {
  const db = getDb()
  const row = db
    .prepare(
      `SELECT (cu.opening_balance
          + (SELECT COALESCE(SUM(pm.amount), 0) FROM payments pm JOIN sales s ON s.id = pm.sale_id
             WHERE s.customer_id = cu.id AND pm.method = 'credit' AND s.status = 'completed')
          - (SELECT COALESCE(SUM(cp.amount), 0) FROM customer_payments cp WHERE cp.customer_id = cu.id)
          - (SELECT COALESCE(SUM(sr.refund_total), 0) FROM sale_returns sr WHERE sr.customer_id = cu.id AND sr.refund_method = 'credit_note')
        ) AS balance
       FROM customers cu WHERE cu.id = ?`
    )
    .get(customerId) as { balance: number }
  if (!row) throw new Error('Customer not found.')
  return round2(row.balance)
}

export function saveCustomer(input: CustomerInput): Customer {
  const db = getDb()
  if (!input.name?.trim()) throw new Error('Customer name is required.')
  const apply = db.transaction((): number => {
    let id = input.id ?? 0
    if (id) {
      const existing = db
        .prepare('SELECT opening_balance FROM customers WHERE id = ?')
        .get(id) as { opening_balance: number } | undefined
      if (!existing) throw new Error('Customer not found.')
      // Opening balance is part of the opening books; only set once at creation.
      db.prepare(
        `UPDATE customers SET name = ?, phone = ?, address = ?, notes = ?, is_active = ?, credit_limit = ?
         WHERE id = ?`
      ).run(
        input.name.trim(),
        input.phone?.trim() || null,
        input.address?.trim() || null,
        input.notes?.trim() || null,
        input.isActive ? 1 : 0,
        input.creditLimit === null || input.creditLimit === undefined ? null : round2(input.creditLimit),
        id
      )
      logAudit({ action: 'customer.updated', entity: 'customer', entityId: id, newValue: { name: input.name } })
    } else {
      const code = nextCustomerCode()
      const info = db
        .prepare(
          `INSERT INTO customers (code, name, phone, address, opening_balance, credit_limit, notes, is_active)
           VALUES (?, ?, ?, ?, ?, ?, ?, 1)`
        )
        .run(
          code,
          input.name.trim(),
          input.phone?.trim() || null,
          input.address?.trim() || null,
          round2(input.openingBalance || 0),
          input.creditLimit === null || input.creditLimit === undefined ? null : round2(input.creditLimit),
          input.notes?.trim() || null
        ) as { lastInsertRowid: number | bigint }
      id = Number(info.lastInsertRowid)
      if (round2(input.openingBalance || 0) > 0) {
        postJournal(
          [
            { account: ACC.AR, debit: round2(input.openingBalance) },
            { account: ACC.OWNER_CAPITAL, credit: round2(input.openingBalance) }
          ],
          `Opening receivable — ${input.name.trim()} (${code})`,
          'customer_opening',
          id
        )
      }
      logAudit({
        action: 'customer.created',
        entity: 'customer',
        entityId: id,
        newValue: { code, name: input.name, openingBalance: round2(input.openingBalance || 0), creditLimit: input.creditLimit }
      })
    }
    return id
  })
  return getCustomer(apply())
}

/** CRM-02 guard: can this customer take on this much more credit? */
export function assertCreditAllowed(customerId: number, additionalCredit: number): void {
  const db = getDb()
  const c = db
    .prepare('SELECT name, credit_limit FROM customers WHERE id = ? AND is_active = 1')
    .get(customerId) as { name: string; credit_limit: number | null } | undefined
  if (!c) throw new Error('Customer not found or inactive.')
  if (c.credit_limit === null) return // explicit "no limit"
  const balance = getCustomerBalance(customerId)
  if (round2(balance + additionalCredit) > round2(c.credit_limit) + 1e-9) {
    throw new Error(
      `Credit limit exceeded for ${c.name}: balance PKR ${balance.toFixed(2)} + PKR ${additionalCredit.toFixed(2)} exceeds limit PKR ${c.credit_limit.toFixed(2)}.`
    )
  }
}

/** Record a collection against customer credit (partial payments allowed). */
export function recordCollection(input: {
  customerId: number
  saleId: number | null
  amount: number
  method: 'cash' | 'card' | 'bank' | 'wallet'
  reference: string | null
  note: string | null
}): number {
  const db = getDb()
  if (!Number.isFinite(input.amount) || input.amount <= 0) throw new Error('Collection amount must be greater than zero.')
  const apply = db.transaction((): number => {
    const customer = db.prepare('SELECT code, name FROM customers WHERE id = ?').get(input.customerId) as
      | { code: string; name: string }
      | undefined
    if (!customer) throw new Error('Customer not found.')
    let invoiceNo: string | null = null
    if (input.saleId) {
      const sale = db
        .prepare("SELECT invoice_no FROM sales WHERE id = ? AND customer_id = ? AND status = 'completed'")
        .get(input.saleId, input.customerId) as { invoice_no: string } | undefined
      if (!sale) throw new Error('Invoice not found for this customer.')
      invoiceNo = sale.invoice_no
    }
    const info = db
      .prepare(
        `INSERT INTO customer_payments (customer_id, sale_id, amount, method, reference, note)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(
        input.customerId,
        input.saleId ?? null,
        round2(input.amount),
        input.method,
        input.reference?.trim() || null,
        input.note?.trim() || null
      ) as { lastInsertRowid: number | bigint }
    const paymentId = Number(info.lastInsertRowid)
    postJournal(
      [
        { account: moneyAccount(input.method), debit: round2(input.amount) },
        { account: ACC.AR, credit: round2(input.amount) }
      ],
      `Collection from ${customer.name} (${customer.code})${invoiceNo ? ` — invoice ${invoiceNo}` : ''}`,
      'customer_collection',
      paymentId
    )
    if (input.method === 'cash') {
      recordCashMovement('customer_collection', round2(input.amount), invoiceNo, `Collection from ${customer.name}`)
    }
    logAudit({
      action: 'customer.collection',
      entity: 'customer_payment',
      entityId: paymentId,
      newValue: { customer: customer.name, amount: round2(input.amount), method: input.method, invoice: invoiceNo }
    })
    return paymentId
  })
  return apply()
}

/** CRM-03 — full ledger + ageing for one customer. */
export function getCustomerLedger(customerId: number): CustomerLedger {
  const db = getDb()
  const customer = getCustomer(customerId)
  const lines: CustomerLedgerLine[] = []
  if (round2(customer.openingBalance) !== 0) {
    lines.push({
      date: '',
      kind: 'opening',
      reference: 'OPENING',
      detail: 'Opening balance',
      debit: round2(customer.openingBalance),
      credit: 0,
      balance: round2(customer.openingBalance),
      dueDate: null,
      saleId: null
    })
  }
  const creditSales = db
    .prepare(
      `SELECT s.id, s.invoice_no, s.created_at, s.credit_due_date, pm.amount
       FROM sales s JOIN payments pm ON pm.sale_id = s.id
       WHERE s.customer_id = ? AND pm.method = 'credit' AND s.status = 'completed'
       ORDER BY s.id`
    )
    .all(customerId) as { id: number; invoice_no: string; created_at: string; credit_due_date: string | null; amount: number }[]
  for (const s of creditSales) {
    lines.push({
      date: s.created_at,
      kind: 'invoice',
      reference: s.invoice_no,
      detail: 'Credit sale',
      debit: round2(s.amount),
      credit: 0,
      balance: 0,
      dueDate: s.credit_due_date,
      saleId: s.id
    })
  }
  const collections = db
    .prepare(
      `SELECT cp.paid_at, cp.amount, cp.method, cp.sale_id, s.invoice_no
       FROM customer_payments cp LEFT JOIN sales s ON s.id = cp.sale_id
       WHERE cp.customer_id = ? ORDER BY cp.id`
    )
    .all(customerId) as { paid_at: string; amount: number; method: string; sale_id: number | null; invoice_no: string | null }[]
  for (const c of collections) {
    lines.push({
      date: c.paid_at,
      kind: 'collection',
      reference: c.invoice_no ?? 'RECEIPT',
      detail: `Collection (${c.method})`,
      debit: 0,
      credit: round2(c.amount),
      balance: 0,
      dueDate: null,
      saleId: c.sale_id
    })
  }
  const creditNotes = db
    .prepare(
      `SELECT sr.created_at, sr.refund_total, s.invoice_no
       FROM sale_returns sr JOIN sales s ON s.id = sr.sale_id
       WHERE sr.customer_id = ? AND sr.refund_method = 'credit_note' ORDER BY sr.id`
    )
    .all(customerId) as { created_at: string; refund_total: number; invoice_no: string }[]
  for (const n of creditNotes) {
    lines.push({
      date: n.created_at,
      kind: 'return',
      reference: n.invoice_no,
      detail: 'Credit note (return)',
      debit: 0,
      credit: round2(n.refund_total),
      balance: 0,
      dueDate: null,
      saleId: null
    })
  }
  lines.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
  let running = 0
  for (const l of lines) {
    running = round2(running + l.debit - l.credit)
    l.balance = running
  }
  // Ageing over open credit invoices. Collections/credit notes linked to an
  // invoice reduce it directly; ON-ACCOUNT collections are allocated FIFO
  // against the oldest open invoices so history and ageing reconcile.
  const today = new Date().toISOString().slice(0, 10)
  const buckets = { current: 0, d1to30: 0, d31to60: 0, over60: 0 }
  // Opening receivable carries no due date → bucketed as current
  if (round2(customer.openingBalance) > 0) buckets.current += round2(customer.openingBalance)
  let onAccount = round2(
    collections.filter((c) => !c.sale_id).reduce((s, c) => s + c.amount, 0)
  )
  for (const s of creditSales) {
    const collected = round2(
      collections.filter((c) => c.sale_id === s.id).reduce((sum, c) => sum + c.amount, 0)
    )
    const notes = round2(
      creditNotesForSale(db, s.id).reduce((sum, r) => sum + r.refund_total, 0)
    )
    let open = round2(s.amount - collected - notes)
    if (open <= 1e-9) continue
    if (onAccount > 0) {
      const applied = round2(Math.min(open, onAccount))
      open = round2(open - applied)
      onAccount = round2(onAccount - applied)
    }
    if (open <= 1e-9) continue
    const due = s.credit_due_date ?? null
    if (!due) {
      buckets.current += open
    } else {
      const daysOver = Math.floor((Date.parse(today) - Date.parse(due)) / 86_400_000)
      if (daysOver <= 0) buckets.current += open
      else if (daysOver <= 30) buckets.d1to30 += open
      else if (daysOver <= 60) buckets.d31to60 += open
      else buckets.over60 += open
    }
  }
  return {
    customer,
    openingBalance: round2(customer.openingBalance),
    lines,
    closingBalance: running,
    ageing: [
      { bucket: 'Current (not due)', amount: round2(buckets.current) },
      { bucket: '1–30 days overdue', amount: round2(buckets.d1to30) },
      { bucket: '31–60 days overdue', amount: round2(buckets.d31to60) },
      { bucket: 'Over 60 days', amount: round2(buckets.over60) }
    ]
  }
}

function creditNotesForSale(db: import('better-sqlite3').Database, saleId: number): { refund_total: number }[] {
  return db
    .prepare(
      "SELECT refund_total FROM sale_returns WHERE sale_id = ? AND refund_method = 'credit_note'"
    )
    .all(saleId) as { refund_total: number }[]
}

export function receivablesAgeing(): { name: string; current: number; d1to30: number; d31to60: number; over60: number; total: number }[] {
  const out: { name: string; current: number; d1to30: number; d31to60: number; over60: number; total: number }[] = []
  for (const c of listCustomers()) {
    if (Math.abs(c.balance) < 1e-9) continue
    const ledger = getCustomerLedger(c.id)
    const [cur, d30, d60, over] = ledger.ageing.map((b) => b.amount)
    const total = round2(cur + d30 + d60 + over)
    out.push({
      name: `${c.name} (${c.code})`,
      current: round2(cur),
      d1to30: round2(d30),
      d31to60: round2(d60),
      over60: round2(over),
      total
    })
  }
  return out
}

/** Printable statement text (CRM-03). */
export function customerStatement(customerId: number): string {
  const ledger = getCustomerLedger(customerId)
  const c = ledger.customer
  const rows = ledger.lines
    .map(
      (l) =>
        `${(l.date || '').slice(0, 10).padEnd(12)}${l.reference.padEnd(14)}${l.detail.slice(0, 26).padEnd(28)}${l.debit.toFixed(2).padStart(12)}${l.credit.toFixed(2).padStart(12)}${l.balance.toFixed(2).padStart(14)}`
    )
    .join('\n')
  return [
    'SALEEM SUPER STORE — CUSTOMER STATEMENT',
    `Customer: ${c.name} (${c.code})   Phone: ${c.phone ?? '—'}`,
    `Credit limit: ${c.creditLimit === null ? 'No limit' : `PKR ${c.creditLimit.toFixed(2)}`}`,
    ''.padEnd(102, '─'),
    `Date         Reference     Detail                        Debit        Credit        Balance`,
    rows || '(no activity)',
    ''.padEnd(102, '─'),
    `OUTSTANDING BALANCE: PKR ${ledger.closingBalance.toFixed(2)}`,
    ...ledger.ageing.filter((b) => b.amount > 0).map((b) => `  ${b.bucket}: PKR ${b.amount.toFixed(2)}`)
  ].join('\n')
}
