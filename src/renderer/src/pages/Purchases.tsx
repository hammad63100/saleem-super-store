// ─── Purchases: orders, goods receipts/invoices & returns (PRD PUR-01..05) ──
import React, { useCallback, useEffect, useState } from 'react'
import { api } from '../lib/api'
import { fmtMoney, fmtDate } from '../lib/format'
import { Modal, toast, EmptyState } from '../components/ui'
import type {
  PurchaseOrder, GoodsReceipt, PurchaseReturn, SupplierFull, Product
} from '../lib/types'

interface PoLineDraft { productId: number; name: string; sku: string; qty: number; unitCost: number; receivedQty: number }
interface GrnLineDraft { productId: number; name: string; qty: number; unitCost: number; batchCode: string; expiryDate: string }
interface RetLineDraft { productId: number; name: string; qty: number; unitCost: number; batchCode: string }

export default function Purchases(): React.ReactElement {
  const [tab, setTab] = useState<'orders' | 'receipts' | 'returns'>('orders')
  const [orders, setOrders] = useState<PurchaseOrder[]>([])
  const [receipts, setReceipts] = useState<GoodsReceipt[]>([])
  const [returns, setReturns] = useState<PurchaseReturn[]>([])
  const [suppliers, setSuppliers] = useState<SupplierFull[]>([])
  const [poForm, setPoForm] = useState<{ supplierId: number; expectedDate: string; notes: string; lines: PoLineDraft[] } | null>(null)
  const [grnForm, setGrnForm] = useState<{
    poId: number | null
    supplierId: number
    supplierInvoiceNo: string
    invoiceDate: string
    dueDate: string
    deliveryCharges: number
    notes: string
    lines: GrnLineDraft[]
  } | null>(null)
  const [retForm, setRetForm] = useState<{
    supplierId: number
    grnId: number | null
    settlement: 'credit' | 'refund'
    method: 'cash' | 'card' | 'bank' | 'wallet'
    reason: string
    lines: RetLineDraft[]
  } | null>(null)
  const [productPicker, setProductPicker] = useState<'po' | 'grn' | 'ret' | null>(null)
  const [pickQuery, setPickQuery] = useState('')
  const [pickResults, setPickResults] = useState<Product[]>([])
  const [payGrn, setPayGrn] = useState<GoodsReceipt | null>(null)
  const [payAmount, setPayAmount] = useState('')
  const [payMethod, setPayMethod] = useState('cash')

  const refresh = useCallback((): void => {
    api.poList().then(setOrders).catch(() => undefined)
    api.grnList().then(setReceipts).catch(() => undefined)
    api.purchaseReturnList().then(setReturns).catch(() => undefined)
    api.suppliersFull().then((s) => setSuppliers(s.filter((x) => x.isActive === 1))).catch(() => undefined)
  }, [])
  useEffect(refresh, [refresh])

  useEffect(() => {
    if (!productPicker || pickQuery.trim().length < 2) {
      setPickResults([])
      return
    }
    api.searchProducts(pickQuery, 10).then(setPickResults).catch(() => setPickResults([]))
  }, [productPicker, pickQuery])

  const statusChip = (status: string): React.ReactElement => {
    const kind = status === 'draft' ? 'neutral' : status === 'cancelled' ? 'danger' : status === 'approved' ? 'info' : 'ok'
    return <span className={`chip ${kind}`}>{status.replace('_', ' ')}</span>
  }

  const addPickedProduct = (p: Product): void => {
    if (!poForm && !grnForm && !retForm) return
    if (poForm) {
      if (poForm.lines.some((l) => l.productId === p.id)) return
      setPoForm({ ...poForm, lines: [...poForm.lines, { productId: p.id, name: p.name, sku: p.sku, qty: 1, unitCost: p.avgCost, receivedQty: 0 }] })
    } else if (grnForm) {
      if (grnForm.lines.some((l) => l.productId === p.id)) return
      setGrnForm({ ...grnForm, lines: [...grnForm.lines, { productId: p.id, name: p.name, qty: 1, unitCost: p.avgCost, batchCode: '', expiryDate: '' }] })
    } else if (retForm) {
      if (retForm.lines.some((l) => l.productId === p.id)) return
      setRetForm({ ...retForm, lines: [...retForm.lines, { productId: p.id, name: p.name, qty: 1, unitCost: p.avgCost, batchCode: '' }] })
    }
    setProductPicker(null)
    setPickQuery('')
  }

  const savePo = (): void => {
    if (!poForm) return
    api
      .poSave({
        supplierId: poForm.supplierId,
        expectedDate: poForm.expectedDate || null,
        notes: poForm.notes.trim() || null,
        lines: poForm.lines.map((l) => ({ productId: l.productId, qty: l.qty, unitCost: l.unitCost }))
      })
      .then(() => {
        toast('Purchase order saved as draft.', 'ok')
        setPoForm(null)
        refresh()
      })
      .catch((err: Error) => toast(err.message, 'err'))
  }

  const receive = (): void => {
    if (!grnForm) return
    api
      .receiveGoods({
        poId: grnForm.poId,
        supplierId: grnForm.supplierId,
        supplierInvoiceNo: grnForm.supplierInvoiceNo.trim(),
        invoiceDate: grnForm.invoiceDate || null,
        dueDate: grnForm.dueDate || null,
        deliveryCharges: Number(grnForm.deliveryCharges) || 0,
        notes: grnForm.notes.trim() || null,
        lines: grnForm.lines.map((l) => ({
          productId: l.productId,
          qty: l.qty,
          unitCost: l.unitCost,
          batchCode: l.batchCode.trim() || null,
          expiryDate: l.expiryDate || null
        }))
      })
      .then((grn) => {
        toast(`Goods receipt ${grn.grnNo} posted — stock updated, payable ${fmtMoney(grn.total)}.`, 'ok')
        setGrnForm(null)
        refresh()
      })
      .catch((err: Error) => toast(err.message, 'err'))
  }

  const saveReturn = (): void => {
    if (!retForm) return
    api
      .purchaseReturn({
        supplierId: retForm.supplierId,
        grnId: retForm.grnId,
        settlement: retForm.settlement,
        method: retForm.settlement === 'refund' ? retForm.method : null,
        reason: retForm.reason.trim(),
        lines: retForm.lines.map((l) => ({ productId: l.productId, qty: l.qty, unitCost: l.unitCost, batchCode: l.batchCode.trim() || null }))
      })
      .then(() => {
        toast('Purchase return posted.', 'ok')
        setRetForm(null)
        refresh()
      })
      .catch((err: Error) => toast(err.message, 'err'))
  }

  const doPayGrn = (): void => {
    if (!payGrn) return
    api
      .paySupplier({ supplierId: payGrn.supplierId, grnId: payGrn.id, amount: Number(payAmount) || 0, method: payMethod as 'cash' | 'card' | 'bank' | 'wallet', reference: null, note: null })
      .then(() => {
        toast('Supplier payment recorded.', 'ok')
        setPayGrn(null)
        setPayAmount('')
        refresh()
      })
      .catch((err: Error) => toast(err.message, 'err'))
  }

  const startReceiveFromPo = (po: PurchaseOrder): void => {
    setGrnForm({
      poId: po.id,
      supplierId: po.supplierId,
      supplierInvoiceNo: '',
      invoiceDate: new Date().toISOString().slice(0, 10),
      dueDate: '',
      deliveryCharges: 0,
      notes: po.poNo,
      lines: po.lines.map((l) => ({ productId: l.productId, name: l.name, qty: Math.max(l.qty - l.receivedQty, 0), unitCost: l.unitCost, batchCode: '', expiryDate: '' }))
    })
  }

  return (
    <div>
      <div className="page-toolbar">
        <div className="tabs" style={{ marginBottom: 0 }}>
          <button className={tab === 'orders' ? 'tab active' : 'tab'} onClick={() => setTab('orders')}>Orders ({orders.length})</button>
          <button className={tab === 'receipts' ? 'tab active' : 'tab'} onClick={() => setTab('receipts')}>Goods receipts ({receipts.length})</button>
          <button className={tab === 'returns' ? 'tab active' : 'tab'} onClick={() => setTab('returns')}>Returns ({returns.length})</button>
        </div>
        <span className="spacer" />
        {tab === 'orders' ? (
          <button className="btn primary" onClick={() => setPoForm({ supplierId: suppliers[0]?.id ?? 0, expectedDate: '', notes: '', lines: [] })}>
            + New purchase order
          </button>
        ) : null}
        {tab === 'receipts' ? (
          <button
            className="btn primary"
            onClick={() =>
              setGrnForm({
                poId: null,
                supplierId: suppliers[0]?.id ?? 0,
                supplierInvoiceNo: '',
                invoiceDate: new Date().toISOString().slice(0, 10),
                dueDate: '',
                deliveryCharges: 0,
                notes: '',
                lines: []
              })
            }
          >
            + Receive goods
          </button>
        ) : null}
        {tab === 'returns' ? (
          <button
            className="btn primary"
            onClick={() =>
              setRetForm({ supplierId: suppliers[0]?.id ?? 0, grnId: null, settlement: 'credit', method: 'cash', reason: '', lines: [] })
            }
          >
            + Return to supplier
          </button>
        ) : null}
      </div>

      {tab === 'orders' ? (
        <div className="card">
          {orders.length === 0 ? (
            <EmptyState text="No purchase orders yet. Create a draft order, approve it, then receive the goods." />
          ) : (
            <table className="grid">
              <thead>
                <tr>
                  <th>PO #</th>
                  <th>Supplier</th>
                  <th>Status</th>
                  <th>Expected</th>
                  <th className="num">Lines</th>
                  <th className="num">Value</th>
                  <th style={{ textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {orders.map((po) => (
                  <tr key={po.id}>
                    <td className="mono">{po.poNo}</td>
                    <td style={{ fontWeight: 600 }}>{po.supplierName}</td>
                    <td>{statusChip(po.status)}</td>
                    <td>{po.expectedDate ? fmtDate(po.expectedDate) : '—'}</td>
                    <td className="num">{po.lines.length}</td>
                    <td className="num">{fmtMoney(po.total)}</td>
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                      {po.status === 'draft' ? (
                        <>
                          <button className="btn small primary" onClick={() => api.poApprove(po.id).then(refresh).catch((e: Error) => toast(e.message, 'err'))}>Approve</button>{' '}
                          <button className="btn small ghost" onClick={() => api.poCancel(po.id).then(refresh).catch((e: Error) => toast(e.message, 'err'))}>Cancel</button>
                        </>
                      ) : null}
                      {po.status === 'approved' || po.status === 'partially_received' ? (
                        <button className="btn small primary" onClick={() => startReceiveFromPo(po)}>Receive…</button>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      ) : null}

      {tab === 'receipts' ? (
        <div className="card">
          {receipts.length === 0 ? (
            <EmptyState text="No goods received yet. Stock updates only when a receipt posts." />
          ) : (
            <table className="grid">
              <thead>
                <tr>
                  <th>GRN #</th>
                  <th>Supplier</th>
                  <th>Invoice #</th>
                  <th>Due</th>
                  <th className="num">Total</th>
                  <th className="num">Paid</th>
                  <th className="num">Outstanding</th>
                  <th>Status</th>
                  <th style={{ textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {receipts.map((g) => (
                  <tr key={g.id}>
                    <td className="mono">{g.grnNo}</td>
                    <td style={{ fontWeight: 600 }}>{g.supplierName}</td>
                    <td className="mono">{g.supplierInvoiceNo}</td>
                    <td>{g.dueDate ? fmtDate(g.dueDate) : '—'}</td>
                    <td className="num">{fmtMoney(g.total)}</td>
                    <td className="num">{fmtMoney(g.paidAmount)}</td>
                    <td className="num" style={{ fontWeight: 600, color: g.outstanding > 0 ? 'var(--danger)' : 'inherit' }}>{fmtMoney(g.outstanding)}</td>
                    <td>
                      <span className={`chip ${g.paymentStatus === 'paid' ? 'ok' : g.paymentStatus === 'partial' ? 'warn' : 'danger'}`}>{g.paymentStatus}</span>
                    </td>
                    <td style={{ textAlign: 'right' }}>
                      {g.outstanding > 0.01 ? (
                        <button className="btn small primary" onClick={() => { setPayGrn(g); setPayAmount(String(g.outstanding)) }}>Pay…</button>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      ) : null}

      {tab === 'returns' ? (
        <div className="card">
          {returns.length === 0 ? (
            <EmptyState text="No purchase returns yet." />
          ) : (
            <table className="grid">
              <thead>
                <tr>
                  <th>PR #</th>
                  <th>Supplier</th>
                  <th>Reason</th>
                  <th>Settlement</th>
                  <th className="num">Total (at cost)</th>
                  <th>Date</th>
                </tr>
              </thead>
              <tbody>
                {returns.map((r) => (
                  <tr key={r.id}>
                    <td className="mono">{r.prNo}</td>
                    <td style={{ fontWeight: 600 }}>{r.supplierName}</td>
                    <td>{r.reason}</td>
                    <td>{r.settlement}{r.method ? ` (${r.method})` : ''}</td>
                    <td className="num">{fmtMoney(r.total)}</td>
                    <td>{fmtDate(r.createdAt.slice(0, 10))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      ) : null}

      {/* ── PO form ── */}
      {poForm ? (
        <Modal
          title="New purchase order (draft)"
          onClose={() => setPoForm(null)}
          wide
          footer={
            <>
              <button className="btn" onClick={() => setProductPicker('po')}>+ Add product</button>
              <span className="spacer" />
              <button className="btn" onClick={() => setPoForm(null)}>Cancel</button>
              <button className="btn primary" onClick={savePo} disabled={!poForm.supplierId || poForm.lines.length === 0}>Save draft</button>
            </>
          }
        >
          <div className="field-row">
            <div className="field">
              <label>Supplier *</label>
              <select className="select" style={{ width: '100%' }} value={poForm.supplierId} onChange={(e) => setPoForm({ ...poForm, supplierId: Number(e.target.value) })}>
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
            </div>
            <div className="field">
              <label>Expected date</label>
              <input className="input" type="date" value={poForm.expectedDate} onChange={(e) => setPoForm({ ...poForm, expectedDate: e.target.value })} />
            </div>
          </div>
          {poForm.lines.length === 0 ? (
            <EmptyState text="Add the products you want to order." />
          ) : (
            <table className="grid">
              <thead>
                <tr><th>Product</th><th className="num">Qty</th><th className="num">Unit cost</th><th className="num">Line total</th><th></th></tr>
              </thead>
              <tbody>
                {poForm.lines.map((l, i) => (
                  <tr key={l.productId}>
                    <td>{l.name} <span className="mono" style={{ color: 'var(--ink-faint)' }}>{l.sku}</span></td>
                    <td className="num"><input className="input qty-input" type="number" min="0" step="0.001" value={l.qty} onChange={(e) => setPoForm({ ...poForm, lines: poForm.lines.map((x, j) => (j === i ? { ...x, qty: Number(e.target.value) } : x)) })} /></td>
                    <td className="num"><input className="input price-input" type="number" min="0" step="0.01" value={l.unitCost} onChange={(e) => setPoForm({ ...poForm, lines: poForm.lines.map((x, j) => (j === i ? { ...x, unitCost: Number(e.target.value) } : x)) })} /></td>
                    <td className="num">{fmtMoney(l.qty * l.unitCost)}</td>
                    <td><button className="rm" onClick={() => setPoForm({ ...poForm, lines: poForm.lines.filter((_, j) => j !== i) })}>✕</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <div className="field" style={{ marginTop: 10 }}>
            <label>Notes</label>
            <input className="input" value={poForm.notes} onChange={(e) => setPoForm({ ...poForm, notes: e.target.value })} />
          </div>
          <p style={{ fontSize: 12, color: 'var(--ink-soft)' }}>Drafts do not affect stock or finance. Approve the order before receiving goods.</p>
        </Modal>
      ) : null}

      {/* ── GRN form ── */}
      {grnForm ? (
        <Modal
          title={grnForm.poId ? 'Receive goods against PO' : 'Receive goods (direct purchase)'}
          onClose={() => setGrnForm(null)}
          wide
          footer={
            <>
              <button className="btn" onClick={() => setProductPicker('grn')}>+ Add product</button>
              <span className="spacer" />
              <button className="btn" onClick={() => setGrnForm(null)}>Cancel</button>
              <button className="btn primary" onClick={receive} disabled={!grnForm.supplierInvoiceNo.trim() || grnForm.lines.length === 0}>Post receipt</button>
            </>
          }
        >
          <div className="field-row">
            <div className="field">
              <label>Supplier *</label>
              <select className="select" style={{ width: '100%' }} value={grnForm.supplierId} onChange={(e) => setGrnForm({ ...grnForm, supplierId: Number(e.target.value) })}>
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
            </div>
            <div className="field">
              <label>Supplier invoice # *</label>
              <input className="input" value={grnForm.supplierInvoiceNo} onChange={(e) => setGrnForm({ ...grnForm, supplierInvoiceNo: e.target.value })} placeholder="Unique per supplier" />
            </div>
          </div>
          <div className="field-row">
            <div className="field">
              <label>Invoice date</label>
              <input className="input" type="date" value={grnForm.invoiceDate} onChange={(e) => setGrnForm({ ...grnForm, invoiceDate: e.target.value })} />
            </div>
            <div className="field">
              <label>Payment due date</label>
              <input className="input" type="date" value={grnForm.dueDate} onChange={(e) => setGrnForm({ ...grnForm, dueDate: e.target.value })} />
            </div>
            <div className="field">
              <label>Delivery charges</label>
              <input className="input" type="number" min="0" step="0.01" value={grnForm.deliveryCharges} onChange={(e) => setGrnForm({ ...grnForm, deliveryCharges: Number(e.target.value) || 0 })} />
            </div>
          </div>
          {grnForm.lines.length === 0 ? (
            <EmptyState text="Add the received products with quantity, unit cost and optional batch/exppiry." />
          ) : (
            <table className="grid">
              <thead>
                <tr><th>Product</th><th className="num">Qty</th><th className="num">Unit cost</th><th>Batch</th><th>Expiry</th><th></th></tr>
              </thead>
              <tbody>
                {grnForm.lines.map((l, i) => (
                  <tr key={l.productId}>
                    <td>{l.name}</td>
                    <td className="num"><input className="input qty-input" type="number" min="0" step="0.001" value={l.qty} onChange={(e) => setGrnForm({ ...grnForm, lines: grnForm.lines.map((x, j) => (j === i ? { ...x, qty: Number(e.target.value) } : x)) })} /></td>
                    <td className="num"><input className="input price-input" type="number" min="0" step="0.01" value={l.unitCost} onChange={(e) => setGrnForm({ ...grnForm, lines: grnForm.lines.map((x, j) => (j === i ? { ...x, unitCost: Number(e.target.value) } : x)) })} /></td>
                    <td><input className="input" style={{ width: 92 }} value={l.batchCode} onChange={(e) => setGrnForm({ ...grnForm, lines: grnForm.lines.map((x, j) => (j === i ? { ...x, batchCode: e.target.value } : x)) })} placeholder="—" /></td>
                    <td><input className="input" style={{ width: 132 }} type="date" value={l.expiryDate} onChange={(e) => setGrnForm({ ...grnForm, lines: grnForm.lines.map((x, j) => (j === i ? { ...x, expiryDate: e.target.value } : x)) })} /></td>
                    <td><button className="rm" onClick={() => setGrnForm({ ...grnForm, lines: grnForm.lines.filter((_, j) => j !== i) })}>✕</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <div className="field" style={{ marginTop: 10 }}>
            <label>Notes</label>
            <input className="input" value={grnForm.notes} onChange={(e) => setGrnForm({ ...grnForm, notes: e.target.value })} />
          </div>
          <p style={{ fontSize: 12, color: 'var(--ink-soft)' }}>
            Posting the receipt updates stock and the supplier payable in one transaction. Paying the supplier is a separate action (PRD 4.4).
          </p>
        </Modal>
      ) : null}

      {/* ── Return form ── */}
      {retForm ? (
        <Modal
          title="Return goods to supplier"
          onClose={() => setRetForm(null)}
          wide
          footer={
            <>
              <button className="btn" onClick={() => setProductPicker('ret')}>+ Add product</button>
              <span className="spacer" />
              <button className="btn" onClick={() => setRetForm(null)}>Cancel</button>
              <button className="btn danger" onClick={saveReturn} disabled={!retForm.reason.trim() || retForm.lines.length === 0}>Post return</button>
            </>
          }
        >
          <div className="field-row">
            <div className="field">
              <label>Supplier *</label>
              <select className="select" style={{ width: '100%' }} value={retForm.supplierId} onChange={(e) => setRetForm({ ...retForm, supplierId: Number(e.target.value) })}>
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
            </div>
            <div className="field">
              <label>Settlement</label>
              <select className="select" style={{ width: '100%' }} value={retForm.settlement} onChange={(e) => setRetForm({ ...retForm, settlement: e.target.value as 'credit' | 'refund' })}>
                <option value="credit">Supplier credit (reduce payable)</option>
                <option value="refund">Cash/card refund</option>
              </select>
            </div>
            {retForm.settlement === 'refund' ? (
              <div className="field">
                <label>Refund method</label>
                <select className="select" style={{ width: '100%' }} value={retForm.method} onChange={(e) => setRetForm({ ...retForm, method: e.target.value as 'cash' | 'card' | 'bank' | 'wallet' })}>
                  <option value="cash">Cash</option>
                  <option value="card">Card</option>
                  <option value="bank">Bank transfer</option>
                  <option value="wallet">Wallet</option>
                </select>
              </div>
            ) : null}
          </div>
          {retForm.lines.length === 0 ? (
            <EmptyState text="Add the products being returned, at their original cost." />
          ) : (
            <table className="grid">
              <thead>
                <tr><th>Product</th><th className="num">Qty</th><th className="num">Unit cost</th><th>Batch</th><th></th></tr>
              </thead>
              <tbody>
                {retForm.lines.map((l, i) => (
                  <tr key={l.productId}>
                    <td>{l.name}</td>
                    <td className="num"><input className="input qty-input" type="number" min="0" step="0.001" value={l.qty} onChange={(e) => setRetForm({ ...retForm, lines: retForm.lines.map((x, j) => (j === i ? { ...x, qty: Number(e.target.value) } : x)) })} /></td>
                    <td className="num"><input className="input price-input" type="number" min="0" step="0.01" value={l.unitCost} onChange={(e) => setRetForm({ ...retForm, lines: retForm.lines.map((x, j) => (j === i ? { ...x, unitCost: Number(e.target.value) } : x)) })} /></td>
                    <td><input className="input" style={{ width: 100 }} value={l.batchCode} onChange={(e) => setRetForm({ ...retForm, lines: retForm.lines.map((x, j) => (j === i ? { ...x, batchCode: e.target.value } : x)) })} placeholder="—" /></td>
                    <td><button className="rm" onClick={() => setRetForm({ ...retForm, lines: retForm.lines.filter((_, j) => j !== i) })}>✕</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <div className="field" style={{ marginTop: 10 }}>
            <label>Reason *</label>
            <input className="input" value={retForm.reason} onChange={(e) => setRetForm({ ...retForm, reason: e.target.value })} placeholder="e.g. damaged packaging on delivery" />
          </div>
        </Modal>
      ) : null}

      {/* ── Product picker ── */}
      {productPicker ? (
        <Modal title="Add product" onClose={() => setProductPicker(null)}>
          <input className="input" autoFocus placeholder="Search by name, SKU or barcode…" value={pickQuery} onChange={(e) => setPickQuery(e.target.value)} />
          <div className="search-results" style={{ marginTop: 8 }}>
            {pickResults.map((p) => (
              <button key={p.id} className="search-result" onClick={() => addPickedProduct(p)}>
                <span className="mono" style={{ fontSize: 11, color: 'var(--ink-faint)' }}>{p.sku}</span>
                <span style={{ fontWeight: 600 }}>{p.name}</span>
                <span style={{ color: 'var(--ink-faint)', fontSize: 12 }}>cost {fmtMoney(p.avgCost)}</span>
              </button>
            ))}
            {pickQuery.trim().length >= 2 && pickResults.length === 0 ? <EmptyState text="No matching products." /> : null}
          </div>
        </Modal>
      ) : null}

      {/* ── Pay GRN ── */}
      {payGrn ? (
        <Modal
          title={`Pay ${payGrn.grnNo} — ${payGrn.supplierName}`}
          onClose={() => setPayGrn(null)}
          footer={
            <>
              <button className="btn" onClick={() => setPayGrn(null)}>Cancel</button>
              <button className="btn primary" onClick={doPayGrn} disabled={!(Number(payAmount) > 0)}>Pay</button>
            </>
          }
        >
          <p style={{ marginTop: 0, fontSize: 13.5 }}>
            Outstanding on this supplier invoice: <b>{fmtMoney(payGrn.outstanding)}</b>. Partial payments are allowed.
          </p>
          <div className="field-row">
            <div className="field">
              <label>Amount</label>
              <input className="input" type="number" min="0" step="0.01" autoFocus value={payAmount} onChange={(e) => setPayAmount(e.target.value)} />
            </div>
            <div className="field">
              <label>Method</label>
              <select className="select" style={{ width: '100%' }} value={payMethod} onChange={(e) => setPayMethod(e.target.value)}>
                <option value="cash">Cash</option>
                <option value="card">Card</option>
                <option value="bank">Bank transfer</option>
                <option value="wallet">Wallet</option>
              </select>
            </div>
          </div>
        </Modal>
      ) : null}
    </div>
  )
}
