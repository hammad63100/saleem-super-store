// ─── Products: catalogue, barcodes, packs, import/export (PRD INV-01..04) ────
import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { api } from '../lib/api'
import { fmtMoney, fmtQty } from '../lib/format'
import { Modal, Confirm, toast, Chip } from '../components/ui'
import LabelModal from '../components/LabelModal'
import type { Category, Product, ProductInput, SupplierLite, TaxCategory, ImportPreview, StoreSettings } from '../lib/types'

const EMPTY_FORM: ProductInput = {
  sku: '',
  name: '',
  categoryId: null,
  brand: '',
  supplierId: null,
  baseUnit: 'pcs',
  retailPrice: 0,
  taxCategoryId: null,
  reorderLevel: 0,
  location: '',
  trackBatches: false,
  expiryWarningDays: 30,
  isActive: true,
  openingStock: 0,
  openingCost: 0,
  openingBatchCode: '',
  openingExpiryDate: '',
  barcodes: [''],
  packs: []
}

export default function Products(props: { onChanged: () => void }): React.ReactElement {
  const [products, setProducts] = useState<Product[]>([])
  const [q, setQ] = useState('')
  const [cats, setCats] = useState<Category[]>([])
  const [sups, setSups] = useState<SupplierLite[]>([])
  const [taxes, setTaxes] = useState<TaxCategory[]>([])
  const [editForm, setEditForm] = useState<ProductInput | null>(null)
  const [editingProduct, setEditingProduct] = useState<Product | null>(null)
  const [confirmArchive, setConfirmArchive] = useState<Product | null>(null)
  const [importText, setImportText] = useState('')
  const [importOpen, setImportOpen] = useState(false)
  const [labelFor, setLabelFor] = useState<Product | null>(null)
  const [storeSettings, setStoreSettings] = useState<StoreSettings | null>(null)
  const [importPreview, setImportPreview] = useState<ImportPreview | null>(null)
  const [showArchived, setShowArchived] = useState(false)

  const refresh = useCallback((): void => {
    api
      .listProducts(q, false)
      .then((list) => setProducts(showArchived ? list : list.filter((p) => p.isActive)))
      .catch((err: Error) => toast(err.message, 'err'))
    api.categories().then(setCats).catch(() => undefined)
    api.suppliers().then(setSups).catch(() => undefined)
    api.taxCategories().then(setTaxes).catch(() => undefined)
  }, [q, showArchived])

  useEffect(refresh, [refresh])

  // Store name + currency for the label modal
  useEffect(() => {
    api.getSettings().then(setStoreSettings).catch(() => undefined)
  }, [])

  const openNew = (): void => {
    setEditingProduct(null)
    setEditForm({ ...EMPTY_FORM, taxCategoryId: taxes.find((t) => t.isDefault)?.id ?? taxes[0]?.id ?? null })
  }

  const openEdit = (p: Product): void => {
    setEditingProduct(p)
    setEditForm({
      id: p.id,
      sku: p.sku,
      name: p.name,
      categoryId: p.categoryId,
      brand: p.brand ?? '',
      supplierId: p.supplierId,
      baseUnit: p.baseUnit,
      retailPrice: p.retailPrice,
      taxCategoryId: p.taxCategoryId,
      reorderLevel: p.reorderLevel,
      location: p.location ?? '',
      trackBatches: Boolean(p.trackBatches),
      expiryWarningDays: p.expiryWarningDays,
      isActive: Boolean(p.isActive),
      openingStock: 0,
      openingCost: 0,
      openingBatchCode: '',
      openingExpiryDate: '',
      barcodes: p.barcodes.length ? p.barcodes : [''],
      packs: p.packs.map((pk) => ({ unitName: pk.unitName, basePerUnit: pk.basePerUnit, price: pk.price }))
    })
  }

  const save = (): void => {
    if (!editForm) return
    const form = {
      ...editForm,
      barcodes: editForm.barcodes.map((b) => b.trim()).filter(Boolean),
      packs: editForm.packs.filter((pk) => pk.unitName.trim())
    }
    api
      .saveProduct(form)
      .then(() => {
        toast(editingProduct ? 'Product updated.' : 'Product created.', 'ok')
        setEditForm(null)
        setEditingProduct(null)
        refresh()
        props.onChanged()
      })
      .catch((err: Error) => toast(err.message, 'err'))
  }

  const doImport = (): void => {
    api
      .importApply(importText)
      .then((r) => {
        toast(`Imported ${r.created} products (${r.skipped} skipped).`, 'ok')
        setImportOpen(false)
        setImportText('')
        setImportPreview(null)
        refresh()
        props.onChanged()
      })
      .catch((err: Error) => toast(err.message, 'err'))
  }

  const exportCsv = (): void => {
    api
      .exportCsv()
      .then((csv) => {
        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
        const a = document.createElement('a')
        a.href = URL.createObjectURL(blob)
        a.download = `products-export-${new Date().toISOString().slice(0, 10)}.csv`
        a.click()
        URL.revokeObjectURL(a.href)
      })
      .catch((err: Error) => toast(err.message, 'err'))
  }

  const totals = useMemo(
    () => ({
      count: products.length,
      stockValue: products.reduce((s, p) => s + p.stockOnHand * p.avgCost, 0)
    }),
    [products]
  )

  return (
    <div>
      <div className="card">
        <div className="card-title">
          Product catalogue
          <span className="spacer" />
          <span style={{ fontSize: 12, color: 'var(--ink-soft)', fontWeight: 400 }}>
            {totals.count} products · stock value PKR {fmtMoney(totals.stockValue)}
          </span>
          <button className="btn small" onClick={() => setShowArchived(!showArchived)}>
            {showArchived ? 'Hide archived' : 'Show archived'}
          </button>
          <button className="btn small" onClick={exportCsv}>
            Export CSV
          </button>
          <button className="btn small" onClick={() => setImportOpen(true)}>
            Import CSV
          </button>
          <button className="btn small primary" onClick={openNew}>
            + New product
          </button>
        </div>
        <div style={{ display: 'flex', gap: 10, marginBottom: 12 }}>
          <input
            className="input"
            style={{ flex: 1 }}
            placeholder="Search by name, SKU, barcode or brand…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
        <div style={{ overflow: 'auto' }}>
          <table className="grid">
            <thead>
              <tr>
                <th>Product</th>
                <th>Category</th>
                <th>Barcode</th>
                <th className="num">Cost</th>
                <th className="num">Price</th>
                <th className="num">Stock</th>
                <th className="num">Reorder</th>
                <th>Status</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {products.length === 0 ? (
                <tr>
                  <td colSpan={9}>
                    <div className="empty">No products found.</div>
                  </td>
                </tr>
              ) : (
                products.map((p) => (
                  <tr key={p.id} className="row-click" onClick={() => openEdit(p)}>
                    <td>
                      <b>{p.name}</b>
                      <div style={{ fontSize: 11, color: 'var(--ink-faint)' }}>
                        {p.sku} · {p.baseUnit}
                        {p.trackBatches ? ' · batch-tracked' : ''}
                      </div>
                    </td>
                    <td>{p.categoryName ?? '—'}</td>
                    <td className="mono" style={{ fontSize: 11 }}>
                      {p.barcodes[0] ?? '—'}
                      {p.barcodes.length > 1 ? ` +${p.barcodes.length - 1}` : ''}
                    </td>
                    <td className="num">{fmtMoney(p.avgCost)}</td>
                    <td className="num">
                      <b>{fmtMoney(p.retailPrice)}</b>
                    </td>
                    <td className="num">{fmtQty(p.stockOnHand)}</td>
                    <td className="num">{fmtQty(p.reorderLevel)}</td>
                    <td>
                      {!p.isActive ? (
                        <Chip kind="neutral">archived</Chip>
                      ) : p.stockOnHand <= 0 ? (
                        <Chip kind="danger">out of stock</Chip>
                      ) : p.reorderLevel > 0 && p.stockOnHand <= p.reorderLevel ? (
                        <Chip kind="warn">low</Chip>
                      ) : (
                        <Chip kind="ok">active</Chip>
                      )}
                    </td>
                    <td style={{ textAlign: 'right' }}>
                      <button
                        className="btn small ghost"
                        title="Print barcode labels for this product"
                        onClick={(e) => {
                          e.stopPropagation()
                          setLabelFor(p)
                        }}
                      >
                        🏷 Labels
                      </button>{' '}
                      <button
                        className="btn small ghost"
                        onClick={(e) => {
                          e.stopPropagation()
                          if (!p.isActive) {
                            api
                              .restoreProduct(p.id)
                              .then(() => {
                                toast('Product restored.', 'ok')
                                refresh()
                              })
                              .catch((err: Error) => toast(err.message, 'err'))
                          } else {
                            setConfirmArchive(p)
                          }
                        }}
                      >
                        {p.isActive ? 'Archive' : 'Restore'}
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {editForm ? (
        <ProductForm
          form={editForm}
          setForm={setEditForm}
          cats={cats}
          sups={sups}
          taxes={taxes}
          isNew={!editingProduct}
          onSave={save}
          onCancel={() => {
            setEditForm(null)
            setEditingProduct(null)
          }}
        />
      ) : null}

      {labelFor && storeSettings ? (
        <LabelModal
          product={labelFor}
          currency={storeSettings.currency}
          storeName={storeSettings.storeName}
          onClose={() => setLabelFor(null)}
        />
      ) : null}

      {confirmArchive ? (
        <Confirm
          open
          title="Archive product"
          message={`Archive "${confirmArchive.name}"?`}
          detail="Products with history are archived (never deleted) so past invoices stay intact."
          confirmLabel="Archive"
          onCancel={() => setConfirmArchive(null)}
          onConfirm={() => {
            api
              .archiveProduct(confirmArchive.id)
              .then(() => {
                toast('Product archived.', 'ok')
                setConfirmArchive(null)
                refresh()
                props.onChanged()
              })
              .catch((err: Error) => toast(err.message, 'err'))
          }}
        />
      ) : null}

      {importOpen ? (
        <Modal
          title="Import products from CSV"
          wide
          onClose={() => {
            setImportOpen(false)
            setImportPreview(null)
          }}
          footer={
            <>
              <button
                className="btn"
                onClick={() => {
                  if (!importText.trim()) {
                    toast('Paste CSV text or choose a file first.', 'err')
                    return
                  }
                  api
                    .importPreview(importText)
                    .then((p) => {
                      setImportPreview(p)
                      if (p.issues.length === 0) toast(`All ${p.validCount} rows look valid.`, 'ok')
                      else toast(`${p.issues.length} issue(s) found — they will be skipped.`, 'info')
                    })
                    .catch((err: Error) => toast(err.message, 'err'))
                }}
              >
                Validate
              </button>
              <button className="btn primary" onClick={doImport} disabled={!importPreview}>
                Import valid rows
              </button>
            </>
          }
        >
          <p style={{ marginTop: 0, fontSize: 13 }}>
            Required columns: <span className="mono">sku, name, retail_price</span>. Optional:
            category, brand, supplier, base_unit, purchase_cost, tax_category, reorder_level,
            opening_stock, barcode, barcode2, batch_code, expiry_date (YYYY-MM-DD). Rows with errors
            are skipped after validation.
          </p>
          <input
            type="file"
            accept=".csv,text/csv"
            onChange={(e) => {
              const file = e.target.files?.[0]
              if (!file) return
              file
                .text()
                .then((t) => setImportText(t))
                .catch((err: Error) => toast(err.message, 'err'))
            }}
          />
          <textarea
            className="input"
            style={{ marginTop: 10, minHeight: 130, fontFamily: 'var(--mono)', fontSize: 12 }}
            placeholder="…or paste CSV here"
            value={importText}
            onChange={(e) => {
              setImportText(e.target.value)
              setImportPreview(null)
            }}
          />
          {importPreview ? (
            <div style={{ marginTop: 10 }}>
              <div style={{ marginBottom: 6, fontSize: 12.5 }}>
                <b>{importPreview.validCount}</b> valid rows
                {importPreview.issues.length ? `, ${importPreview.issues.length} issue(s):` : ' — no issues.'}
              </div>
              {importPreview.issues.slice(0, 12).map((i, n) => (
                <div key={n} style={{ fontSize: 12, color: 'var(--danger)' }}>
                  Row {i.row}: {i.message}
                </div>
              ))}
            </div>
          ) : null}
        </Modal>
      ) : null}
    </div>
  )
}

function ProductForm(props: {
  form: ProductInput
  setForm: (f: ProductInput) => void
  cats: Category[]
  sups: SupplierLite[]
  taxes: TaxCategory[]
  isNew: boolean
  onSave: () => void
  onCancel: () => void
}): React.ReactElement {
  const { form, setForm } = props
  const set = <K extends keyof ProductInput>(k: K, v: ProductInput[K]): void => setForm({ ...form, [k]: v })
  const units = ['pcs', 'kg', 'g', 'L', 'mL', 'pack', 'dozen']

  return (
    <Modal
      title={props.isNew ? 'New product' : `Edit — ${form.name}`}
      onClose={props.onCancel}
      wide
      footer={
        <>
          <button className="btn" onClick={props.onCancel}>
            Cancel
          </button>
          <button className="btn primary" onClick={props.onSave}>
            {props.isNew ? 'Create product' : 'Save changes'}
          </button>
        </>
      }
    >
      <div className="row">
        <div>
          <div className="field">
            <label>SKU *</label>
            <input className="input mono" value={form.sku} onChange={(e) => set('sku', e.target.value)} />
          </div>
          <div className="field">
            <label>Product name *</label>
            <input className="input" value={form.name} onChange={(e) => set('name', e.target.value)} />
          </div>
          <div className="row">
            <div className="field">
              <label>Category</label>
              <select className="select" value={form.categoryId ?? ''} onChange={(e) => set('categoryId', e.target.value ? Number(e.target.value) : null)}>
                <option value="">—</option>
                {props.cats.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label>Brand</label>
              <input className="input" value={form.brand ?? ''} onChange={(e) => set('brand', e.target.value)} />
            </div>
          </div>
          <div className="row">
            <div className="field">
              <label>Supplier</label>
              <select className="select" value={form.supplierId ?? ''} onChange={(e) => set('supplierId', e.target.value ? Number(e.target.value) : null)}>
                <option value="">—</option>
                {props.sups.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label>Base unit</label>
              <select className="select" value={form.baseUnit} onChange={(e) => set('baseUnit', e.target.value)}>
                {units.map((u) => (
                  <option key={u} value={u}>
                    {u}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>
        <div>
          <div className="row">
            <div className="field">
              <label>Retail price (PKR) *</label>
              <input
                className="input"
                type="number"
                step="0.01"
                min="0"
                value={form.retailPrice}
                onChange={(e) => set('retailPrice', Number(e.target.value))}
              />
            </div>
            <div className="field">
              <label>Tax category</label>
              <select
                className="select"
                value={form.taxCategoryId ?? ''}
                onChange={(e) => set('taxCategoryId', e.target.value ? Number(e.target.value) : null)}
              >
                <option value="">—</option>
                {props.taxes.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name} ({t.ratePercent}%)
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="row">
            <div className="field">
              <label>Reorder level</label>
              <input
                className="input"
                type="number"
                step="0.01"
                min="0"
                value={form.reorderLevel}
                onChange={(e) => set('reorderLevel', Number(e.target.value))}
              />
            </div>
            <div className="field">
              <label>Shelf location</label>
              <input className="input" value={form.location ?? ''} onChange={(e) => set('location', e.target.value)} placeholder="e.g. Aisle 2, rack B" />
            </div>
          </div>
          <div className="field">
            <label>Barcodes (multiple per product allowed)</label>
            {form.barcodes.map((b, i) => (
              <div key={i} style={{ display: 'flex', gap: 8, marginBottom: 6 }}>
                <input
                  className="input mono"
                  value={b}
                  placeholder="Scan or type barcode — leave all empty to auto-generate an internal code"
                  onChange={(e) => {
                    const next = [...form.barcodes]
                    next[i] = e.target.value
                    set('barcodes', next)
                  }}
                />
                {form.barcodes.length > 1 ? (
                  <button
                    className="btn small ghost"
                    onClick={() => set('barcodes', form.barcodes.filter((_, j) => j !== i))}
                  >
                    ✕
                  </button>
                ) : null}
              </div>
            ))}
            <button className="btn small" onClick={() => set('barcodes', [...form.barcodes, ''])}>
              + Add barcode
            </button>
          </div>
          <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13 }}>
            <input
              type="checkbox"
              checked={form.trackBatches}
              onChange={(e) => set('trackBatches', e.target.checked)}
            />
            Track batches &amp; expiry (FEFO picking, expired stock blocked from sale)
          </label>
        </div>
      </div>

      {props.isNew ? (
        <div className="card" style={{ marginTop: 6, background: '#fbfcfe' }}>
          <div className="card-title">Opening stock</div>
          <div className="row">
            <div className="field">
              <label>Quantity</label>
              <input
                className="input"
                type="number"
                step="0.001"
                min="0"
                value={form.openingStock}
                onChange={(e) => set('openingStock', Number(e.target.value))}
              />
            </div>
            <div className="field">
              <label>Unit cost (PKR)</label>
              <input
                className="input"
                type="number"
                step="0.01"
                min="0"
                value={form.openingCost}
                onChange={(e) => set('openingCost', Number(e.target.value))}
              />
            </div>
            <div className="field">
              <label>Batch code</label>
              <input
                className="input mono"
                value={form.openingBatchCode ?? ''}
                onChange={(e) => set('openingBatchCode', e.target.value)}
                disabled={!form.trackBatches}
              />
            </div>
            <div className="field">
              <label>Expiry date</label>
              <input
                className="input"
                type="date"
                value={form.openingExpiryDate ?? ''}
                onChange={(e) => set('openingExpiryDate', e.target.value)}
                disabled={!form.trackBatches}
              />
            </div>
          </div>
          <div className="hint" style={{ fontSize: 11.5, color: 'var(--ink-faint)' }}>
            Opening stock posts an auditable “opening” movement to the stock ledger and sets the
            weighted-average cost basis.
          </div>
        </div>
      ) : (
        <div className="hint" style={{ marginTop: 10, fontSize: 11.5, color: 'var(--ink-faint)' }}>
          Stock corrections for an existing product are made on the Stock Control screen (audited
          adjustments), so prices stay honest.
        </div>
      )}
    </Modal>
  )
}
