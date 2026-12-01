// ─── Inventory: stock ledger, batches, adjustments, counts, alerts ───────────
// PRD INV-05..INV-09: every stock change is one auditable movement row.
// Stock control rule: closing = opening + receipts + resalable returns
//   - sales - supplier returns - write-offs ± adjustments  (per item, base unit)
import { getDb } from '../db/connection'
import { round2 } from '../db/connection'
import { logAudit } from './audit'
import { getSettings } from './settings'
import type { MovementType, StockMovement, StockAlert, StockCount, StockCountLine } from '../../shared/types'

export interface MovementInput {
  productId: number
  movementType: MovementType
  bucket?: 'available' | 'damaged' | 'expired'
  quantity: number // signed: positive = stock in, negative = stock out
  unitCost?: number | null
  batchCode?: string | null
  expiryDate?: string | null
  reason?: string | null
  referenceType?: string | null
  referenceId?: string | number | null
}

export function getAvailable(productId: number): number {
  const row = getDb()
    .prepare(
      `SELECT COALESCE(SUM(quantity), 0) AS s FROM inventory_movements
       WHERE product_id = ? AND bucket = 'available'`
    )
    .get(productId) as { s: number }
  return round2(row.s)
}

export function getBucketTotals(productId: number): { available: number; damaged: number; expired: number } {
  const rows = getDb()
    .prepare(
      `SELECT bucket, COALESCE(SUM(quantity), 0) AS s FROM inventory_movements
       WHERE product_id = ? GROUP BY bucket`
    )
    .all(productId) as { bucket: string; s: number }[]
  const out = { available: 0, damaged: 0, expired: 0 }
  for (const r of rows) {
    if (r.bucket === 'available') out.available = round2(r.s)
    if (r.bucket === 'damaged') out.damaged = round2(r.s)
    if (r.bucket === 'expired') out.expired = round2(r.s)
  }
  return out
}

/**
 * Insert one stock movement row. Maintains the running balance_after snapshot,
 * updates moving weighted-average cost on inbound movements with a cost, and
 * enforces the negative-stock policy for the available bucket.
 */
