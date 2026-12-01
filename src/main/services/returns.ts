// ─── Sales returns (PRD POS-10) ─────────────────────────────────────────────
// Locate the original invoice, validate remaining returnable quantities, and
// refund from the ORIGINAL transaction prices/discounts/tax. Resalable goods
// restock to the available bucket; non-resalable go to damaged quarantine.
// Refunds pay out in cash or as a credit note on the customer account.
// Finalized invoices are never modified or deleted — returns are new documents.
import { getDb, round2 } from '../db/connection'
import { logAudit } from './audit'
import { recordMovement } from './inventory'
import { postJournal, ACC } from './ledger'
import { recordCashMovement } from './shifts'
import type { ReturnableLine, SaleReturn, SaleReturnInput } from '../../shared/types'

function nextReturnNo(): string {
  const db = getDb()
  const row = db.prepare("SELECT value FROM counters WHERE name = 'sale_return'").get() as { value: number } | undefined
  const next = (row?.value ?? 0) + 1
  if (row) db.prepare("UPDATE counters SET value = ? WHERE name = 'sale_return'").run(next)
  else db.prepare("INSERT INTO counters (name, value) VALUES ('sale_return', ?)").run(next)
  return `RET-${String(next).padStart(5, '0')}`
}

/** Lines of a sale with per-line returnable quantity (sold − already returned). */
export function getReturnableLines(saleId: number): {
  saleId: number
  invoiceNo: string
  customerName: string | null
  customerId: number | null
  createdAt: string
  lines: ReturnableLine[]
} {
  const db = getDb()
  const sale = db
    .prepare("SELECT id, invoice_no, customer_name, customer_id, created_at FROM sales WHERE id = ? AND status = 'completed'")
    .get(saleId) as
    | { id: number; invoice_no: string; customer_name: string | null; customer_id: number | null; created_at: string }
    | undefined
  if (!sale) throw new Error('Invoice not found or not finalized.')
  const items = db
    .prepare(
      `SELECT si.id, si.product_id, si.name_snapshot, si.sku_snapshot, si.unit, si.qty,
              si.unit_price, si.tax_rate, si.tax_amount, si.line_total, si.unit_cost_snapshot
       FROM sale_items si WHERE si.sale_id = ? ORDER BY si.id`
    )
    .all(saleId) as {
    id: number
    product_id: number
    name_snapshot: string
    sku_snapshot: string
    unit: string
    qty: number
    unit_price: number
    tax_rate: number
    tax_amount: number
    line_total: number
    unit_cost_snapshot: number
  }[]
  const returnedStmt = db.prepare(
    'SELECT COALESCE(SUM(srl.qty), 0) AS q FROM sale_return_lines srl JOIN sale_returns sr ON sr.id = srl.return_id WHERE srl.sale_item_id = ?'
  )
  const lines: ReturnableLine[] = items.map((it) => {
    const returned = (returnedStmt.get(it.id) as { q: number }).q
    const perUnit = round2(it.line_total / it.qty) // effective price incl. prorated discounts
    return {
      saleItemId: it.id,
      productId: it.product_id,
      name: it.name_snapshot,
      sku: it.sku_snapshot,
      unit: it.unit,
      qtySold: round2(it.qty),
      qtyReturned: round2(returned),
      returnableQty: round2(Math.max(it.qty - returned, 0)),
      unitPrice: round2(it.unit_price),
      taxRate: it.tax_rate,
      refundPerUnit: perUnit,
      unitCost: round2(it.unit_cost_snapshot),
      batchCode: null,
      productName: it.name_snapshot
    }
  })
  return {
    saleId,
    invoiceNo: sale.invoice_no,
    customerName: sale.customer_name,
    customerId: sale.customer_id,
    createdAt: sale.created_at,
    lines
  }
}

