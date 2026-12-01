// ─── Purchasing, suppliers & payable (PRD PUR-01..PUR-05, §4.2) ──────────────
// Purchase orders stay drafts until approved. Stock moves ONLY when a goods
// receipt posts; paying the supplier is a separate act (PRD 4.4 controls).
// Supplier invoices are unique per supplier; payments support partials; the
// supplier ledger + ageing reconcile from GRNs, payments and returns.
import { getDb, round2 } from '../db/connection'
import { logAudit } from './audit'
import { recordMovement } from './inventory'
import { postJournal, ACC, moneyAccount } from './ledger'
import { recordCashMovement } from './shifts'
import type {
  SupplierFull,
  SupplierInput,
  SupplierLedger,
  SupplierLedgerLine,
  PurchaseOrder,
  PurchaseOrderInput,
  GoodsReceipt,
  GoodsReceiptInput,
  SupplierPaymentInput,
  PurchaseReturn,
  PurchaseReturnInput
} from '../../shared/types'

function nextNo(counter: 'po' | 'grn' | 'pr', prefix: 'PO' | 'GRN' | 'PR'): string {
  const db = getDb()
  const row = db.prepare('SELECT value FROM counters WHERE name = ?').get(counter) as { value: number } | undefined
  const next = (row?.value ?? 0) + 1
  if (row) db.prepare('UPDATE counters SET value = ? WHERE name = ?').run(next, counter)
  else db.prepare('INSERT INTO counters (name, value) VALUES (?, ?)').run(counter, next)
  return `${prefix}-${String(next).padStart(5, '0')}`
}

// ── Suppliers ────────────────────────────────────────────────────────────────

/** AP per supplier: opening + posted GRNs − payments − return credits/refunds. */
export function payableBalance(supplierId: number): number {
  const db = getDb()
  const row = db
    .prepare(
      `SELECT (su.opening_payable
          + (SELECT COALESCE(SUM(total), 0) FROM goods_receipts WHERE supplier_id = su.id)
          - (SELECT COALESCE(SUM(sp.amount), 0) FROM supplier_payments sp WHERE sp.supplier_id = su.id AND sp.grn_id IS NOT NULL)
          - (SELECT COALESCE(SUM(amount), 0) FROM supplier_payments sp WHERE sp.supplier_id = su.id AND sp.grn_id IS NULL)
          - (SELECT COALESCE(SUM(pret.total), 0) FROM purchase_returns pret WHERE pret.supplier_id = su.id AND pret.settlement = 'credit')
        ) AS balance
       FROM suppliers su WHERE su.id = ?`
    )
    .get(supplierId) as { balance: number }
  if (!row) throw new Error('Supplier not found.')
  return round2(row.balance)
}

export function listSuppliersFull(q = ''): SupplierFull[] {
  const db = getDb()
  const rows = db
    .prepare(
      `SELECT su.*,
        (su.opening_payable
          + (SELECT COALESCE(SUM(total), 0) FROM goods_receipts WHERE supplier_id = su.id)
          - (SELECT COALESCE(SUM(sp.amount), 0) FROM supplier_payments sp WHERE sp.supplier_id = su.id)
          - (SELECT COALESCE(SUM(pret.total), 0) FROM purchase_returns pret WHERE pret.supplier_id = su.id AND pret.settlement = 'credit')
        ) AS payable_balance
       FROM suppliers su
       WHERE su.name LIKE ? OR su.phone LIKE ? OR su.contact_person LIKE ?
       ORDER BY su.is_active DESC, su.name`
    )
    .all(`%${q}%`, `%${q}%`, `%${q}%`) as Record<string, unknown>[]
  return rows.map((r) => ({
    id: r.id as number,
    name: r.name as string,
    contactPerson: (r.contact_person as string | null) ?? null,
    phone: (r.phone as string | null) ?? null,
    email: (r.email as string | null) ?? null,
    address: (r.address as string | null) ?? null,
    paymentTerms: (r.payment_terms as string | null) ?? null,
    openingPayable: round2((r.opening_payable as number) ?? 0),
    creditLimit: (r.credit_limit as number | null) ?? null,
    notes: (r.notes as string | null) ?? null,
    isActive: (r.is_active as number) ?? 1,
    payableBalance: round2((r.payable_balance as number) ?? 0)
  }))
}

