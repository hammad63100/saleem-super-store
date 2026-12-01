// ─── Point of sale: checkout, held carts, invoice history (PRD POS-01..POS-09)
// All checkout side effects (sale, items, payments, stock movements, invoice
// number) commit in ONE SQLite transaction. cart_token makes retries
// idempotent — a repeated submission can never double-post an invoice.
import { getDb, round2 } from '../db/connection'
import { recordMovement, getBatchAvailability } from './inventory'
import { nextInvoiceNo, getSettings } from './settings'
import { logAudit } from './audit'
import { postJournal, ACC, moneyAccount } from './ledger'
import { recordCashMovement } from './shifts'
import { assertCreditAllowed } from './customers'
import { currentActor } from './auth'
import type { CheckoutRequest, SaleSummary, SaleDetail, HeldCart, CartLineInput } from '../../shared/types'

export class CheckoutError extends Error {
  code: 'INSUFFICIENT_STOCK' | 'BELOW_COST' | 'INVALID_INPUT' | 'EXPIRED_ONLY'
  constructor(code: CheckoutError['code'], message: string) {
    super(message)
    this.code = code
  }
}

export interface SaleFilter {
  q?: string
  from?: string
  to?: string
  method?: string
  status?: string
  createdBy?: string
  limit?: number
  offset?: number
}

function mapSummary(row: Record<string, unknown>): SaleSummary {
  return {
    id: row.id as number,
    invoiceNo: row.invoice_no as string,
    status: row.status as string,
    customerName: (row.customer_name as string | null) ?? null,
    customerId: (row.customer_id as number | null) ?? null,
    customerCode: (row.customer_code as string | null) ?? null,
    createdBy: (row.created_by as string) ?? 'admin',
    subtotal: row.subtotal as number,
    discountTotal: row.discount_total as number,
    taxTotal: row.tax_total as number,
    total: row.total as number,
    returnedTotal: round2((row.returned_total as number) ?? 0),
    cashReceived: (row.cash_received as number | null) ?? null,
    changeDue: (row.change_due as number | null) ?? null,
    createdAt: row.created_at as string,
    paymentMethods: (row.payment_methods as string) ?? '',
    itemCount: row.item_count as number
  }
}

const SALE_SELECT = `SELECT s.*,
  (SELECT COUNT(*) FROM sale_items si WHERE si.sale_id = s.id) AS item_count,
  (SELECT GROUP_CONCAT(pm.method, '+') FROM payments pm WHERE pm.sale_id = s.id) AS payment_methods,
  c.code AS customer_code
  FROM sales s LEFT JOIN customers c ON c.id = s.customer_id`