/** Create a return document; restock + refund + ledger post atomically. */
export function createSaleReturn(input: SaleReturnInput): SaleReturn {
  const db = getDb()
  if (!input.lines?.length) throw new Error('Select at least one line to return.')
  if (!input.reason?.trim()) throw new Error('A return reason is required.')
  const apply = db.transaction((): number => {
    const info0 = getReturnableLines(input.saleId)
    if (input.refundMethod === 'credit_note' && !info0.customerId) {
      throw new Error('Credit note refunds require the invoice to have an identified customer.')
    }
    const returnNo = nextReturnNo()
    const sale = db
      .prepare('SELECT invoice_no, customer_id, customer_name FROM sales WHERE id = ?')
      .get(input.saleId) as { invoice_no: string; customer_id: number | null; customer_name: string | null }

    let subtotal = 0
    let taxTotal = 0
    let refundTotal = 0
    const prepared: {
      saleItemId: number
      productId: number
      name: string
      sku: string
      qty: number
      unitPrice: number
      taxAmount: number
      refundAmount: number
      resalable: boolean
      unitCost: number
      batchCode: string | null
    }[] = []

    for (const l of input.lines) {
      const item = info0.lines.find((x) => x.saleItemId === l.saleItemId)
      if (!item) throw new Error('Return line does not belong to this invoice.')
      if (!Number.isFinite(l.qty) || l.qty <= 0) throw new Error('Return quantity must be greater than zero.')
      if (round2(l.qty) > item.returnableQty + 1e-9) {
        throw new Error(
          `"${item.name}": cannot return ${l.qty} — only ${item.returnableQty} still returnable on this invoice.`
        )
      }
      const qty = round2(l.qty)
      const refundAmount = round2(item.refundPerUnit * qty)
      const lineTaxRate = item.taxRate || 0
      const netPart = round2(refundAmount / (1 + lineTaxRate / 100))
      const taxPart = round2(refundAmount - netPart)
      subtotal = round2(subtotal + netPart)
      taxTotal = round2(taxTotal + taxPart)
      refundTotal = round2(refundTotal + refundAmount)

      // Restock batch info: recover the batch consumed by this sale item, if any
      const batchRow = db
        .prepare('SELECT batch_code, qty FROM sale_item_batches WHERE sale_item_id = ? ORDER BY qty DESC LIMIT 1')
        .get(l.saleItemId) as { batch_code: string | null; qty: number } | undefined
      const batchCode = batchRow?.batch_code ?? null

      prepared.push({
        saleItemId: l.saleItemId,
        productId: item.productId,
        name: item.name,
        sku: item.sku,
        qty,
        unitPrice: item.refundPerUnit,
        taxAmount: taxPart,
        refundAmount,
        resalable: Boolean(l.resalable),
        unitCost: item.unitCost,
        batchCode
      })
    }

    const info = db
      .prepare(
        `INSERT INTO sale_returns (return_no, sale_id, customer_id, subtotal, tax_total, refund_total, refund_method, reason)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        returnNo,
        input.saleId,
        sale.customer_id ?? null,
        subtotal,
        taxTotal,
        refundTotal,
        input.refundMethod,
        input.reason.trim()
      ) as { lastInsertRowid: number | bigint }
    const returnId = Number(info.lastInsertRowid)

    for (const p of prepared) {
      db.prepare(
        `INSERT INTO sale_return_lines (return_id, sale_item_id, product_id, qty, unit_price, tax_amount,
           refund_amount, resalable, unit_cost, batch_code)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        returnId,
        p.saleItemId,
        p.productId,
        p.qty,
        p.unitPrice,
        p.taxAmount,
        p.refundAmount,
        p.resalable ? 1 : 0,
        p.unitCost,
        p.batchCode
      )
      // Restock: resalable → available bucket; non-resalable → damaged quarantine
      recordMovement({
        productId: p.productId,
        movementType: 'customer_return',
        bucket: p.resalable ? 'available' : 'damaged',
        quantity: round2(p.qty),
        unitCost: p.resalable ? p.unitCost : null,
        batchCode: p.batchCode,
        reason: `Return ${returnNo} — ${input.reason.trim()}`,
        referenceType: 'sale_return',
        referenceId: returnNo
      })
    }

    // Track the returned amount on the invoice (never delete or mutate totals)
    db.prepare('UPDATE sales SET returned_total = returned_total + ? WHERE id = ?').run(refundTotal, input.saleId)

    // Journal: reverse revenue (excl. tax) + tax payable; reverse COGS at cost.
    // Cash refund → cash out; credit note → reduce customer AR.
    const costTotal = round2(prepared.reduce((s, p) => s + p.qty * p.unitCost, 0))
    postJournal(
      [
        { account: ACC.SALES_RETURNS, debit: subtotal },
        { account: ACC.TAX_PAYABLE, debit: taxTotal },
        { account: ACC.INVENTORY, debit: costTotal },
        { account: ACC.COGS, credit: costTotal },
        input.refundMethod === 'cash'
          ? { account: ACC.CASH, credit: refundTotal }
          : { account: ACC.AR, credit: refundTotal }
      ],
      `Sales return ${returnNo} — invoice ${sale.invoice_no}`,
      'sale_return',
      returnId
    )

    if (input.refundMethod === 'cash') {
      recordCashMovement('refund', round2(-refundTotal), sale.invoice_no, `Refund ${returnNo}`)
    }

    logAudit({
      action: 'sale.returned',
      entity: 'sale_return',
      entityId: returnId,
      newValue: { returnNo, invoice: sale.invoice_no, refundTotal, method: input.refundMethod, reason: input.reason }
    })
    return returnId
  })
  return getSaleReturn(apply())
}