export function saveSupplier(input: SupplierInput): SupplierFull {
  const db = getDb()
  if (!input.name?.trim()) throw new Error('Supplier name is required.')
  const apply = db.transaction((): number => {
    let id = input.id ?? 0
    if (id) {
      db.prepare(
        `UPDATE suppliers SET name = ?, contact_person = ?, phone = ?, email = ?, address = ?,
           payment_terms = ?, credit_limit = ?, notes = ?, is_active = ?
         WHERE id = ?`
      ).run(
        input.name.trim(),
        input.contactPerson?.trim() || null,
        input.phone?.trim() || null,
        input.email?.trim() || null,
        input.address?.trim() || null,
        input.paymentTerms?.trim() || null,
        input.creditLimit === null || input.creditLimit === undefined ? null : round2(input.creditLimit),
        input.notes?.trim() || null,
        input.isActive ? 1 : 0,
        id
      )
      logAudit({ action: 'supplier.updated', entity: 'supplier', entityId: id, newValue: { name: input.name } })
    } else {
      const info = db
        .prepare(
          `INSERT INTO suppliers (name, contact_person, phone, email, address, payment_terms,
             opening_payable, credit_limit, notes, is_active)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
        )
        .run(
          input.name.trim(),
          input.contactPerson?.trim() || null,
          input.phone?.trim() || null,
          input.email?.trim() || null,
          input.address?.trim() || null,
          input.paymentTerms?.trim() || null,
          round2(input.openingPayable || 0),
          input.creditLimit === null || input.creditLimit === undefined ? null : round2(input.creditLimit),
          input.notes?.trim() || null
        ) as { lastInsertRowid: number | bigint }
      id = Number(info.lastInsertRowid)
      if (round2(input.openingPayable || 0) > 0) {
        postJournal(
          [
            { account: ACC.OWNER_CAPITAL, debit: round2(input.openingPayable) },
            { account: ACC.AP, credit: round2(input.openingPayable) }
          ],
          `Opening payable — ${input.name.trim()}`,
          'supplier_opening',
          id
        )
      }
      logAudit({
        action: 'supplier.created',
        entity: 'supplier',
        entityId: id,
        newValue: { name: input.name, openingPayable: round2(input.openingPayable || 0) }
      })
    }
    return id
  })
  const id2 = apply()
  return listSuppliersFull().find((s) => s.id === id2)!
}

// ── Purchase orders (PUR-01) ─────────────────────────────────────────────────

export function savePurchaseOrder(input: PurchaseOrderInput): PurchaseOrder {
  const db = getDb()
  if (!input.lines?.length) throw new Error('Add at least one line to the purchase order.')
  const apply = db.transaction((): number => {
    let id = input.id ?? 0
    if (id) {
      const po = db.prepare("SELECT status FROM purchase_orders WHERE id = ?").get(id) as { status: string } | undefined
      if (!po) throw new Error('Purchase order not found.')
      if (po.status !== 'draft') throw new Error('Only draft purchase orders can be edited.')
      db.prepare('DELETE FROM purchase_order_lines WHERE po_id = ?').run(id)
      db.prepare('UPDATE purchase_orders SET supplier_id = ?, expected_date = ?, notes = ? WHERE id = ?').run(
        input.supplierId,
        input.expectedDate || null,
        input.notes?.trim() || null,
        id
      )
    } else {
      const info = db
        .prepare(
          `INSERT INTO purchase_orders (po_no, supplier_id, status, expected_date, notes)
           VALUES (?, ?, 'draft', ?, ?)`
        )
        .run(nextNo('po', 'PO'), input.supplierId, input.expectedDate || null, input.notes?.trim() || null) as {
        lastInsertRowid: number | bigint
      }
      id = Number(info.lastInsertRowid)
    }
    const stmt = db.prepare(
      'INSERT INTO purchase_order_lines (po_id, product_id, qty, unit_cost) VALUES (?, ?, ?, ?)'
    )
    for (const l of input.lines) {
      if (!Number.isFinite(l.qty) || l.qty <= 0) throw new Error('Order quantity must be greater than zero.')
      if (!Number.isFinite(l.unitCost) || l.unitCost < 0) throw new Error('Unit cost cannot be negative.')
      stmt.run(id, l.productId, round2(l.qty), round2(l.unitCost))
    }
    logAudit({ action: input.id ? 'po.updated' : 'po.created', entity: 'purchase_order', entityId: id })
    return id
  })
  return getPurchaseOrder(apply())
}

export function getPurchaseOrder(id: number): PurchaseOrder {
  const db = getDb()
  const po = db
    .prepare(
      `SELECT po.*, su.name AS supplier_name FROM purchase_orders po
       JOIN suppliers su ON su.id = po.supplier_id WHERE po.id = ?`
    )
    .get(id) as
    | {
        id: number
        po_no: string
        supplier_id: number
        supplier_name: string
        status: string
        expected_date: string | null
        notes: string | null
        created_at: string
        approved_at: string | null
      }
    | undefined
  if (!po) throw new Error('Purchase order not found.')
  const lines = (
    db
      .prepare(
        `SELECT pol.id, pol.product_id, p.sku, p.name, pol.qty, pol.unit_cost, pol.received_qty
         FROM purchase_order_lines pol JOIN products p ON p.id = pol.product_id
         WHERE pol.po_id = ? ORDER BY pol.id`
      )
      .all(id) as { id: number; product_id: number; sku: string; name: string; qty: number; unit_cost: number; received_qty: number }[]
  ).map((l) => ({
    id: l.id,
    productId: l.product_id,
    sku: l.sku,
    name: l.name,
    qty: round2(l.qty),
    unitCost: round2(l.unit_cost),
    receivedQty: round2(l.received_qty)
  }))
  return {
    id: po.id,
    poNo: po.po_no,
    supplierId: po.supplier_id,
    supplierName: po.supplier_name,
    status: po.status,
    expectedDate: po.expected_date,
    notes: po.notes,
    createdAt: po.created_at,
    approvedAt: po.approved_at,
    total: round2(lines.reduce((s, l) => s + l.qty * l.unitCost, 0)),
    lines
  }
}

export function listPurchaseOrders(filter: { status?: string; q?: string } = {}): PurchaseOrder[] {
  const db = getDb()
  const where: string[] = []
  const params: unknown[] = []
  if (filter.status) {
    where.push('po.status = ?')
    params.push(filter.status)
  }
  if (filter.q) {
    where.push('(po.po_no LIKE ? OR su.name LIKE ?)')
    params.push(`%${filter.q}%`, `%${filter.q}%`)
  }
  const ids = db
    .prepare(
      `SELECT po.id FROM purchase_orders po JOIN suppliers su ON su.id = po.supplier_id
       ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY po.id DESC LIMIT 200`
    )
    .all(...params) as { id: number }[]
  return ids.map((r) => getPurchaseOrder(r.id))
}

export function approvePurchaseOrder(id: number): PurchaseOrder {
  const db = getDb()
  const po = db.prepare("SELECT status FROM purchase_orders WHERE id = ?").get(id) as { status: string } | undefined
  if (!po) throw new Error('Purchase order not found.')
  if (po.status !== 'draft') throw new Error('Only draft purchase orders can be approved.')
  const apply = db.transaction((): void => {
    db.prepare(
      "UPDATE purchase_orders SET status = 'approved', approved_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?"
    ).run(id)
    logAudit({ action: 'po.approved', entity: 'purchase_order', entityId: id })
  })
  apply()
  return getPurchaseOrder(id)
}

export function cancelPurchaseOrder(id: number): PurchaseOrder {
  const db = getDb()
  const po = db.prepare("SELECT status FROM purchase_orders WHERE id = ?").get(id) as { status: string } | undefined
  if (!po) throw new Error('Purchase order not found.')
  if (po.status === 'received' || po.status === 'partially_received')
    throw new Error('Orders with receipts cannot be cancelled.')
  const apply = db.transaction((): void => {
    db.prepare("UPDATE purchase_orders SET status = 'cancelled' WHERE id = ?").run(id)
    logAudit({ action: 'po.cancelled', entity: 'purchase_order', entityId: id })
  })
  apply()
  return getPurchaseOrder(id)
}

// ── Goods receipts / purchase invoices (PUR-02, PUR-03) ─────────────────────

export function receiveGoods(input: GoodsReceiptInput): GoodsReceipt {
  const db = getDb()
  if (!input.supplierInvoiceNo?.trim()) throw new Error('Supplier invoice number is required.')
  if (!input.lines?.length) throw new Error('Add at least one line to the receipt.')
  const apply = db.transaction((): number => {
    // PUR-03: prevent duplicate supplier invoices
    const dup = db
      .prepare('SELECT id FROM goods_receipts WHERE supplier_id = ? AND supplier_invoice_no = ?')
      .get(input.supplierId, input.supplierInvoiceNo.trim()) as { id: number } | undefined
    if (dup) throw new Error('This supplier invoice number has already been received.')

    let grnNo = nextNo('grn', 'GRN')
    const info = db
      .prepare(
        `INSERT INTO goods_receipts (grn_no, po_id, supplier_id, supplier_invoice_no, invoice_date, due_date,
           delivery_charges, subtotal, total, payment_status, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'unpaid', ?)`
      )
      .run(
        grnNo,
        input.poId ?? null,
        input.supplierId,
        input.supplierInvoiceNo.trim(),
        input.invoiceDate || null,
        input.dueDate || null,
        round2(input.deliveryCharges || 0),
        0,
        0,
        input.notes?.trim() || null
      ) as { lastInsertRowid: number | bigint }
    const grnId = Number(info.lastInsertRowid)

    let subtotal = 0
    for (const l of input.lines) {
      if (!Number.isFinite(l.qty) || l.qty <= 0) throw new Error('Received quantity must be greater than zero.')
      if (!Number.isFinite(l.unitCost) || l.unitCost < 0) throw new Error('Unit cost cannot be negative.')
      subtotal += round2(l.qty * l.unitCost)
      db.prepare(
        'INSERT INTO goods_receipt_lines (grn_id, product_id, qty, unit_cost, batch_code, expiry_date) VALUES (?, ?, ?, ?, ?, ?)'
      ).run(grnId, l.productId, round2(l.qty), round2(l.unitCost), l.batchCode?.trim() || null, l.expiryDate || null)
      // Stock posts here, inside the same transaction (PUR-02)
      recordMovement({
        productId: l.productId,
        movementType: 'purchase_receipt',
        quantity: round2(l.qty),
        unitCost: round2(l.unitCost),
        batchCode: l.batchCode?.trim() || null,
        expiryDate: l.expiryDate || null,
        reason: `GRN ${grnNo}`,
        referenceType: 'grn',
        referenceId: grnNo
      })
    }
    subtotal = round2(subtotal)
    const total = round2(subtotal + round2(input.deliveryCharges || 0))
    db.prepare('UPDATE goods_receipts SET subtotal = ?, total = ? WHERE id = ?').run(subtotal, total, grnId)

    // Link to PO and update receiving status
    if (input.poId) {
      const poLines = db
        .prepare('SELECT id, product_id, qty, received_qty FROM purchase_order_lines WHERE po_id = ?')
        .all(input.poId) as { id: number; product_id: number; qty: number; received_qty: number }[]
      for (const l of input.lines) {
        const match = poLines.find((p) => p.product_id === l.productId)
        if (match) {
          db.prepare('UPDATE purchase_order_lines SET received_qty = ? WHERE id = ?').run(
            round2(match.received_qty + l.qty),
            match.id
          )
        }
      }
      const rows = db
        .prepare('SELECT qty, received_qty FROM purchase_order_lines WHERE po_id = ?')
        .all(input.poId) as { qty: number; received_qty: number }[]
      const fully = rows.length > 0 && rows.every((r) => r.received_qty + 1e-9 >= r.qty)
      db.prepare('UPDATE purchase_orders SET status = ? WHERE id = ?').run(
        fully ? 'received' : 'partially_received',
        input.poId
      )
    }

    // Journal: inventory up (at cost), transport charge expensed, AP up (total)
    const journal: { account: string; debit?: number; credit?: number }[] = [
      { account: ACC.INVENTORY, debit: subtotal }
    ]
    if (round2(input.deliveryCharges || 0) > 0) {
      journal.push({ account: ACC.TRANSPORT, debit: round2(input.deliveryCharges) })
    }
    journal.push({ account: ACC.AP, credit: total })
    postJournal(journal, `GRN ${grnNo} — supplier invoice ${input.supplierInvoiceNo.trim()}`, 'grn', grnId)

    logAudit({
      action: 'grn.posted',
      entity: 'goods_receipt',
      entityId: grnId,
      newValue: { grnNo, supplierInvoice: input.supplierInvoiceNo, total, lines: input.lines.length }
    })
    return grnId
  })
  return getGoodsReceipt(apply())
}

export function getGoodsReceipt(id: number): GoodsReceipt {
  const db = getDb()
  const r = db
    .prepare(
      `SELECT gr.*, su.name AS supplier_name, po.po_no
       FROM goods_receipts gr
       JOIN suppliers su ON su.id = gr.supplier_id
       LEFT JOIN purchase_orders po ON po.id = gr.po_id
       WHERE gr.id = ?`
    )
    .get(id) as
    | Record<string, unknown>
    | undefined
  if (!r) throw new Error('Goods receipt not found.')
  const lines = (
    db
      .prepare(
        `SELECT gl.id, gl.product_id, p.sku, p.name, gl.qty, gl.unit_cost, gl.batch_code, gl.expiry_date
         FROM goods_receipt_lines gl JOIN products p ON p.id = gl.product_id
         WHERE gl.grn_id = ? ORDER BY gl.id`
      )
      .all(id) as { id: number; product_id: number; sku: string; name: string; qty: number; unit_cost: number; batch_code: string | null; expiry_date: string | null }[]
  ).map((l) => ({
    id: l.id,
    productId: l.product_id,
    sku: l.sku,
    name: l.name,
    qty: round2(l.qty),
    unitCost: round2(l.unit_cost),
    batchCode: l.batch_code,
    expiryDate: l.expiry_date
  }))
  const total = round2((r.total as number) ?? 0)
  const paidAmount = round2((r.paid_amount as number) ?? 0)
  return {
    id: r.id as number,
    grnNo: r.grn_no as string,
    poId: (r.po_id as number | null) ?? null,
    poNo: (r.po_no as string | null) ?? null,
    supplierId: r.supplier_id as number,
    supplierName: r.supplier_name as string,
    supplierInvoiceNo: r.supplier_invoice_no as string,
    invoiceDate: (r.invoice_date as string | null) ?? null,
    dueDate: (r.due_date as string | null) ?? null,
    deliveryCharges: round2((r.delivery_charges as number) ?? 0),
    subtotal: round2((r.subtotal as number) ?? 0),
    total,
    paidAmount,
    outstanding: round2(total - paidAmount),
    paymentStatus: r.payment_status as string,
    notes: (r.notes as string | null) ?? null,
    createdAt: r.created_at as string,
    lines
  }
}

export function listGoodsReceipts(filter: { supplierId?: number; unpaidOnly?: boolean; q?: string } = {}): GoodsReceipt[] {
  const db = getDb()
  const where: string[] = []
  const params: unknown[] = []
  if (filter.supplierId) {
    where.push('gr.supplier_id = ?')
    params.push(filter.supplierId)
  }
  if (filter.unpaidOnly) {
    where.push("gr.payment_status != 'paid'")
  }
  if (filter.q) {
    where.push('(gr.grn_no LIKE ? OR gr.supplier_invoice_no LIKE ? OR su.name LIKE ?)')
    params.push(`%${filter.q}%`, `%${filter.q}%`, `%${filter.q}%`)
  }
  const ids = db
    .prepare(
      `SELECT gr.id FROM goods_receipts gr JOIN suppliers su ON su.id = gr.supplier_id
       ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY gr.id DESC LIMIT 200`
    )
    .all(...params) as { id: number }[]
  return ids.map((r2) => getGoodsReceipt(r2.id))
}

/** Partial supplier payment against a GRN (or on account when grnId is null). */
export function paySupplier(input: SupplierPaymentInput): number {
  const db = getDb()
  if (!Number.isFinite(input.amount) || input.amount <= 0) throw new Error('Payment amount must be greater than zero.')
  const apply = db.transaction((): number => {
    const supplier = db.prepare('SELECT name FROM suppliers WHERE id = ?').get(input.supplierId) as
      | { name: string }
      | undefined
    if (!supplier) throw new Error('Supplier not found.')
    let grn: { grn_no: string; total: number; paid_amount: number } | null = null
    if (input.grnId) {
      const grnRow = db
        .prepare('SELECT grn_no, total, paid_amount FROM goods_receipts WHERE id = ? AND supplier_id = ?')
        .get(input.grnId, input.supplierId) as { grn_no: string; total: number; paid_amount: number } | undefined
      if (!grnRow) throw new Error('Goods receipt not found for this supplier.')
      grn = grnRow
      const newPaid = round2(grn.paid_amount + input.amount)
      if (newPaid > round2(grn.total) + 1e-9) {
        throw new Error(
          `Payment exceeds outstanding on ${grn.grn_no}: outstanding PKR ${round2(grn.total - grn.paid_amount).toFixed(2)}.`
        )
      }
    }
    const info = db
      .prepare(
        'INSERT INTO supplier_payments (supplier_id, grn_id, amount, method, reference, note) VALUES (?, ?, ?, ?, ?, ?)'
      )
      .run(input.supplierId, input.grnId ?? null, round2(input.amount), input.method, input.reference?.trim() || null, input.note?.trim() || null) as {
      lastInsertRowid: number | bigint
    }
    const paymentId = Number(info.lastInsertRowid)
    if (grn) {
      const newPaid = round2(grn.paid_amount + input.amount)
      db.prepare('UPDATE goods_receipts SET paid_amount = ?, payment_status = ? WHERE id = ?').run(
        newPaid,
        newPaid >= round2(grn.total) - 1e-9 ? 'paid' : 'partial',
        input.grnId
      )
    }
    postJournal(
      [
        { account: ACC.AP, debit: round2(input.amount) },
        { account: moneyAccount(input.method), credit: round2(input.amount) }
      ],
      `Payment to ${supplier.name}${grn ? ` — ${grn.grn_no}` : ' (on account)'}`,
      'supplier_payment',
      paymentId
    )
    if (input.method === 'cash') {
      recordCashMovement('supplier_payment', round2(-input.amount), grn?.grn_no ?? null, `Paid ${supplier.name}`)
    }
    logAudit({
      action: 'supplier.payment',
      entity: 'supplier_payment',
      entityId: paymentId,
      newValue: { supplier: supplier.name, amount: round2(input.amount), method: input.method, grn: grn?.grn_no }
    })
    return paymentId
  })
  return apply()
}

/** PUR-04 — return goods to supplier: stock out + AP/cash settlement. */
export function createPurchaseReturn(input: PurchaseReturnInput): PurchaseReturn {
  const db = getDb()
  if (!input.lines?.length) throw new Error('Add at least one line to the return.')
  if (!input.reason?.trim()) throw new Error('Return reason is required.')
  if (input.settlement === 'refund' && !input.method) throw new Error('Refund method is required.')
  const apply = db.transaction((): number => {
    const supplier = db.prepare('SELECT name FROM suppliers WHERE id = ?').get(input.supplierId) as
      | { name: string }
      | undefined
    if (!supplier) throw new Error('Supplier not found.')
    const prNo = nextNo('pr', 'PR')
    let total = 0
    for (const l of input.lines) {
      if (!Number.isFinite(l.qty) || l.qty <= 0) throw new Error('Return quantity must be greater than zero.')
      total += round2(l.qty * l.unitCost)
    }
    total = round2(total)
    const info = db
      .prepare(
        `INSERT INTO purchase_returns (pr_no, supplier_id, grn_id, settlement, method, reason, total)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(prNo, input.supplierId, input.grnId ?? null, input.settlement, input.settlement === 'refund' ? input.method : null, input.reason.trim(), total) as {
      lastInsertRowid: number | bigint
    }
    const returnId = Number(info.lastInsertRowid)
    for (const l of input.lines) {
      db.prepare(
        'INSERT INTO purchase_return_lines (return_id, product_id, qty, unit_cost, batch_code) VALUES (?, ?, ?, ?, ?)'
      ).run(returnId, l.productId, round2(l.qty), round2(l.unitCost), l.batchCode?.trim() || null)
      recordMovement({
        productId: l.productId,
        movementType: 'supplier_return',
        quantity: round2(-l.qty),
        unitCost: round2(l.unitCost),
        batchCode: l.batchCode?.trim() || null,
        reason: `PR ${prNo} — ${input.reason.trim()}`,
        referenceType: 'purchase_return',
        referenceId: prNo
      })
    }
    if (input.settlement === 'credit') {
      postJournal(
        [
          { account: ACC.AP, debit: total },
          { account: ACC.INVENTORY, credit: total }
        ],
        `Purchase return ${prNo} — ${supplier.name} (supplier credit)`,
        'purchase_return',
        returnId
      )
    } else {
      postJournal(
        [
          { account: moneyAccount(input.method!), debit: total },
          { account: ACC.INVENTORY, credit: total }
        ],
        `Purchase return ${prNo} — ${supplier.name} (cash refund)`,
        'purchase_return',
        returnId
      )
      if (input.method === 'cash') {
        recordCashMovement('cash_in', round2(total), prNo, `Supplier refund ${prNo}`)
      }
    }
    logAudit({
      action: 'purchase_return.created',
      entity: 'purchase_return',
      entityId: returnId,
      newValue: { prNo, supplier: supplier.name, total, settlement: input.settlement, reason: input.reason }
    })
    return returnId
  })
  return getPurchaseReturn(apply())
}

export function getPurchaseReturn(id: number): PurchaseReturn {
  const db = getDb()
  const r = db
    .prepare(
      `SELECT pr.*, su.name AS supplier_name FROM purchase_returns pr
       JOIN suppliers su ON su.id = pr.supplier_id WHERE pr.id = ?`
    )
    .get(id) as
    | Record<string, unknown>
    | undefined
  if (!r) throw new Error('Purchase return not found.')
  const lines = (
    db
      .prepare(
        `SELECT prl.product_id, p.sku, p.name, prl.qty, prl.unit_cost, prl.batch_code
         FROM purchase_return_lines prl JOIN products p ON p.id = prl.product_id
         WHERE prl.return_id = ? ORDER BY prl.id`
      )
      .all(id) as { product_id: number; sku: string; name: string; qty: number; unit_cost: number; batch_code: string | null }[]
  ).map((l) => ({
    productId: l.product_id,
    sku: l.sku,
    name: l.name,
    qty: round2(l.qty),
    unitCost: round2(l.unit_cost),
    batchCode: l.batch_code
  }))
  return {
    id: r.id as number,
    prNo: r.pr_no as string,
    supplierId: r.supplier_id as number,
    supplierName: r.supplier_name as string,
    grnId: (r.grn_id as number | null) ?? null,
    settlement: r.settlement as string,
    method: (r.method as string | null) ?? null,
    reason: r.reason as string,
    total: round2((r.total as number) ?? 0),
    createdAt: r.created_at as string,
    lines
  }
}

export function listPurchaseReturns(filter: { supplierId?: number } = {}): PurchaseReturn[] {
  const db = getDb()
  const ids = (
    db
      .prepare(
        `SELECT pr.id FROM purchase_returns pr ${filter.supplierId ? 'WHERE pr.supplier_id = ?' : ''}
         ORDER BY pr.id DESC LIMIT 200`
      )
      .all(...(filter.supplierId ? [filter.supplierId] : [])) as { id: number }[]
  )
  return ids.map((r) => getPurchaseReturn(r.id))
}

// ── Supplier ledger, ageing & statement (PRD §4.2) ───────────────────────────

export function getSupplierLedger(supplierId: number): SupplierLedger {
  const db = getDb()
  const supplier = listSuppliersFull().find((s) => s.id === supplierId)
  if (!supplier) throw new Error('Supplier not found.')
  const lines: SupplierLedgerLine[] = []
  if (round2(supplier.openingPayable) !== 0) {
    lines.push({
      date: '',
      kind: 'opening',
      reference: 'OPENING',
      detail: 'Opening payable',
      debit: 0,
      credit: round2(supplier.openingPayable),
      balance: round2(supplier.openingPayable),
      dueDate: null,
      grnId: null
    })
  }
  const grns = db
    .prepare('SELECT id, grn_no, supplier_invoice_no, created_at, invoice_date, due_date, total, paid_amount FROM goods_receipts WHERE supplier_id = ? ORDER BY id')
    .all(supplierId) as {
    id: number
    grn_no: string
    supplier_invoice_no: string
    created_at: string
    invoice_date: string | null
    due_date: string | null
    total: number
    paid_amount: number
  }[]
  for (const g of grns) {
    lines.push({
      date: g.invoice_date || g.created_at,
      kind: 'invoice',
      reference: `${g.grn_no} / ${g.supplier_invoice_no}`,
      detail: 'Goods receipt (purchase invoice)',
      debit: 0,
      credit: round2(g.total),
      balance: 0,
      dueDate: g.due_date,
      grnId: g.id
    })
  }
  const payments = db
    .prepare(
      `SELECT sp.paid_at, sp.amount, sp.method, sp.grn_id, gr.grn_no
       FROM supplier_payments sp LEFT JOIN goods_receipts gr ON gr.id = sp.grn_id
       WHERE sp.supplier_id = ? ORDER BY sp.id`
    )
    .all(supplierId) as { paid_at: string; amount: number; method: string; grn_id: number | null; grn_no: string | null }[]
  for (const p of payments) {
    lines.push({
      date: p.paid_at,
      kind: 'payment',
      reference: p.grn_no ?? 'ON A/C',
      detail: `Payment (${p.method})`,
      debit: round2(p.amount),
      credit: 0,
      balance: 0,
      dueDate: null,
      grnId: p.grn_id
    })
  }
  const returns = db
    .prepare("SELECT created_at, pr_no, total, settlement FROM purchase_returns WHERE supplier_id = ? AND settlement = 'credit' ORDER BY id")
    .all(supplierId) as { created_at: string; pr_no: string; total: number; settlement: string }[]
  for (const r of returns) {
    lines.push({
      date: r.created_at,
      kind: 'return',
      reference: r.pr_no,
      detail: 'Purchase return (supplier credit)',
      debit: round2(r.total),
      credit: 0,
      balance: 0,
      dueDate: null,
      grnId: null
    })
  }
  lines.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
  let running = 0
  for (const l of lines) {
    running = round2(running - l.debit + l.credit)
    l.balance = running
  }
  // Ageing over open invoices by due date; on-account payments AND supplier
  // credits (credit-settlement purchase returns) are allocated FIFO against
  // the oldest open invoices so the ageing reconciles with the ledger balance.
  const today = new Date().toISOString().slice(0, 10)
  const buckets = { current: 0, d1to30: 0, d31to60: 0, over60: 0 }
  // Opening payable carries no due date → bucketed as current
  if (round2(supplier.openingPayable) > 0) buckets.current += round2(supplier.openingPayable)
  let onAccount = round2(
    payments.filter((p) => !p.grn_id).reduce((s, p) => s + p.amount, 0)
  )
  let credits = round2(returns.reduce((s, r) => s + r.total, 0))
  for (const g of grns) {
    let open = round2(
      g.total -
        round2(
          payments.filter((p) => p.grn_id === g.id).reduce((s, p) => s + p.amount, 0)
        )
    )
    if (onAccount > 0) {
      const applied = round2(Math.min(open, onAccount))
      open = round2(open - applied)
      onAccount = round2(onAccount - applied)
    }
    if (credits > 0) {
      const applied = round2(Math.min(open, credits))
      open = round2(open - applied)
      credits = round2(credits - applied)
    }
    if (open <= 1e-9) continue
    if (!g.due_date) {
      buckets.current += open
    } else {
      const daysOver = Math.floor((Date.parse(today) - Date.parse(g.due_date)) / 86_400_000)
      if (daysOver <= 0) buckets.current += open
      else if (daysOver <= 30) buckets.d1to30 += open
      else if (daysOver <= 60) buckets.d31to60 += open
      else buckets.over60 += open
    }
  }
  return {
    supplier,
    openingPayable: round2(supplier.openingPayable),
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

export function payablesAgeing(): { name: string; current: number; d1to30: number; d31to60: number; over60: number; total: number }[] {
  return listSuppliersFull()
    .filter((s) => Math.abs(s.payableBalance) > 1e-9)
    .map((s) => {
      const ledger = getSupplierLedger(s.id)
      const [cur, d30, d60, over] = ledger.ageing.map((b) => b.amount)
      return {
        name: s.name,
        current: round2(cur),
        d1to30: round2(d30),
        d31to60: round2(d60),
        over60: round2(over),
        total: round2(cur + d30 + d60 + over)
      }
    })
}

export function supplierStatement(supplierId: number): string {
  const ledger = getSupplierLedger(supplierId)
  const s = ledger.supplier
  const rows = ledger.lines
    .map(
      (l) =>
        `${(l.date || '').slice(0, 10).padEnd(12)}${l.reference.slice(0, 24).padEnd(26)}${l.detail.slice(0, 30).padEnd(32)}${l.debit.toFixed(2).padStart(12)}${l.credit.toFixed(2).padStart(12)}${l.balance.toFixed(2).padStart(14)}`
    )
    .join('\n')
  return [
    'SALEEM SUPER STORE — SUPPLIER STATEMENT',
    `Supplier: ${s.name}   Phone: ${s.phone ?? '—'}   Terms: ${s.paymentTerms ?? '—'}`,
    ''.padEnd(110, '─'),
    `Date         Reference                  Detail                              Debit        Credit        Balance`,
    rows || '(no activity)',
    ''.padEnd(110, '─'),
    `OUTSTANDING PAYABLE: PKR ${ledger.closingBalance.toFixed(2)}`,
    ...ledger.ageing.filter((b) => b.amount > 0).map((b) => `  ${b.bucket}: PKR ${b.amount.toFixed(2)}`)
  ].join('\n')
}