export function listSales(filter: SaleFilter): { sales: SaleSummary[]; total: number } {
  const db = getDb()
  const limit = Math.min(filter.limit ?? 100, 500)
  const offset = filter.offset ?? 0
  const where: string[] = []
  const params: unknown[] = []
  if (filter.status) {
    where.push('s.status = ?')
    params.push(filter.status)
  }
  if (filter.from) {
    where.push('s.created_at >= ?')
    params.push(filter.from)
  }
  if (filter.to) {
    where.push('s.created_at <= ?')
    params.push(filter.to + (filter.to.length === 10 ? 'T23:59:59Z' : ''))
  }
  if (filter.method) {
    where.push('EXISTS (SELECT 1 FROM payments pm WHERE pm.sale_id = s.id AND pm.method = ?)')
    params.push(filter.method)
  }
  if (filter.q) {
    where.push('(s.invoice_no LIKE ? OR s.customer_name LIKE ? OR s.total LIKE ?)')
    const like = `%${filter.q}%`
    params.push(like, like, like)
  }
  if (filter.createdBy) {
    where.push('s.created_by = ?')
    params.push(filter.createdBy)
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : ''
  const total = (
    db.prepare(`SELECT COUNT(*) AS c FROM sales s ${whereSql}`).get(...params) as { c: number }
  ).c
  const rows = db
    .prepare(
      `${SALE_SELECT} ${whereSql} ORDER BY s.id DESC LIMIT ? OFFSET ?`
    )
    .all(...params, limit, offset) as Record<string, unknown>[]
  return { sales: rows.map(mapSummary), total }
}

export function getSale(id: number): SaleDetail {
  const db = getDb()
  const row = db
    .prepare(`${SALE_SELECT} WHERE s.id = ?`)
    .get(id) as Record<string, unknown> | undefined
  if (!row) throw new Error('Invoice not found.')
  const lineRows = db
    .prepare(
      `SELECT id, product_id, name_snapshot, sku_snapshot, unit, qty, unit_price,
              discount, tax_rate, tax_amount, line_total, price_override, unit_cost_snapshot
       FROM sale_items WHERE sale_id = ? ORDER BY id`
    )
    .all(id) as {
    id: number
    product_id: number | null
    name_snapshot: string
    sku_snapshot: string
    unit: string
    qty: number
    unit_price: number
    discount: number
    tax_rate: number
    tax_amount: number
    line_total: number
    price_override: number
    unit_cost_snapshot: number
  }[]
  const lines: SaleDetail['lines'] = lineRows.map((r) => ({
    id: r.id,
    productId: r.product_id,
    name: r.name_snapshot,
    sku: r.sku_snapshot,
    unit: r.unit,
    qty: r.qty,
    unitPrice: r.unit_price,
    discount: r.discount,
    taxRate: r.tax_rate,
    taxAmount: r.tax_amount,
    lineTotal: r.line_total,
    priceOverride: r.price_override,
    unitCostSnapshot: r.unit_cost_snapshot
  }))
  const paymentRows = db
    .prepare('SELECT id, method, amount, reference FROM payments WHERE sale_id = ? ORDER BY id')
    .all(id) as { id: number; method: string; amount: number; reference: string | null }[]
  const payments: SaleDetail['payments'] = paymentRows.map((r) => ({
    id: r.id,
    method: r.method,
    amount: r.amount,
    reference: r.reference
  }))
  const summary = mapSummary(row)
  return { ...summary, lines, payments }
}

// ─── Held carts (PRD POS-08) ────────────────────────────────────────────────
// Held drafts never touch stock; availability is re-validated at completion.

export function holdCart(lines: CartLineInput[], customerName: string | null): number {
  const db = getDb()
  const apply = db.transaction(() => {
    const info = db
      .prepare(
        `INSERT INTO sales (invoice_no, status, held_at, customer_name, subtotal, total)
         VALUES (?, 'held', strftime('%Y-%m-%dT%H:%M:%fZ','now'), ?, 0, 0)`
      )
      .run(`HOLD-${Date.now()}`, customerName) as { lastInsertRowid: number | bigint }
    const saleId = Number(info.lastInsertRowid)
    for (const line of lines) {
      const p = db.prepare('SELECT name, sku, base_unit FROM products WHERE id = ?').get(line.productId) as {
        name: string
        sku: string
        base_unit: string
      }
      db.prepare(
        `INSERT INTO sale_items (sale_id, product_id, name_snapshot, sku_snapshot, unit, qty, unit_price, discount, tax_rate, tax_amount, line_total, unit_cost_snapshot)
         VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, 0, ?, 0)`
      ).run(
        saleId,
        line.productId,
        p?.name ?? '?',
        p?.sku ?? '',
        line.unit || p?.base_unit || 'pcs',
        line.qty,
        line.unitPrice,
        round2(line.qty * line.unitPrice)
      )
    }
    logAudit({ action: 'sale.held', entity: 'sale', entityId: saleId })
    return saleId
  })
  return apply()
}

export function listHeld(): HeldCart[] {
  const db = getDb()
  const rows = db
    .prepare(
      `SELECT s.id, s.created_at, s.customer_name,
        (SELECT COUNT(*) FROM sale_items si WHERE si.sale_id = s.id) AS item_count,
        (SELECT COALESCE(SUM(line_total), 0) FROM sale_items si WHERE si.sale_id = s.id) AS total
       FROM sales s WHERE s.status = 'held' ORDER BY s.id DESC`
    )
    .all() as { id: number; created_at: string; customer_name: string | null; item_count: number; total: number }[]
  return rows.map((r) => ({
    saleId: r.id,
    label: r.customer_name?.trim() ? `${r.customer_name} — ${new Date(r.created_at).toLocaleString()}` : new Date(r.created_at).toLocaleString(),
    createdAt: r.created_at,
    itemCount: r.item_count,
    total: round2(r.total)
  }))
}

export function resumeHeld(saleId: number): CartLineInput[] {
  const db = getDb()
  const sale = db.prepare("SELECT id FROM sales WHERE id = ? AND status = 'held'").get(saleId) as { id: number } | undefined
  if (!sale) throw new Error('Held cart not found.')
  const rows = db
    .prepare('SELECT product_id, qty, unit, unit_price, discount FROM sale_items WHERE sale_id = ?')
    .all(saleId) as {
    product_id: number
    qty: number
    unit: string
    unit_price: number
    discount: number
  }[]
  db.prepare('DELETE FROM sales WHERE id = ?').run(saleId) // draft is re-opened into the POS
  logAudit({ action: 'sale.resumed', entity: 'sale', entityId: saleId })
  return rows.map((r) => ({
    productId: r.product_id,
    qty: r.qty,
    unit: r.unit,
    unitPrice: r.unit_price,
    discount: r.discount
  }))
}

export function cancelHeld(saleId: number): void {
  getDb().prepare("DELETE FROM sales WHERE id = ? AND status = 'held'").run(saleId)
  logAudit({ action: 'sale.hold_cancelled', entity: 'sale', entityId: saleId })
}

// ─── Checkout (PRD POS-05, POS-06) ──────────────────────────────────────────

interface PreparedLine {
  productId: number
  name: string
  sku: string
  unit: string
  qty: number
  unitPrice: number
  lineDiscount: number
  taxRate: number
  taxable: number
  taxAmount: number
  lineTotal: number
  unitCost: number
  override: boolean
  originalPrice: number | null
  overrideReason: string | null
  batches: { batchCode: string; expiryDate: string | null; qty: number }[]
}

export function checkout(req: CheckoutRequest): SaleDetail {
  const db = getDb()
  const settings = getSettings()
  const today = new Date().toISOString().slice(0, 10)

  if (!req.cartToken) throw new CheckoutError('INVALID_INPUT', 'Missing cart token.')

  // Idempotency: same token already completed → return that invoice unchanged.
  const existing = db
    .prepare("SELECT id FROM sales WHERE cart_token = ? AND status = 'completed'")
    .get(req.cartToken) as { id: number } | undefined
  if (existing) return getSale(existing.id)

  if (!req.lines.length) throw new CheckoutError('INVALID_INPUT', 'Cart is empty.')
  if (!req.payments.length) throw new CheckoutError('INVALID_INPUT', 'Add at least one payment.')

  const apply = db.transaction((): number => {
    const prepared: PreparedLine[] = []
    const seen = new Set<number>()
    for (const line of req.lines) {
      if (!Number.isFinite(line.qty) || line.qty <= 0)
        throw new CheckoutError('INVALID_INPUT', 'Quantity must be greater than zero.')
      if (!Number.isFinite(line.unitPrice) || line.unitPrice < 0)
        throw new CheckoutError('INVALID_INPUT', 'Unit price cannot be negative.')
      if (!Number.isFinite(line.discount) || line.discount < 0)
        throw new CheckoutError('INVALID_INPUT', 'Discount cannot be negative.')
      if (seen.has(line.productId)) continue
      seen.add(line.productId)

      const p = db
        .prepare(
          `SELECT p.*, t.rate_percent FROM products p
           LEFT JOIN tax_categories t ON t.id = p.tax_category_id
           WHERE p.id = ? AND p.is_active = 1 AND p.archived_at IS NULL`
        )
        .get(line.productId) as
        | { id: number; name: string; sku: string; base_unit: string; retail_price: number; avg_cost: number; track_batches: number; rate_percent: number | null }
        | undefined
      if (!p) throw new CheckoutError('INVALID_INPUT', `Product #${line.productId} is not available for sale.`)

      // Price override guard + below-cost guard (PRD checkout exceptions)
      const override = round2(line.unitPrice) !== round2(p.retail_price)
      if (override && !line.overrideReason?.trim()) {
        throw new CheckoutError(
          'INVALID_INPUT',
          `Price override on "${p.name}" requires a reason.`
        )
      }
      if (override && round2(line.unitPrice) < round2(p.avg_cost) && p.avg_cost > 0) {
        if (!settings.allowBelowCostSale && !line.belowCostConfirmed) {
          throw new CheckoutError(
            'BELOW_COST',
            `Price for "${p.name}" is below cost (PKR ${p.avg_cost.toFixed(2)}). Confirm to proceed.`
          )
        }
      }

      // Stock validation with FEFO batch allocation (PRD POS-08, INV-06)
      const qty = round2(line.qty)
      const batches: PreparedLine['batches'] = []
      if (p.track_batches) {
        const avail = getBatchAvailability(p.id)
        const allocatable = avail.filter((b) => !b.expiryDate || b.expiryDate >= today)
        const expiredQty = round2(
          avail.filter((b) => b.expiryDate && b.expiryDate < today).reduce((s, b) => s + b.qty, 0)
        )
        const nonExpired = round2(allocatable.reduce((s, b) => s + b.qty, 0))
        if (nonExpired + 1e-9 < qty) {
          if (nonExpired + expiredQty + 1e-9 >= qty) {
            throw new CheckoutError(
              'EXPIRED_ONLY',
              `"${p.name}": only expired batch stock remains for the requested quantity. Sale is blocked.`
            )
          }
          throw new CheckoutError(
            'INSUFFICIENT_STOCK',
            `"${p.name}": insufficient stock — requested ${qty}, available ${Math.max(nonExpired, 0)}.`
          )
        }
        let remaining = qty
        for (const b of allocatable) {
          if (remaining <= 1e-9) break
          const take = Math.min(remaining, b.qty)
          batches.push({ batchCode: b.batchCode, expiryDate: b.expiryDate, qty: round2(take) })
          remaining = round2(remaining - take)
        }
      } else {
        const row = db
          .prepare(
            `SELECT COALESCE(SUM(quantity), 0) AS s FROM inventory_movements
             WHERE product_id = ? AND bucket = 'available'`
          )
          .get(p.id) as { s: number }
        if (row.s + 1e-9 < qty) {
          throw new CheckoutError(
            'INSUFFICIENT_STOCK',
            `"${p.name}": insufficient stock — requested ${qty}, available ${Math.max(row.s, 0)}.`
          )
        }
      }

      const gross = round2(qty * line.unitPrice)
      const taxable = round2(Math.max(gross - line.discount, 0))
      prepared.push({
        productId: p.id,
        name: p.name,
        sku: p.sku,
        unit: line.unit || p.base_unit,
        qty,
        unitPrice: round2(line.unitPrice),
        lineDiscount: round2(line.discount),
        taxRate: p.rate_percent ?? 0,
        taxable,
        taxAmount: 0,
        lineTotal: 0,
        unitCost: p.avg_cost,
        override,
        originalPrice: override ? p.retail_price : null,
        overrideReason: line.overrideReason?.trim() ?? null,
        batches
      })
    }

    // Invoice-level discount, prorated across lines for tax purposes
    const subtotal = round2(prepared.reduce((s, l) => s + l.taxable, 0))
    const invoiceDiscount = Math.min(
      round2(Math.max(req.invoiceDiscount || 0, 0)),
      subtotal
    )
    for (const l of prepared) {
      const share = subtotal > 0 ? l.taxable / subtotal : 0
      const lineShare = round2(invoiceDiscount * share)
      const taxable = round2(Math.max(l.taxable - lineShare, 0))
      l.taxable = taxable
      l.taxAmount = round2((taxable * l.taxRate) / 100)
      l.lineTotal = round2(taxable + l.taxAmount)
    }

    const taxTotal = round2(prepared.reduce((s, l) => s + l.taxAmount, 0))
    const total = round2(prepared.reduce((s, l) => s + l.lineTotal, 0))
    if (total <= 0) throw new CheckoutError('INVALID_INPUT', 'Invoice total must be greater than zero.')

    // ── Payment validation (POS-05, CRM-02): split payments, credit portion ──
    const nonCredit = round2(
      req.payments.filter((p) => p.method !== 'credit').reduce((s, p) => s + p.amount, 0)
    )
    const creditGiven = round2(
      req.payments.filter((p) => p.method === 'credit').reduce((s, p) => s + p.amount, 0)
    )
    const creditPortion = round2(Math.max(total - nonCredit, 0))
    if (creditGiven === 0 && nonCredit + 1e-9 < total) {
      throw new CheckoutError(
        'INVALID_INPUT',
        `Payments (PKR ${nonCredit.toFixed(2)}) are less than the invoice total (PKR ${total.toFixed(2)}).`
      )
    }
    if (creditGiven > 0) {
      if (!req.customerId) {
        throw new CheckoutError('INVALID_INPUT', 'Credit sales require an identified customer.')
      }
      if (Math.abs(creditGiven - creditPortion) > 0.01) {
        throw new CheckoutError(
          'INVALID_INPUT',
          `Credit amount (PKR ${creditGiven.toFixed(2)}) must equal the unpaid balance (PKR ${creditPortion.toFixed(2)}).`
        )
      }
      assertCreditAllowed(req.customerId, creditPortion)
    }
    const cashPaidNow = round2(
      req.payments.filter((p) => p.method === 'cash').reduce((s, p) => s + p.amount, 0)
    )
    const rawChange = round2(nonCredit - total)
    if (rawChange > 0 && rawChange > cashPaidNow + 0.01) {
      throw new CheckoutError(
        'INVALID_INPUT',
        'Excess payment cannot be returned as change from non-cash methods. Reduce the payment amount.'
      )
    }
    const changeDue = round2(Math.max(rawChange, 0))
    const cashReceived = round2(
      req.cashReceived > 0
        ? req.cashReceived
        : req.payments.filter((p) => p.method === 'cash').reduce((s, p) => s + p.amount, 0)
    )

    // Customer / employee attribution (CRM-01, HR-04)
    let customerName: string | null = req.customerName?.trim() || null
    if (req.customerId) {
      const cust = db
        .prepare('SELECT name FROM customers WHERE id = ? AND is_active = 1')
        .get(req.customerId) as { name: string } | undefined
      if (!cust) throw new CheckoutError('INVALID_INPUT', 'Customer not found or inactive.')
      customerName = cust.name
    }
    const creditDueDate =
      creditPortion > 0
        ? new Date(Date.now() + settings.creditDueDays * 86_400_000).toISOString().slice(0, 10)
        : null
    const activeShift = db
      .prepare("SELECT id FROM cash_shifts WHERE status = 'open' ORDER BY id DESC LIMIT 1")
      .get() as { id: number } | undefined

    // ── Commit: everything below succeeds or rolls back together ──
    const invoiceNo = nextInvoiceNo()
    const saleInfo = db
      .prepare(
        `INSERT INTO sales (invoice_no, cart_token, status, customer_name, customer_id, employee_id,
           shift_id, credit_due_date, subtotal, discount_total,
           tax_total, total, cash_received, change_due, notes, completed_at, created_by)
         VALUES (?, ?, 'completed', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ','now'), ?)`
      )
      .run(
        invoiceNo,
        req.cartToken,
        customerName,
        req.customerId ?? null,
        req.employeeId ?? null,
        activeShift?.id ?? null,
        creditDueDate,
        subtotal,
        round2(invoiceDiscount + prepared.reduce((s, l) => s + l.lineDiscount, 0)),
        taxTotal,
        total,
        cashReceived,
        changeDue,
        req.notes?.trim() || null,
        currentActor()
      ) as { lastInsertRowid: number | bigint }
    const saleId = Number(saleInfo.lastInsertRowid)

    for (const l of prepared) {
      const itemInfo = db
        .prepare(
          `INSERT INTO sale_items (sale_id, product_id, name_snapshot, sku_snapshot, unit, qty, unit_price,
             discount, tax_rate, tax_amount, line_total, unit_cost_snapshot, price_override, original_price)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          saleId,
          l.productId,
          l.name,
          l.sku,
          l.unit,
          l.qty,
          l.unitPrice,
          round2(l.lineDiscount + (subtotal > 0 ? 0 : 0)),
          l.taxRate,
          l.taxAmount,
          l.lineTotal,
          l.unitCost,
          l.override ? 1 : 0,
          l.originalPrice
        ) as { lastInsertRowid: number | bigint }
      const saleItemId = Number(itemInfo.lastInsertRowid)

      if (l.batches.length) {
        for (const b of l.batches) {
          db.prepare('INSERT INTO sale_item_batches (sale_item_id, batch_code, expiry_date, qty) VALUES (?, ?, ?, ?)').run(
            saleItemId,
            b.batchCode,
            b.expiryDate,
            b.qty
          )
          recordMovement({
            productId: l.productId,
            movementType: 'sale',
            quantity: round2(-b.qty),
            unitCost: l.unitCost,
            batchCode: b.batchCode,
            expiryDate: b.expiryDate,
            reason: `Sale ${invoiceNo} (batch ${b.batchCode})`,
            referenceType: 'sale',
            referenceId: invoiceNo
          })
        }
      } else {
        recordMovement({
          productId: l.productId,
          movementType: 'sale',
          quantity: round2(-l.qty),
          unitCost: l.unitCost,
          reason: `Sale ${invoiceNo}`,
          referenceType: 'sale',
          referenceId: invoiceNo
        })
      }

      if (l.override) {
        logAudit({
          action: 'sale.price_override',
          entity: 'sale_item',
          entityId: saleItemId,
          oldValue: { unitPrice: l.originalPrice },
          newValue: { unitPrice: l.unitPrice },
          reason: l.overrideReason
        })
      }
    }

    for (const p of req.payments) {
      db.prepare('INSERT INTO payments (sale_id, method, amount, reference) VALUES (?, ?, ?, ?)').run(
        saleId,
        p.method,
        round2(p.amount),
        p.reference || null
      )
    }

    // Cash drawer tracking for the open shift (ACC-02)
    const cashPaid = round2(req.payments.filter((p) => p.method === 'cash').reduce((s, p) => s + p.amount, 0))
    const cashChangeGiven = round2(req.payments.filter((p) => p.method === 'cash').length ? changeDue : 0)
    if (activeShift && cashPaid > 0) {
      recordCashMovement('sale_cash', round2(cashPaid - cashChangeGiven), invoiceNo, `Cash sale ${invoiceNo}`)
    }

    // Double-entry journal (FIN-02): money in / AR up; revenue + tax out; COGS.
    // Cash is booked NET of change given (change physically returns to the customer).
    const costTotal = round2(prepared.reduce((s, l) => s + l.qty * l.unitCost, 0))
    const journal: { account: string; debit?: number; credit?: number }[] = []
    let changeToAbsorb = changeDue
    for (const p of req.payments) {
      if (p.method === 'credit') continue
      const acc = moneyAccount(p.method)
      let amount = round2(p.amount)
      if (p.method === 'cash' && changeToAbsorb > 0) {
        const absorbed = round2(Math.min(amount, changeToAbsorb))
        amount = round2(amount - absorbed)
        changeToAbsorb = round2(changeToAbsorb - absorbed)
      }
      const existing = journal.find((j) => j.account === acc)
      if (existing) existing.debit = round2((existing.debit ?? 0) + amount)
      else journal.push({ account: acc, debit: amount })
    }
    if (creditPortion > 0) journal.push({ account: ACC.AR, debit: creditPortion })
    journal.push({ account: ACC.SALES, credit: round2(total - taxTotal) })
    if (taxTotal > 0) journal.push({ account: ACC.TAX_PAYABLE, credit: taxTotal })
    journal.push({ account: ACC.COGS, debit: costTotal })
    journal.push({ account: ACC.INVENTORY, credit: costTotal })
    postJournal(journal, `Sale ${invoiceNo}${customerName ? ` — ${customerName}` : ''}`, 'sale', invoiceNo)

    logAudit({
      action: 'sale.completed',
      entity: 'sale',
      entityId: saleId,
      newValue: { invoiceNo, total, payments: req.payments.map((p) => p.method) }
    })
    return saleId
  })

  const saleId = apply()
  return getSale(saleId)
}