export function recordMovement(m: MovementInput): void {
  const db = getDb()
  const bucket = m.bucket ?? 'available'
  const product = db.prepare('SELECT id, avg_cost, track_batches FROM products WHERE id = ?').get(m.productId) as
    | { id: number; avg_cost: number; track_batches: number }
    | undefined
  if (!product) throw new Error(`Product #${m.productId} does not exist.`)
  if (!Number.isFinite(m.quantity) || m.quantity === 0) throw new Error('Movement quantity must be non-zero.')
  if (bucket === 'available') {
    const after = round2(getAvailable(m.productId) + m.quantity)
    const block = getSettings().blockNegativeStock
    if (after < -1e-9 && block) {
      throw new Error(
        `Stock cannot go negative. This change would leave ${after} units available.`
      )
    }
    // Moving weighted-average costing (PRD INV-09)
    if (m.quantity > 0 && m.unitCost !== undefined && m.unitCost !== null && m.unitCost > 0) {
      const currentQty = getAvailable(m.productId)
      const base = Math.max(currentQty, 0)
      const newQty = base + m.quantity
      const newAvg = newQty > 0 ? round2((base * product.avg_cost + m.quantity * m.unitCost) / newQty) : m.unitCost
      db.prepare('UPDATE products SET avg_cost = ?, updated_at = strftime(\'%Y-%m-%dT%H:%M:%fZ\',\'now\') WHERE id = ?').run(
        newAvg,
        m.productId
      )
    }
    db.prepare(
      `INSERT INTO inventory_movements
        (product_id, movement_type, bucket, quantity, unit_cost, balance_after,
         batch_code, expiry_date, reason, reference_type, reference_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      m.productId,
      m.movementType,
      bucket,
      m.quantity,
      m.unitCost ?? null,
      after,
      m.batchCode ?? null,
      m.expiryDate ?? null,
      m.reason ?? null,
      m.referenceType ?? null,
      m.referenceId === undefined || m.referenceId === null ? null : String(m.referenceId)
    )
  } else {
    // Damaged / expired quarantine buckets keep their own quantities; the
    // product-level available balance is unchanged by these rows.
    db.prepare(
      `INSERT INTO inventory_movements
        (product_id, movement_type, bucket, quantity, unit_cost, balance_after,
         batch_code, expiry_date, reason, reference_type, reference_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      m.productId,
      m.movementType,
      bucket,
      m.quantity,
      m.unitCost ?? null,
      getAvailable(m.productId),
      m.batchCode ?? null,
      m.expiryDate ?? null,
      m.reason ?? null,
      m.referenceType ?? null,
      m.referenceId === undefined || m.referenceId === null ? null : String(m.referenceId)
    )
  }
}

/** Manual stock correction (PRD INV-05 'adjustment') — reason is mandatory. */
export function adjustStock(productId: number, quantity: number, reason: string): void {
  if (!reason || !reason.trim()) throw new Error('A reason is required for stock adjustments.')
  const db = getDb()
  const apply = db.transaction(() => {
    recordMovement({
      productId,
      movementType: 'adjustment',
      quantity,
      reason: reason.trim(),
      referenceType: 'manual'
    })
    logAudit({
      action: 'inventory.adjustment',
      entity: 'product',
      entityId: productId,
      newValue: { quantity },
      reason: reason.trim()
    })
  })
  apply()
}

/**
 * Write-off: moves qty from the available bucket into a quarantine bucket
 * ('damaged' or 'expired') so availability drops but the loss stays visible
 * and valued until finally destroyed. (PRD INV-05, INV-06, INV-07)
 */
export function writeOff(
  productId: number,
  quantity: number,
  kind: 'damage' | 'expiry',
  reason: string,
  batchCode?: string | null
): void {
  if (!reason || !reason.trim()) throw new Error('A reason is required for write-offs.')
  if (!(quantity > 0)) throw new Error('Quantity must be greater than zero.')
  const db = getDb()
  const apply = db.transaction(() => {
    recordMovement({
      productId,
      movementType: kind,
      quantity: -quantity,
      batchCode: batchCode ?? null,
      reason: reason.trim(),
      referenceType: 'manual'
    })
    recordMovement({
      productId,
      movementType: kind,
      bucket: kind === 'damage' ? 'damaged' : 'expired',
      quantity,
      batchCode: batchCode ?? null,
      reason: reason.trim(),
      referenceType: 'manual'
    })
    logAudit({
      action: kind === 'damage' ? 'inventory.damage' : 'inventory.expiry_writeoff',
      entity: 'product',
      entityId: productId,
      newValue: { quantity, batchCode: batchCode ?? null },
      reason: reason.trim()
    })
  })
  apply()
}

/** Destroy quarantined stock for good (removes it from the damaged/expired bucket). */
export function destroyQuarantined(
  productId: number,
  quantity: number,
  bucket: 'damaged' | 'expired',
  reason: string
): void {
  if (!reason || !reason.trim()) throw new Error('A reason is required.')
  const totals = getBucketTotals(productId)
  if (quantity > totals[bucket] + 1e-9) throw new Error('Quantity exceeds the quarantined balance.')
  const db = getDb()
  const apply = db.transaction(() => {
    recordMovement({
      productId,
      movementType: bucket === 'damaged' ? 'damage' : 'expiry',
      bucket,
      quantity: -quantity,
      reason: reason.trim(),
      referenceType: 'manual'
    })
    logAudit({
      action: 'inventory.quarantine_destroyed',
      entity: 'product',
      entityId: productId,
      newValue: { quantity, bucket },
      reason: reason.trim()
    })
  })
  apply()
}

export interface MovementFilter {
  q?: string
  productId?: number
  type?: string
  bucket?: string
  from?: string
  to?: string
  limit?: number
  offset?: number
}

export interface MovementRow {
  id: number
  product_id: number
  movement_type: MovementType
  bucket: string
  quantity: number
  unit_cost: number | null
  balance_after: number
  batch_code: string | null
  expiry_date: string | null
  reason: string | null
  reference_type: string | null
  reference_id: string | null
  created_at: string
  created_by: string
  product_name: string
  sku: string
}

function mapMovement(r: MovementRow): StockMovement {
  return {
    id: r.id,
    productId: r.product_id,
    productName: r.product_name,
    sku: r.sku,
    movementType: r.movement_type,
    bucket: r.bucket,
    quantity: r.quantity,
    unitCost: r.unit_cost,
    balanceAfter: r.balance_after,
    batchCode: r.batch_code,
    expiryDate: r.expiry_date,
    reason: r.reason,
    referenceType: r.reference_type,
    referenceId: r.reference_id,
    createdAt: r.created_at,
    createdBy: r.created_by
  }
}

export function listMovements(filter: MovementFilter): { movements: StockMovement[]; total: number } {
  const limit = Math.min(filter.limit ?? 200, 1000)
  const offset = filter.offset ?? 0
  const where: string[] = []
  const params: unknown[] = []
  if (filter.productId) {
    where.push('m.product_id = ?')
    params.push(filter.productId)
  }
  if (filter.type) {
    where.push('m.movement_type = ?')
    params.push(filter.type)
  }
  if (filter.bucket) {
    where.push('m.bucket = ?')
    params.push(filter.bucket)
  }
  if (filter.from) {
    where.push('m.created_at >= ?')
    params.push(filter.from)
  }
  if (filter.to) {
    where.push('m.created_at <= ?')
    params.push(filter.to + (filter.to.length === 10 ? 'T23:59:59Z' : ''))
  }
  if (filter.q) {
    where.push('(p.name LIKE ? OR p.sku LIKE ? OR m.batch_code LIKE ? OR m.reason LIKE ? OR m.reference_id LIKE ?)')
    const like = `%${filter.q}%`
    params.push(like, like, like, like, like)
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : ''
  const total = (
    getDb()
      .prepare(
        `SELECT COUNT(*) AS c FROM inventory_movements m JOIN products p ON p.id = m.product_id ${whereSql}`
      )
      .get(...params) as { c: number }
  ).c
  const movements = (
    getDb()
      .prepare(
        `SELECT m.*, p.name AS product_name, p.sku FROM inventory_movements m
       JOIN products p ON p.id = m.product_id
       ${whereSql} ORDER BY m.id DESC LIMIT ? OFFSET ?`
      )
      .all(...params, limit, offset) as unknown as MovementRow[]
  ).map(mapMovement)
  return { movements, total }
}

export interface BatchAvailability {
  batchCode: string
  expiryDate: string | null
  qty: number
}

export function getBatchAvailability(productId: number): BatchAvailability[] {
  const rows = getDb()
    .prepare(
      `SELECT batch_code, expiry_date, COALESCE(SUM(quantity), 0) AS qty
       FROM inventory_movements
       WHERE product_id = ? AND bucket = 'available' AND batch_code IS NOT NULL
       GROUP BY batch_code, expiry_date
       ORDER BY (expiry_date IS NULL), expiry_date, MIN(id)`
    )
    .all(productId) as { batch_code: string; expiry_date: string | null; qty: number }[]
  return rows
    .filter((r) => r.qty > 1e-9)
    .map((r) => ({ batchCode: r.batch_code, expiryDate: r.expiry_date, qty: round2(r.qty) }))
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10)
}

export function getAlerts(): StockAlert[] {
  const db = getDb()
  const alerts: StockAlert[] = []
  const settings = getSettings()
  const warningDays = settings.expiryWarningDays

  const lowRows = db
    .prepare(
      `SELECT p.id, p.sku, p.name, p.reorder_level, p.base_unit,
              COALESCE((SELECT SUM(quantity) FROM inventory_movements m WHERE m.product_id = p.id AND m.bucket='available'), 0) AS stock
       FROM products p
       WHERE p.is_active = 1 AND p.archived_at IS NULL AND p.reorder_level > 0 AND
             COALESCE((SELECT SUM(quantity) FROM inventory_movements m WHERE m.product_id = p.id AND m.bucket='available'), 0) <= p.reorder_level
       ORDER BY (stock = 0) DESC, p.name`
    )
    .all() as { id: number; sku: string; name: string; reorder_level: number; base_unit: string; stock: number }[]
  for (const r of lowRows) {
    alerts.push({
      kind: r.stock <= 0 ? 'out_of_stock' : 'low_stock',
      productId: r.id,
      sku: r.sku,
      name: r.name,
      detail:
        r.stock <= 0
          ? `Out of stock (reorder level ${r.reorder_level} ${r.base_unit}).`
          : `Only ${r.stock} ${r.base_unit} left — at or below reorder level ${r.reorder_level}.`,
      severity: r.stock <= 0 ? 'danger' : 'warning'
    })
  }

  const batchRows = db
    .prepare(
      `SELECT m.product_id, p.sku, p.name, m.batch_code, m.expiry_date, m.qty
       FROM (
         SELECT product_id, batch_code, expiry_date, SUM(quantity) AS qty
         FROM inventory_movements
         WHERE bucket = 'available' AND batch_code IS NOT NULL
         GROUP BY product_id, batch_code, expiry_date
       ) m JOIN products p ON p.id = m.product_id
       WHERE m.qty > 1e-9 AND p.is_active = 1 AND p.archived_at IS NULL`
    )
    .all() as {
    product_id: number
    sku: string
    name: string
    batch_code: string
    expiry_date: string | null
    qty: number
  }[]
  const today = todayIso()
  const horizon = new Date(Date.now() + warningDays * 86_400_000).toISOString().slice(0, 10)
  for (const b of batchRows) {
    if (!b.expiry_date) continue
    if (b.expiry_date < today) {
      alerts.push({
        kind: 'expired',
        productId: b.product_id,
        sku: b.sku,
        name: b.name,
        detail: `Batch ${b.batch_code} (${b.qty} units) expired on ${b.expiry_date} — blocked from sale.`,
        severity: 'danger'
      })
    } else if (b.expiry_date <= horizon) {
      alerts.push({
        kind: 'near_expiry',
        productId: b.product_id,
        sku: b.sku,
        name: b.name,
        detail: `Batch ${b.batch_code} (${b.qty} units) expires on ${b.expiry_date}.`,
        severity: 'warning'
      })
    }
  }

  // Slow movers: active products with stock but no sale in the last 60 days
  const slow = db
    .prepare(
      `SELECT p.id, p.sku, p.name,
              COALESCE((SELECT SUM(quantity) FROM inventory_movements m WHERE m.product_id = p.id AND m.bucket='available'), 0) AS stock
       FROM products p
       WHERE p.is_active = 1 AND p.archived_at IS NULL
         AND NOT EXISTS (
           SELECT 1 FROM inventory_movements m
           WHERE m.product_id = p.id AND m.movement_type = 'sale'
             AND m.created_at >= datetime('now', '-60 days')
         )
         AND COALESCE((SELECT SUM(quantity) FROM inventory_movements m WHERE m.product_id = p.id AND m.bucket='available'), 0) > 0
       ORDER BY stock DESC LIMIT 20`
    )
    .all() as { id: number; sku: string; name: string; stock: number }[]
  for (const s of slow) {
    alerts.push({
      kind: 'slow_moving',
      productId: s.id,
      sku: s.sku,
      name: s.name,
      detail: `${s.stock} units in stock but no sale recorded in the last 60 days.`,
      severity: 'info'
    })
  }
  return alerts
}

export interface ValuationRow {
  productId: number
  sku: string
  name: string
  categoryName: string | null
  baseUnit: string
  available: number
  damaged: number
  expired: number
  avgCost: number
  stockValue: number
}

export function getValuation(): { rows: ValuationRow[]; totalValue: number } {
  const rows = getDb()
    .prepare(
      `SELECT p.id, p.sku, p.name, p.base_unit, p.avg_cost, c.name AS category_name,
        COALESCE((SELECT SUM(quantity) FROM inventory_movements m WHERE m.product_id = p.id AND m.bucket='available'), 0) AS available,
        COALESCE((SELECT SUM(quantity) FROM inventory_movements m WHERE m.product_id = p.id AND m.bucket='damaged'), 0) AS damaged,
        COALESCE((SELECT SUM(quantity) FROM inventory_movements m WHERE m.product_id = p.id AND m.bucket='expired'), 0) AS expired
       FROM products p
       LEFT JOIN categories c ON c.id = p.category_id
       WHERE p.archived_at IS NULL
       ORDER BY p.name`
    )
    .all() as {
    id: number
    sku: string
    name: string
    base_unit: string
    avg_cost: number
    category_name: string | null
    available: number
    damaged: number
    expired: number
  }[]
  const out = rows.map((r) => ({
    productId: r.id,
    sku: r.sku,
    name: r.name,
    categoryName: r.category_name,
    baseUnit: r.base_unit,
    available: round2(r.available),
    damaged: round2(r.damaged),
    expired: round2(r.expired),
    avgCost: r.avg_cost,
    stockValue: round2(r.available * r.avg_cost)
  }))
  return { rows: out, totalValue: round2(out.reduce((s, r) => s + r.stockValue, 0)) }
}

// ─── Physical stock counts (PRD INV-07) ─────────────────────────────────────

export function openStockCount(note: string | null): StockCount {
  const db = getDb()
  const info = db.prepare('INSERT INTO stock_counts (note) VALUES (?)').run(note ?? null)
  const id = Number(info.lastInsertRowid)
  return getStockCount(id)
}

export function getStockCount(id: number): StockCount {
  const head = getDb().prepare('SELECT * FROM stock_counts WHERE id = ?').get(id) as
    | { id: number; status: string; note: string | null; created_at: string; approved_at: string | null }
    | undefined
  if (!head) throw new Error('Stock count session not found.')
  const lines = getDb()
    .prepare(
      `SELECT l.product_id, p.sku, p.name, l.expected_qty, l.counted_qty
       FROM stock_count_lines l JOIN products p ON p.id = l.product_id
       WHERE l.count_id = ? ORDER BY p.name`
    )
    .all(id) as {
    product_id: number
    sku: string
    name: string
    expected_qty: number
    counted_qty: number | null
  }[]
  return {
    id: head.id,
    status: head.status,
    note: head.note,
    createdAt: head.created_at,
    approvedAt: head.approved_at,
    lines: lines.map((l) => ({
      productId: l.product_id,
      sku: l.sku,
      name: l.name,
      expectedQty: l.expected_qty,
      countedQty: l.counted_qty
    }))
  }
}

export function listStockCounts(): { id: number; status: string; createdAt: string; approvedAt: string | null; note: string | null; lineCount: number }[] {
  return getDb()
    .prepare(
      `SELECT s.*, (SELECT COUNT(*) FROM stock_count_lines l WHERE l.count_id = s.id) AS lineCount
       FROM stock_counts s ORDER BY s.id DESC LIMIT 50`
    )
    .all() as unknown as {
    id: number
    status: string
    createdAt: string
    approvedAt: string | null
    note: string | null
    lineCount: number
  }[]
}

export function setCountedQty(countId: number, productId: number, countedQty: number | null): void {
  getDb()
    .prepare('UPDATE stock_count_lines SET counted_qty = ? WHERE count_id = ? AND product_id = ?')
    .run(countedQty, countId, productId)
}

export function approveStockCount(countId: number): StockCount {
  const db = getDb()
  const head = db.prepare('SELECT * FROM stock_counts WHERE id = ?').get(countId) as
    | { id: number; status: string }
    | undefined
  if (!head) throw new Error('Stock count session not found.')
  if (head.status !== 'open') throw new Error('Only an open stock count can be approved.')
  const apply = db.transaction(() => {
    const lines = getStockCount(countId).lines
    let adjustments = 0
    for (const line of lines) {
      if (line.countedQty === null) continue
      const variance = round2(line.countedQty - line.expectedQty)
      if (Math.abs(variance) < 1e-9) continue
      recordMovement({
        productId: line.productId,
        movementType: 'count_adjustment',
        quantity: variance,
        reason: `Stock count #${countId} variance`,
        referenceType: 'stock_count',
        referenceId: countId
      })
      adjustments++
    }
    db.prepare(
      "UPDATE stock_counts SET status = 'approved', approved_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?"
    ).run(countId)
    logAudit({
      action: 'inventory.count_approved',
      entity: 'stock_count',
      entityId: countId,
      newValue: { adjustments }
    })
  })
  apply()
  return getStockCount(countId)
}

export function cancelStockCount(countId: number): void {
  const db = getDb()
  db.prepare("UPDATE stock_counts SET status = 'cancelled' WHERE id = ? AND status = 'open'").run(countId)
  logAudit({ action: 'inventory.count_cancelled', entity: 'stock_count', entityId: countId })
}