export function getSaleReturn(id: number): SaleReturn {
  const db = getDb()
  const r = db
    .prepare(
      `SELECT sr.*, s.invoice_no, s.customer_name FROM sale_returns sr
       JOIN sales s ON s.id = sr.sale_id WHERE sr.id = ?`
    )
    .get(id) as
    | Record<string, unknown>
    | undefined
  if (!r) throw new Error('Return not found.')
  const lines = (
    db
      .prepare(
        `SELECT p.name, p.sku, srl.qty, srl.refund_amount, srl.resalable, srl.batch_code
         FROM sale_return_lines srl JOIN products p ON p.id = srl.product_id
         WHERE srl.return_id = ? ORDER BY srl.id`
      )
      .all(id) as { name: string; sku: string; qty: number; refund_amount: number; resalable: number; batch_code: string | null }[]
  ).map((l) => ({
    name: l.name,
    sku: l.sku,
    qty: round2(l.qty),
    refundAmount: round2(l.refund_amount),
    resalable: l.resalable,
    batchCode: l.batch_code
  }))
  return {
    id: r.id as number,
    returnNo: r.return_no as string,
    saleId: r.sale_id as number,
    invoiceNo: r.invoice_no as string,
    customerName: (r.customer_name as string | null) ?? null,
    refundMethod: r.refund_method as string,
    reason: r.reason as string,
    subtotal: round2((r.subtotal as number) ?? 0),
    taxTotal: round2((r.tax_total as number) ?? 0),
    refundTotal: round2((r.refund_total as number) ?? 0),
    createdAt: r.created_at as string,
    lines
  }
}

export function listSaleReturns(filter: { saleId?: number; q?: string } = {}): SaleReturn[] {
  const db = getDb()
  const where: string[] = []
  const params: unknown[] = []
  if (filter.saleId) {
    where.push('sr.sale_id = ?')
    params.push(filter.saleId)
  }
  if (filter.q) {
    where.push('(sr.return_no LIKE ? OR s.invoice_no LIKE ?)')
    params.push(`%${filter.q}%`, `%${filter.q}%`)
  }
  const ids = db
    .prepare(
      `SELECT sr.id FROM sale_returns sr JOIN sales s ON s.id = sr.sale_id
       ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY sr.id DESC LIMIT 200`
    )
    .all(...params) as { id: number }[]
  return ids.map((r) => getSaleReturn(r.id))
}
