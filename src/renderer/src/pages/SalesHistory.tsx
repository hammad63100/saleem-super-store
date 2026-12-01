// ─── Sales history: search, detail, reprint, returns (POS-09, POS-10) ─────
import React, { useCallback, useEffect, useState } from 'react'
import { api } from '../lib/api'
import { fmtMoney, fmtDateTime, daysAgoStr } from '../lib/format'
import { Modal, toast } from '../components/ui'
import type { SaleDetail, SaleSummary, ReturnableLine, SaleReturn, UserRole } from '../lib/types'

export default function SalesHistory(props: { role?: UserRole; username?: string }): React.ReactElement {
  const isSalesperson = props.role === 'salesperson'
  const [sales, setSales] = useState<SaleSummary[]>([])
  const [q, setQ] = useState('')
  const [from, setFrom] = useState(daysAgoStr(7))
  const [to, setTo] = useState('')
  const [method, setMethod] = useState('')
  const [status, setStatus] = useState('completed')
  // Salespersons are pinned to their own invoices (enforced in the main process);
  // the admin can toggle the filter to audit a specific operator's work.
  const [mine, setMine] = useState(isSalesperson)
  const [detail, setDetail] = useState<SaleDetail | null>(null)
  const [detailHtml, setDetailHtml] = useState('')
  const [returnForm, setReturnForm] = useState<{
    saleId: number
    invoiceNo: string
    hasCustomer: boolean
    lines: ReturnableLine[]
    qty: Record<number, number>
    resalable: Record<number, boolean>
    refundMethod: 'cash' | 'credit_note'
    reason: string
  } | null>(null)
  const [lastReturn, setLastReturn] = useState<SaleReturn | null>(null)

  const refresh = useCallback((): void => {
    api
      .salesList({
        q: q || undefined,
        from: from || undefined,
        to: to || undefined,
        method: method || undefined,
        status: status || undefined,
        createdBy: mine ? props.username || undefined : undefined
      })
      .then((r) => setSales(r.sales))
      .catch((err: Error) => toast(err.message, 'err'))
  }, [q, from, to, method, status, mine, props.username])

  useEffect(refresh, [refresh])

  const openDetail = (id: number): void => {
    api
      .getSale(id)
      .then((d) => {
        setDetail(d)
        api
          .receiptHtml(id)
          .then(setDetailHtml)
          .catch(() => setDetailHtml(''))
      })
      .catch((err: Error) => toast(err.message, 'err'))
  }

  const openReturn = (saleId: number): void => {
    api
      .getReturnable(saleId)
      .then((r) =>
        setReturnForm({
          saleId,
          invoiceNo: r.invoiceNo,
          hasCustomer: Boolean(r.customerId || r.customerName),
          lines: r.lines,
          qty: {},
          resalable: {},
          refundMethod: 'cash',
          reason: ''
        })
      )
      .catch((err: Error) => toast(err.message, 'err'))
  }

  const submitReturn = (): void => {
    if (!returnForm) return
    const lines = returnForm.lines
      .map((l) => ({ saleItemId: l.saleItemId, qty: returnForm.qty[l.saleItemId] ?? 0, resalable: returnForm.resalable[l.saleItemId] ?? true }))
      .filter((l) => l.qty > 0)
    if (!lines.length) {
      toast('Enter a quantity to return for at least one line.', 'err')
      return
    }
    api
      .createReturn({ saleId: returnForm.saleId, refundMethod: returnForm.refundMethod, reason: returnForm.reason, lines })
      .then((ret) => {
        toast(`Return ${ret.returnNo} posted — refund ${fmtMoney(ret.refundTotal)}.`, 'ok')
        setReturnForm(null)
        setLastReturn(ret)
        refresh()
      })
      .catch((err: Error) => toast(err.message, 'err'))
  }

  const exportCsv = (): void => {
    const header = 'invoice,datetime,customer,operator,status,subtotal,discount,tax,total,payments'
    const lines = sales.map((s) =>
      [s.invoiceNo, s.createdAt, `"${s.customerName ?? 'Walk-in'}"`, s.createdBy, s.status, s.subtotal, s.discountTotal, s.taxTotal, s.total, `"${s.paymentMethods}"`].join(',')
    )
    const blob = new Blob([[header, ...lines].join('\n')], { type: 'text/csv;charset=utf-8' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `sales-${new Date().toISOString().slice(0, 10)}.csv`
    a.click()
    URL.revokeObjectURL(a.href)
  }

  const totalShown = sales.reduce((s, x) => s + x.total, 0)

  return (
    <div className="card">
      <div className="card-title">
        Invoices
        <span className="spacer" />
        <span style={{ fontSize: 12, color: 'var(--ink-soft)', fontWeight: 400 }}>
          {sales.length} invoices · PKR {fmtMoney(totalShown)}
        </span>
        <button className="btn small" onClick={exportCsv}>
          Export CSV
        </button>
      </div>
      <div style={{ display: 'flex', gap: 8, marginBottom: 12, flexWrap: 'wrap' }}>
        <input className="input" style={{ flex: 1, minWidth: 170 }} placeholder="Search invoice # or customer…" value={q} onChange={(e) => setQ(e.target.value)} />
        <select className="select" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="completed">Completed</option>
          <option value="held">Held carts</option>
          <option value="">All statuses</option>
        </select>
        <select className="select" value={method} onChange={(e) => setMethod(e.target.value)}>
          <option value="">All payments</option>
          <option value="cash">Cash</option>
          <option value="card">Card</option>
          <option value="bank">Bank transfer</option>
          <option value="wallet">Mobile wallet</option>
          <option value="credit">Credit</option>
        </select>
        <input className="input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        <input className="input" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        {props.username ? (
          <label className="check" style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12.5, whiteSpace: 'nowrap' }}>
            <input type="checkbox" checked={mine} disabled={isSalesperson} onChange={(e) => setMine(e.target.checked)} />
            {isSalesperson ? 'My invoices only' : `Only ${props.username}'s`}
          </label>
        ) : null}
      </div>
      <table className="grid">
        <thead>
          <tr>
            <th>Invoice</th>
            <th>Date &amp; time</th>
            <th>Customer</th>
            <th>Operator</th>
            <th>Payments</th>
            <th className="num">Items</th>
            <th className="num">Total</th>
            <th className="num">Returned</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {sales.length === 0 ? (
            <tr>
              <td colSpan={9}>
                <div className="empty">No invoices match the filters.</div>
              </td>
            </tr>
          ) : (
            sales.map((s) => (
              <tr key={s.id} className="row-click" onClick={() => openDetail(s.id)}>
                <td className="mono">{s.invoiceNo}</td>
                <td>{fmtDateTime(s.createdAt)}</td>
                <td>{s.customerName ?? 'Walk-in'}</td>
                <td style={{ fontSize: 12 }}>
                  {s.createdBy}
                  {s.createdBy === props.username ? ' (you)' : ''}
                </td>
                <td style={{ fontSize: 12 }}>{s.paymentMethods || '—'}</td>
                <td className="num">{s.itemCount}</td>
                <td className="num" style={{ fontWeight: 600 }}>
                  {fmtMoney(s.total)}
                </td>
                <td className="num" style={{ color: s.returnedTotal > 0 ? 'var(--danger)' : 'inherit' }}>
                  {s.returnedTotal > 0 ? fmtMoney(s.returnedTotal) : '—'}
                </td>
                <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                  {isSalesperson ? null : (
                    <button
                      className="btn small"
                      title="Return items from this invoice"
                      onClick={(e) => {
                        e.stopPropagation()
                        openReturn(s.id)
                      }}
                    >
                      ↩ Return
                    </button>
                  )}{' '}
                  <button
                    className="btn small ghost"
                    title="Print duplicate receipt"
                    onClick={(e) => {
                      e.stopPropagation()
                      api
                        .printReceipt(s.id, true)
                        .then(() => toast('Duplicate receipt printed.', 'ok'))
                        .catch((err: Error) => toast(`${err.message} — try “Save PDF”.`, 'err'))
                    }}
                  >
                    🖨
                  </button>
                </td>
              </tr>
            ))
          )}
        </tbody>
      </table>

      {detail ? (
        <Modal
          title={`Invoice ${detail.invoiceNo}`}
          wide
          onClose={() => setDetail(null)}
          footer={
            <>
              <button
                className="btn"
                onClick={() =>
                  api
                    .saveReceiptPdf(detail.id, true)
                    .then((r) => (r.ok ? toast('Duplicate PDF saved.', 'ok') : toast('Cancelled.', 'info')))
                    .catch((err: Error) => toast(err.message, 'err'))
                }
              >
                Save duplicate PDF
              </button>
              <button
                className="btn primary"
                onClick={() =>
                  api
                    .printReceipt(detail.id, true)
                    .then(() => toast('Duplicate receipt printed.', 'ok'))
                    .catch((err: Error) => toast(`${err.message} — use “Save PDF”.`, 'err'))
                }
              >
                Print duplicate
              </button>
            </>
          }
        >
          <div className="row">
            <div style={{ flex: 1.1 }}>
              <table className="grid">
                <thead>
                  <tr>
                    <th>Item</th>
                    <th className="num">Qty</th>
                    <th className="num">Price</th>
                    <th className="num">Disc.</th>
                    <th className="num">Tax</th>
                    <th className="num">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {detail.lines.map((l) => (
                    <tr key={l.id}>
                      <td>
                        <b>{l.name}</b>
                        <div style={{ fontSize: 11, color: 'var(--ink-faint)' }}>
                          {l.sku} · {l.unit}
                          {l.priceOverride ? ' · price override' : ''}
                        </div>
                      </td>
                      <td className="num">{l.qty}</td>
                      <td className="num">{fmtMoney(l.unitPrice)}</td>
                      <td className="num">{fmtMoney(l.discount)}</td>
                      <td className="num">{fmtMoney(l.taxAmount)}</td>
                      <td className="num">
                        <b>{fmtMoney(l.lineTotal)}</b>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div style={{ marginTop: 12, fontSize: 13 }}>
                <div className="trow" style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span>Subtotal</span> <span>{fmtMoney(detail.subtotal)}</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span>Discount</span> <span>{fmtMoney(detail.discountTotal)}</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span>Tax</span> <span>{fmtMoney(detail.taxTotal)}</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 700, marginTop: 6, paddingTop: 6, borderTop: '1px solid var(--line)' }}>
                  <span>Total</span> <span>{fmtMoney(detail.total)}</span>
                </div>
                {detail.payments.map((p) => (
                  <div key={p.id} style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--ink-soft)' }}>
                    <span>Paid — {p.method}</span> <span>{fmtMoney(p.amount)}</span>
                  </div>
                ))}
                {detail.changeDue && detail.changeDue > 0 ? (
                  <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--ok)' }}>
                    <span>Change</span> <span>{fmtMoney(detail.changeDue)}</span>
                  </div>
                ) : null}
              </div>
            </div>
            <div style={{ flex: 1 }}>
              <iframe className="receipt-frame" title="Receipt" srcDoc={detailHtml} />
            </div>
          </div>
        </Modal>
      ) : null}
      {returnForm ? (
        <Modal
          title={`Return items — invoice ${returnForm.invoiceNo}`}
          wide
          onClose={() => setReturnForm(null)}
          footer={
            <>
              <button className="btn" onClick={() => setReturnForm(null)}>Cancel</button>
              <button className="btn danger" onClick={submitReturn} disabled={!returnForm.reason.trim()}>
                Post return &amp; refund
              </button>
            </>
          }
        >
          <table className="grid">
            <thead>
              <tr>
                <th>Item</th>
                <th className="num">Sold</th>
                <th className="num">Already returned</th>
                <th className="num">Returnable</th>
                <th className="num">Return qty</th>
                <th className="num">Refund / unit</th>
                <th>Resalable</th>
              </tr>
            </thead>
            <tbody>
              {returnForm.lines.map((l) => (
                <tr key={l.saleItemId}>
                  <td>
                    <b>{l.name}</b>
                    <div style={{ fontSize: 11, color: 'var(--ink-faint)' }}>{l.sku} · {l.unit}</div>
                  </td>
                  <td className="num">{l.qtySold}</td>
                  <td className="num">{l.qtyReturned}</td>
                  <td className="num">{l.returnableQty}</td>
                  <td className="num">
                    <input
                      className="input qty-input"
                      type="number"
                      min="0"
                      step="0.001"
                      max={l.returnableQty}
                      value={returnForm.qty[l.saleItemId] ?? ''}
                      onChange={(e) =>
                        setReturnForm({
                          ...returnForm,
                          qty: { ...returnForm.qty, [l.saleItemId]: Math.min(Number(e.target.value) || 0, l.returnableQty) }
                        })
                      }
                    />
                  </td>
                  <td className="num">{fmtMoney(l.refundPerUnit)}</td>
                  <td>
                    <input
                      type="checkbox"
                      checked={returnForm.resalable[l.saleItemId] ?? true}
                      onChange={(e) =>
                        setReturnForm({ ...returnForm, resalable: { ...returnForm.resalable, [l.saleItemId]: e.target.checked } })
                      }
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="field-row" style={{ marginTop: 12 }}>
            <div className="field">
              <label>Refund method</label>
              <select
                className="select"
                style={{ width: '100%' }}
                value={returnForm.refundMethod}
                onChange={(e) => setReturnForm({ ...returnForm, refundMethod: e.target.value as 'cash' | 'credit_note' })}
              >
                <option value="cash">Cash refund (from drawer)</option>
                <option value="credit_note" disabled={!returnForm.hasCustomer}>
                  Credit note on customer account{!returnForm.hasCustomer ? ' (needs identified customer)' : ''}
                </option>
              </select>
            </div>
            <div className="field">
              <label>Reason *</label>
              <input
                className="input"
                value={returnForm.reason}
                onChange={(e) => setReturnForm({ ...returnForm, reason: e.target.value })}
                placeholder="e.g. Product expired / wrong item"
              />
            </div>
          </div>
          <p style={{ fontSize: 12, color: 'var(--ink-soft)' }}>
            Refunds use the ORIGINAL invoice prices, discounts and tax. Resalable items restock to available stock;
            non-resalable items go to the damaged quarantine. The original invoice is never deleted.
          </p>
        </Modal>
      ) : null}

      {lastReturn ? (
        <Modal
          title={`Return ${lastReturn.returnNo} posted`}
          onClose={() => setLastReturn(null)}
          footer={
            <button className="btn primary" onClick={() => setLastReturn(null)}>
              Done
            </button>
          }
        >
          <table className="grid">
            <tbody>
              <tr><td>Invoice</td><td className="mono">{lastReturn.invoiceNo}</td></tr>
              <tr><td>Refund method</td><td>{lastReturn.refundMethod.replace('_', ' ')}</td></tr>
              <tr><td>Reason</td><td>{lastReturn.reason}</td></tr>
              <tr><td>Net refund</td><td className="num"><b>{fmtMoney(lastReturn.refundTotal)}</b></td></tr>
            </tbody>
          </table>
          <table className="grid" style={{ marginTop: 10 }}>
            <thead>
              <tr><th>Item</th><th className="num">Qty</th><th className="num">Refund</th><th>Restock</th></tr>
            </thead>
            <tbody>
              {lastReturn.lines.map((l, i) => (
                <tr key={i}>
                  <td>{l.name}</td>
                  <td className="num">{l.qty}</td>
                  <td className="num">{fmtMoney(l.refundAmount)}</td>
                  <td>{l.resalable ? 'available stock' : 'damaged quarantine'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Modal>
      ) : null}
    </div>
  )
}
