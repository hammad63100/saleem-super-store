// ─── Products: master data, barcodes, packs, import/export (PRD INV-01..04) ─
import { getDb, round2 } from '../db/connection'
import { recordMovement, getAvailable } from './inventory'
import { logAudit } from './audit'
import type { Product, ProductInput, ImportPreview, ImportResult, ImportIssue, Category, TaxCategory, SupplierLite } from '../../shared/types'

const BASE_UNITS = ['pcs', 'kg', 'g', 'L', 'mL', 'pack', 'dozen']

export function getBaseUnits(): string[] {
  return BASE_UNITS
}

function productQuery(where: string, params: unknown[], tail = 'ORDER BY p.name', tailParams: unknown[] = []): Product[] {
  const db = getDb()
  const rows = db
    .prepare(
      `SELECT p.*, c.name AS category_name, s.name AS supplier_name, t.name AS tax_category_name, t.rate_percent AS tax_rate,
        COALESCE((SELECT SUM(quantity) FROM inventory_movements m WHERE m.product_id = p.id AND m.bucket='available'), 0) AS stock_on_hand
       FROM products p
       LEFT JOIN categories c ON c.id = p.category_id
       LEFT JOIN suppliers s ON s.id = p.supplier_id
       LEFT JOIN tax_categories t ON t.id = p.tax_category_id
       ${where}
       ${tail}`
    )
    .all(...params, ...tailParams) as Record<string, unknown>[]
  return rows.map(attachBarcodes)
}

interface ProductRow {
  id: number
  sku: string
  name: string
  category_id: number | null
  category_name: string | null
  brand: string | null
  supplier_id: number | null
  supplier_name: string | null
  base_unit: string
  avg_cost: number
  retail_price: number
  tax_category_id: number | null
  tax_category_name: string | null
  tax_rate: number | null
  reorder_level: number
  location: string | null
  track_batches: number
  expiry_warning_days: number
  is_active: number
  archived_at: string | null
  stock_on_hand: number
}

function attachBarcodes(row: Record<string, unknown>): Product {
  const db = getDb()
  const r = row as unknown as ProductRow
  const codes = db.prepare('SELECT barcode FROM barcodes WHERE product_id = ? ORDER BY kind, barcode').all(r.id) as {
    barcode: string
  }[]
  const packs = db
    .prepare('SELECT id, product_id, unit_name, base_per_unit, price FROM product_units WHERE product_id = ? ORDER BY unit_name')
    .all(r.id) as unknown as Product['packs']
  return {
    id: r.id,
    sku: r.sku,
    name: r.name,
    categoryId: r.category_id,
    categoryName: r.category_name,
    brand: r.brand,
    supplierId: r.supplier_id,
    supplierName: r.supplier_name,
    baseUnit: r.base_unit,
    avgCost: round2(Number(r.avg_cost)),
    retailPrice: Number(r.retail_price),
    taxCategoryId: r.tax_category_id,
    taxCategoryName: r.tax_category_name,
    taxRate: Number(r.tax_rate ?? 0),
    reorderLevel: Number(r.reorder_level),
    location: r.location,
    trackBatches: r.track_batches,
    expiryWarningDays: r.expiry_warning_days,
    isActive: r.is_active,
    stockOnHand: round2(Number(r.stock_on_hand)),
    barcode: codes.length ? codes[0].barcode : null,
    barcodes: codes.map((c) => c.barcode),
    packs
  }
}

export interface ProductFilter {
  q?: string
  categoryId?: number | null
  activeOnly?: boolean
  includeArchived?: boolean
}

export function listProducts(filter: ProductFilter = {}): Product[] {
  const where: string[] = []
  const params: unknown[] = []
  if (filter.activeOnly) {
    where.push('p.is_active = 1 AND p.archived_at IS NULL')
  } else if (!filter.includeArchived) {
    where.push('p.archived_at IS NULL')
  }
  if (filter.q) {
    where.push('(p.name LIKE ? OR p.sku LIKE ? OR p.brand LIKE ? OR EXISTS (SELECT 1 FROM barcodes b WHERE b.product_id = p.id AND b.barcode LIKE ?))')
    const like = `%${filter.q}%`
    params.push(like, like, like, like)
  }
  if (filter.categoryId) {
    where.push('(p.category_id = ? OR p.category_id IN (SELECT id FROM categories WHERE parent_id = ?))')
    params.push(filter.categoryId, filter.categoryId)
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : ''
  return productQuery(whereSql, params)
}

export function getProduct(id: number): Product {
  const rows = productQuery('WHERE p.id = ?', [id])
  if (!rows.length) throw new Error('Product not found.')
  return rows[0]
}

export function getProductByBarcode(code: string): Product | null {
  const db = getDb()
  const row = db
    .prepare(
      `SELECT p.id FROM barcodes b JOIN products p ON p.id = b.product_id
       WHERE b.barcode = ? AND p.archived_at IS NULL`
    )
    .get(code.trim()) as { id: number } | undefined
  if (!row) return null
  return getProduct(row.id)
}

export function searchProducts(q: string, limit = 20): Product[] {
  const like = `%${q}%`
  return productQuery(
    `WHERE p.is_active = 1 AND p.archived_at IS NULL AND
       (p.name LIKE ? OR p.sku LIKE ? OR p.brand LIKE ?
        OR EXISTS (SELECT 1 FROM barcodes b WHERE b.product_id = p.id AND b.barcode LIKE ?)
        OR EXISTS (SELECT 1 FROM categories c WHERE c.id = p.category_id AND c.name LIKE ?))`,
    [like, like, like, like, like],
    'ORDER BY (p.name LIKE ?) DESC, p.name LIMIT ?',
    [`${q}%`, limit]
  )
}

/** EAN-13-style internal barcode: '20' + zero-padded product id + check digit. */
export function internalBarcodeFor(productId: number): string {
  const body = '20' + String(productId).padStart(10, '0') // 12 digits
  let sum = 0
  for (let i = 0; i < 12; i++) sum += Number(body[i]) * (i % 2 === 0 ? 1 : 3)
  const check = (10 - (sum % 10)) % 10
  return body + String(check) // 13 digits total
}

export function saveProduct(input: ProductInput): Product {
  const db = getDb()
  if (!input.name?.trim()) throw new Error('Product name is required.')
  if (!input.sku?.trim()) throw new Error('SKU is required.')
  if (input.retailPrice < 0) throw new Error('Retail price cannot be negative.')
  if (input.barcodes.some((b) => !b.trim())) throw new Error('Barcodes cannot be empty strings.')

  const apply = db.transaction(() => {
    const reorderLevel = input.reorderLevel ?? 0
    const expiryWarningDays = input.expiryWarningDays ?? 30
    const dupSku = db
      .prepare('SELECT id FROM products WHERE sku = ? AND id IS NOT ?')
      .get(input.sku.trim(), input.id ?? -1) as { id: number } | undefined
    if (dupSku) throw new Error(`SKU "${input.sku}" is already used by another product.`)
    for (const code of input.barcodes) {
      const dupBc = db
        .prepare('SELECT product_id FROM barcodes WHERE barcode = ?')
        .get(code.trim()) as { product_id: number } | undefined
      if (dupBc && dupBc.product_id !== (input.id ?? -1)) {
        throw new Error(`Barcode "${code}" is already mapped to another product.`)
      }
    }

    if (input.id) {
      // ── Update (INV-03: preserve price history via audit trail) ──
      const old = getProduct(input.id)
      db.prepare(
        `UPDATE products SET sku = ?, name = ?, category_id = ?, brand = ?, supplier_id = ?, base_unit = ?,
           retail_price = ?, tax_category_id = ?, reorder_level = ?, location = ?, track_batches = ?,
           expiry_warning_days = ?, is_active = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
         WHERE id = ?`
      ).run(
        input.sku.trim(),
        input.name.trim(),
        input.categoryId,
        input.brand || null,
        input.supplierId,
        input.baseUnit,
        input.retailPrice,
        input.taxCategoryId,
        reorderLevel,
        input.location || null,
        input.trackBatches ? 1 : 0,
        expiryWarningDays,
        input.isActive ? 1 : 0,
        input.id
      )
      db.prepare('DELETE FROM barcodes WHERE product_id = ?').run(input.id)
      for (const code of input.barcodes) {
        db.prepare('INSERT INTO barcodes (product_id, barcode, kind) VALUES (?, ?, ?)').run(
          input.id,
          code.trim(),
          'external'
        )
      }
      if (!input.barcodes.length) {
        db.prepare('INSERT INTO barcodes (product_id, barcode, kind) VALUES (?, ?, ?)').run(
          input.id,
          internalBarcodeFor(input.id),
          'internal'
        )
      }
      db.prepare('DELETE FROM product_units WHERE product_id = ?').run(input.id)
      for (const pack of input.packs) {
        if (!pack.unitName.trim()) continue
        db.prepare('INSERT INTO product_units (product_id, unit_name, base_per_unit, price) VALUES (?, ?, ?, ?)').run(
          input.id,
          pack.unitName.trim(),
          pack.basePerUnit,
          pack.price ?? null
        )
      }
      logAudit({
        action: 'product.updated',
        entity: 'product',
        entityId: input.id,
        oldValue: { sku: old.sku, name: old.name, retailPrice: old.retailPrice },
        newValue: { sku: input.sku, name: input.name, retailPrice: input.retailPrice }
      })
      return getProduct(input.id)
    }

    // ── Create (opening stock posts an 'opening' movement) ──
    const info = db
      .prepare(
        `INSERT INTO products (sku, name, category_id, brand, supplier_id, base_unit, retail_price,
           tax_category_id, reorder_level, location, track_batches, expiry_warning_days, is_active)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
      )
      .run(
        input.sku.trim(),
        input.name.trim(),
        input.categoryId,
        input.brand || null,
        input.supplierId,
        input.baseUnit,
        input.retailPrice,
        input.taxCategoryId,
        reorderLevel,
        input.location || null,
        input.trackBatches ? 1 : 0,
        expiryWarningDays
      )
    const id = Number(info.lastInsertRowid)
    if (input.barcodes.length) {
      for (const code of input.barcodes) {
        db.prepare('INSERT INTO barcodes (product_id, barcode, kind) VALUES (?, ?, ?)').run(id, code.trim(), 'external')
      }
    } else {
      db.prepare('INSERT INTO barcodes (product_id, barcode, kind) VALUES (?, ?, ?)').run(
        id,
        internalBarcodeFor(id),
        'internal'
      )
    }
    for (const pack of input.packs) {
      if (!pack.unitName.trim()) continue
      db.prepare('INSERT INTO product_units (product_id, unit_name, base_per_unit, price) VALUES (?, ?, ?, ?)').run(
        id,
        pack.unitName.trim(),
        pack.basePerUnit,
        pack.price ?? null
      )
    }
    if (input.openingStock > 0) {
      if (input.trackBatches && !input.openingBatchCode?.trim()) {
        throw new Error('Batch code is required for opening stock of batch-tracked products.')
      }
      recordMovement({
        productId: id,
        movementType: 'opening',
        quantity: input.openingStock,
        unitCost: input.openingCost > 0 ? input.openingCost : null,
        batchCode: input.openingBatchCode?.trim() || null,
        expiryDate: input.openingExpiryDate || null,
        reason: 'Opening stock',
        referenceType: 'product_setup'
      })
    }
    logAudit({
      action: 'product.created',
      entity: 'product',
      entityId: id,
      newValue: { sku: input.sku, name: input.name, retailPrice: input.retailPrice, openingStock: input.openingStock }
    })
    return getProduct(id)
  })

  const product = apply() as Product
  if (!product) throw new Error('Failed to save product.')
  return product
}

/** Archive instead of delete when history exists (PRD INV-04). */
export function archiveProduct(id: number): void {
  const db = getDb()
  const hasHistory = db.prepare('SELECT 1 FROM inventory_movements WHERE product_id = ? LIMIT 1').get(id)
  if (hasHistory) {
    db.prepare(
      "UPDATE products SET is_active = 0, archived_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?"
    ).run(id)
    logAudit({ action: 'product.archived', entity: 'product', entityId: id })
  } else {
    db.prepare('DELETE FROM products WHERE id = ?').run(id)
    logAudit({ action: 'product.deleted', entity: 'product', entityId: id, reason: 'No history — hard delete.' })
  }
}

export function restoreProduct(id: number): void {
  getDb().prepare("UPDATE products SET is_active = 1, archived_at = NULL WHERE id = ?").run(id)
  logAudit({ action: 'product.restored', entity: 'product', entityId: id })
}

// ─── Reference data (categories, suppliers, tax categories) ─────────────────

export function listCategories(): Category[] {
  const rows = getDb().prepare('SELECT id, name, parent_id FROM categories ORDER BY name').all() as {
    id: number
    name: string
    parent_id: number | null
  }[]
  return rows.map((r) => ({ id: r.id, name: r.name, parentId: r.parent_id }))
}

export function saveCategory(name: string, parentId: number | null): Category[] {
  if (!name.trim()) throw new Error('Category name is required.')
  getDb().prepare('INSERT INTO categories (name, parent_id) VALUES (?, ?)').run(name.trim(), parentId)
  logAudit({ action: 'category.created', entity: 'category', newValue: { name: name.trim() } })
  return listCategories()
}

export function deleteCategory(id: number): void {
  const db = getDb()
  const inUse = db.prepare('SELECT 1 FROM products WHERE category_id = ? LIMIT 1').get(id)
  if (inUse) throw new Error('Category is in use by products and cannot be deleted.')
  const childUse = db.prepare('SELECT 1 FROM categories WHERE parent_id = ? LIMIT 1').get(id)
  if (childUse) throw new Error('Category has subcategories and cannot be deleted.')
  db.prepare('DELETE FROM categories WHERE id = ?').run(id)
  logAudit({ action: 'category.deleted', entity: 'category', entityId: id })
}

export function listSuppliers(): SupplierLite[] {
  return getDb()
    .prepare('SELECT id, name, phone FROM suppliers WHERE is_active = 1 ORDER BY name')
    .all() as unknown as SupplierLite[]
}

export function saveSupplier(s: {
  name: string
  contactPerson?: string | null
  phone?: string | null
  address?: string | null
  notes?: string | null
}): void {
  if (!s.name.trim()) throw new Error('Supplier name is required.')
  getDb()
    .prepare(
      'INSERT INTO suppliers (name, contact_person, phone, address, notes) VALUES (?, ?, ?, ?, ?)'
    )
    .run(s.name.trim(), s.contactPerson || null, s.phone || null, s.address || null, s.notes || null)
  logAudit({ action: 'supplier.created', entity: 'supplier', newValue: { name: s.name } })
}

export function listTaxCategories(): TaxCategory[] {
  return getDb()
    .prepare('SELECT id, name, rate_percent, is_default FROM tax_categories ORDER BY rate_percent, name')
    .all() as unknown as TaxCategory[]
}

export function saveTaxCategory(id: number | null, name: string, ratePercent: number, isDefault: boolean): TaxCategory[] {
  if (!name.trim()) throw new Error('Tax category name is required.')
  if (ratePercent < 0 || ratePercent > 100) throw new Error('Tax rate must be between 0 and 100.')
  const db = getDb()
  const apply = db.transaction(() => {
    if (isDefault) db.prepare('UPDATE tax_categories SET is_default = 0').run()
    if (id) {
      db.prepare('UPDATE tax_categories SET name = ?, rate_percent = ?, is_default = ? WHERE id = ?').run(
        name.trim(),
        ratePercent,
        isDefault ? 1 : 0,
        id
      )
    } else {
      db.prepare('INSERT INTO tax_categories (name, rate_percent, is_default) VALUES (?, ?, ?)').run(
        name.trim(),
        ratePercent,
        isDefault ? 1 : 0
      )
    }
  })
  apply()
  logAudit({ action: 'tax_category.saved', entity: 'tax_category', entityId: id ?? undefined, newValue: { name, ratePercent } })
  return listTaxCategories()
}

// ─── CSV import / export (PRD INV-04) ────────────────────────────────────────
// Expected headers: sku,name,category,brand,supplier,base_unit,retail_price,
//                   purchase_cost,tax_category,reorder_level,opening_stock,
//                   barcode,barcode2,batch_code,expiry_date

export function parseCsv(text: string): { headers: string[]; rows: string[][] } {
  const lines = text.replace(/\r\n/g, '\n').split('\n').filter((l) => l.trim().length > 0)
  if (!lines.length) return { headers: [], rows: [] }
  const parseLine = (line: string): string[] => {
    const out: string[] = []
    let cur = ''
    let inQuotes = false
    for (let i = 0; i < line.length; i++) {
      const ch = line[i]
      if (inQuotes) {
        if (ch === '"') {
          if (line[i + 1] === '"') {
            cur += '"'
            i++
          } else inQuotes = false
        } else cur += ch
      } else if (ch === '"') inQuotes = true
      else if (ch === ',') {
        out.push(cur.trim())
        cur = ''
      } else cur += ch
    }
    out.push(cur.trim())
    return out
  }
  const headers = parseLine(lines[0]).map((h) => h.toLowerCase().replace(/\s+/g, '_'))
  const rows = lines.slice(1).map(parseLine)
  return { headers, rows }
}

const REQUIRED_HEADERS = ['sku', 'name', 'retail_price']

export function previewImport(text: string): ImportPreview {
  const { headers, rows } = parseCsv(text)
  const issues: ImportIssue[] = []
  for (const h of REQUIRED_HEADERS) {
    if (!headers.includes(h)) issues.push({ row: 0, message: `Missing required column "${h}".` })
  }
  if (issues.length) return { headers, rows: [], issues, validCount: 0 }
  const seenSku = new Set<string>()
  rows.forEach((row, idx) => {
    const rowNum = idx + 2 // +1 header, +1 one-based
    const get = (h: string): string => {
      const i = headers.indexOf(h)
      return i >= 0 && i < row.length ? row[i] : ''
    }
    const sku = get('sku')
    const name = get('name')
    const price = Number(get('retail_price'))
    if (!sku) issues.push({ row: rowNum, message: 'Missing SKU.' })
    else if (seenSku.has(sku.toLowerCase())) issues.push({ row: rowNum, message: `Duplicate SKU "${sku}" in file.` })
    else seenSku.add(sku.toLowerCase())
    if (!name) issues.push({ row: rowNum, message: 'Missing product name.' })
    if (!Number.isFinite(price) || price < 0) issues.push({ row: rowNum, message: `Invalid retail price "${get('retail_price')}".` })
    const opening = get('opening_stock')
    if (opening && (!Number.isFinite(Number(opening)) || Number(opening) < 0)) {
      issues.push({ row: rowNum, message: `Invalid opening stock "${opening}".` })
    }
    const expiry = get('expiry_date')
    if (expiry && !/^\d{4}-\d{2}-\d{2}$/.test(expiry)) {
      issues.push({ row: rowNum, message: `Invalid expiry date "${expiry}" — use YYYY-MM-DD.` })
    }
  })
  const validCount = rows.length - new Set(issues.filter((i) => i.row > 0).map((i) => i.row)).size
  return { headers, rows, issues, validCount }
}

export function applyImport(text: string): ImportResult {
  const preview = previewImport(text)
  if (preview.issues.filter((i) => i.row === 0).length) {
    throw new Error(preview.issues[0].message)
  }
  const blocking = new Set(preview.issues.filter((i) => i.row > 0).map((i) => i.row))
  const db = getDb()
  const created: number[] = []
  const issues: ImportIssue[] = [...preview.issues]
  const get = (row: string[], h: string): string => {
    const i = preview.headers.indexOf(h)
    return i >= 0 && i < row.length ? row[i] : ''
  }
  const apply = db.transaction(() => {
    // Pre-create categories / suppliers / tax categories mentioned in the file
    const ensureCategory = (name: string): number | null => {
      if (!name) return null
      const found = db.prepare('SELECT id FROM categories WHERE name = ?').get(name) as { id: number } | undefined
      if (found) return found.id
      const info = db.prepare('INSERT INTO categories (name) VALUES (?)').run(name)
      return Number(info.lastInsertRowid)
    }
    const ensureSupplier = (name: string): number | null => {
      if (!name) return null
      const found = db.prepare('SELECT id FROM suppliers WHERE name = ?').get(name) as { id: number } | undefined
      if (found) return found.id
      const info = db.prepare('INSERT INTO suppliers (name) VALUES (?)').run(name)
      return Number(info.lastInsertRowid)
    }
    const ensureTax = (name: string): number | null => {
      if (!name) return null
      const found = db.prepare('SELECT id FROM tax_categories WHERE name = ?').get(name) as { id: number } | undefined
      if (found) return found.id
      const info = db.prepare('INSERT INTO tax_categories (name, rate_percent) VALUES (?, 0)').run(name)
      return Number(info.lastInsertRowid)
    }
    const defaultTax = db.prepare('SELECT id FROM tax_categories WHERE is_default = 1').get() as { id: number } | undefined

    preview.rows.forEach((row, idx) => {
      const rowNum = idx + 2
      if (blocking.has(rowNum)) return
      try {
        const sku = get(row, 'sku')
        const existing = db.prepare('SELECT id FROM products WHERE sku = ?').get(sku) as { id: number } | undefined
        if (existing) {
          issues.push({ row: rowNum, message: `SKU "${sku}" already exists — skipped.` })
          return
        }
        const input: ProductInput = {
          sku,
          name: get(row, 'name'),
          categoryId: ensureCategory(get(row, 'category')),
          brand: get(row, 'brand') || null,
          supplierId: ensureSupplier(get(row, 'supplier')),
          baseUnit: get(row, 'base_unit') || 'pcs',
          retailPrice: Number(get(row, 'retail_price')),
          taxCategoryId: ensureTax(get(row, 'tax_category')) ?? defaultTax?.id ?? null,
          reorderLevel: Number(get(row, 'reorder_level') || 0),
          location: get(row, 'location') || null,
          trackBatches: /^(1|true|yes|y)$/i.test(get(row, 'track_batches')),
          expiryWarningDays: Number(get(row, 'expiry_warning_days') || 30),
          isActive: true,
          openingStock: Number(get(row, 'opening_stock') || 0),
          openingCost: Number(get(row, 'purchase_cost') || 0),
          openingBatchCode: get(row, 'batch_code') || null,
          openingExpiryDate: get(row, 'expiry_date') || null,
          barcodes: [get(row, 'barcode'), get(row, 'barcode2'), get(row, 'barcode3')].filter(Boolean),
          packs: []
        }
        const product = saveProduct(input)
        created.push(product.id)
      } catch (err) {
        issues.push({ row: rowNum, message: err instanceof Error ? err.message : String(err) })
      }
    })
  })
  apply()
  logAudit({ action: 'products.imported', entity: 'product', newValue: { created: created.length } })
  return { created: created.length, skipped: preview.rows.length - created.length, issues }
}

export function exportProductsCsv(): string {
  const products = listProducts({ includeArchived: true })
  const header = 'sku,name,category,brand,supplier,base_unit,avg_cost,retail_price,stock_on_hand,reorder_level,tax_category,barcodes'
  const lines = products.map((p) =>
    [
      p.sku,
      `"${p.name.replace(/"/g, '""')}"`,
      p.categoryName ?? '',
      p.brand ?? '',
      p.supplierName ?? '',
      p.baseUnit,
      p.avgCost.toFixed(2),
      p.retailPrice.toFixed(2),
      p.stockOnHand,
      p.reorderLevel,
      p.taxCategoryName ?? '',
      `"${p.barcodes.join(' | ')}"`
    ].join(',')
  )
  return [header, ...lines].join('\n')
}

export function getProductStock(productId: number): number {
  return getAvailable(productId)
}
