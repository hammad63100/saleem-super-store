// ─── Stock control: ledger, adjustments, write-offs, counts, alerts ─────────
// PRD INV-05..INV-09
import React, { useCallback, useEffect, useState } from 'react'
import { api } from '../lib/api'
import { fmtMoney, fmtQty, fmtDateTime } from '../lib/format'
import { Modal, Confirm, toast, Chip } from '../components/ui'
import type { StockAlert, StockCount, Product } from '../lib/types'

type Tab = 'ledger' | 'alerts' | 'counts' | 'valuation'

export default function Inventory(props: { onChanged: () => void }): React.ReactElement {
  const [tab, setTab] = useState<Tab>('ledger')

  return (
    <div className="card">
      <div className="tabs">
        <button className={tab === 'ledger' ? 'tab active' : 'tab'} onClick={() => setTab('ledger')}>
          Stock ledger
        </button>
        <button className={tab === 'alerts' ? 'tab active' : 'tab'} onClick={() => setTab('alerts')}>
          Alerts
        </button>
        <button className={tab === 'counts' ? 'tab active' : 'tab'} onClick={() => setTab('counts')}>
          Physical counts
        </button>
        <button className={tab === 'valuation' ? 'tab active' : 'tab'} onClick={() => setTab('valuation')}>
          Valuation
        </button>
      </div>
      {tab === 'ledger' && <LedgerTab onChanged={props.onChanged} />}
      {tab === 'alerts' && <AlertsTab />}
      {tab === 'counts' && <CountsTab onChanged={props.onChanged} />}
      {tab === 'valuation' && <ValuationTab />}
    </div>
  )
}

// ── Ledger + adjustments + write-offs ──
function LedgerTab(props: { onChanged: () => void }): React.ReactElement {
  const [movements, setMovements] = useState<{ movements: Record<string, unknown>[]; total: number }>({ movements: [], total: 0 })
  const [q, setQ] = useState('')
  const [type, setType] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [adjustProduct, setAdjustProduct] = useState<Product | null>(null)
  const [adjustQty, setAdjustQty] = useState(0)
  const [adjustReason, setAdjustReason] = useState('')
  const [writeOffProduct, setWriteOffProduct] = useState<Product | null>(null)
  const [writeOffQty, setWriteOffQty] = useState(0)
  const [writeOffKind, setWriteOffKind] = useState<'damage' | 'expiry'>('damage')
  const [writeOffReason, setWriteOffReason] = useState('')
  const [pickerOpen, setPickerOpen] = useState<'adjust' | 'writeoff' | null>(null)
  const [pickerQ, setPickerQ] = useState('')
  const [pickerResults, setPickerResults] = useState<Product[]>([])

  const refresh = useCallback((): void => {
    api
      .movements({ q, type: type || undefined, from: from || undefined, to: to || undefined })
      .then((r) => setMovements(r as never))
      .catch((err: Error) => toast(err.message, 'err'))
  }, [q, type, from, to])

  useEffect(refresh, [refresh])

  const search4Picker = (value: string): void => {
    setPickerQ(value)
    if (value.trim().length < 2) {
      setPickerResults([])
      return
    }
    api
      .searchProducts(value)
      .then(setPickerResults)
      .catch(() => setPickerResults([]))
  }

  const MOVEMENT_LABELS: Record<string, string> = {
    opening: 'Opening',
    purchase_receipt: 'Receipt',
    sale: 'Sale',
    customer_return: 'Cust. return',
    supplier_return: 'Supp. return',
    damage: 'Damage',
    expiry: 'Expiry',
    adjustment: 'Adjustment',
    count_adjustment: 'Count adj.'
  }

  return (
    <>
      <div style={{ display: 'flex', gap: 8, marginBottom: 12, flexWrap: 'wrap' }}>
        <input
          className="input"
          style={{ flex: 1, minWidth: 180 }}
          placeholder="Search product, batch, reason or reference…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <select className="select" style={{ width: 150 }} value={type} onChange={(e) => setType(e.target.value)}>
          <option value="">All types</option>
          <option value="opening">Opening</option>
          <option value="purchase_receipt">Receipt</option>
          <option value="sale">Sale</option>
          <option value="damage">Damage</option>
          <option value="expiry">Expiry</option>
          <option value="adjustment">Adjustment</option>
          <option value="count_adjustment">Count adj.</option>
        </select>
        <input className="input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        <input className="input" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        <button className="btn" onClick={() => setPickerOpen('adjust')}>
          ± Adjustment
        </button>
        <button className="btn" onClick={() => setPickerOpen('writeoff')}>
          Write-off
        </button>
      </div>
      <div style={{ overflow: 'auto' }}>
        <table className="grid">
          <thead>
            <tr>
              <th>Time</th>
              <th>Product</th>
              <th>Type</th>
              <th className="num">Qty</th>
              <th className="num">Balance</th>
              <th>Batch / expiry</th>
              <th>Reason / reference</th>
            </tr>
          </thead>
          <tbody>
            {movements.movements.length === 0 ? (
              <tr>
                <td colSpan={7}>
                  <div className="empty">No stock movements match the filters.</div>
                </td>
              </tr>
            ) : (
              (movements.movements as never as { id: number; createdAt: string; productName: string; sku: string; movementType: string; bucket: string; quantity: number; balanceAfter: number; batchCode: string | null; expiryDate: string | null; reason: string | null; referenceId: string | null }[]).map((m) => (
                <tr key={m.id}>
                  <td style={{ whiteSpace: 'nowrap' }}>{fmtDateTime(m.createdAt)}</td>
                  <td>
                    <b>{m.productName}</b>
                    <div style={{ fontSize: 11, color: 'var(--ink-faint)' }}>{m.sku}</div>
                  </td>
                  <td>
                    {MOVEMENT_LABELS[m.movementType] ?? m.movementType}
                    {m.bucket !== 'available' ? <span style={{ color: 'var(--warn)' }}> ({m.bucket})</span> : null}
                  </td>
                  <td className="num" style={{ color: m.quantity > 0 ? 'var(--ok)' : 'var(--danger)', fontWeight: 600 }}>
                    {m.quantity > 0 ? '+' : ''}
                    {fmtQty(m.quantity)}
                  </td>
                  <td className="num">{fmtQty(m.balanceAfter)}</td>
                  <td style={{ fontSize: 12 }}>
                    {m.batchCode ? (
                      <>
                        <span className="mono">{m.batchCode}</span>
                        {m.expiryDate ? <div style={{ color: 'var(--ink-faint)' }}>exp {m.expiryDate}</div> : null}
                      </>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td style={{ fontSize: 12 }}>
                    {m.reason ?? ''}
                    {m.referenceId ? <div style={{ color: 'var(--ink-faint)' }}>ref {m.referenceId}</div> : null}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Product picker */}
      {pickerOpen ? (
        <Modal
          title={pickerOpen === 'adjust' ? 'Stock adjustment — choose product' : 'Write-off — choose product'}
          onClose={() => {
            setPickerOpen(null)
            setPickerQ('')
            setPickerResults([])
          }}
        >
          <input
            className="input"
            autoFocus
            placeholder="Search by name, SKU or barcode…"
            value={pickerQ}
            onChange={(e) => search4Picker(e.target.value)}
          />
          <div style={{ marginTop: 10 }}>
            {pickerResults.map((p) => (
              <button
                key={p.id}
                className="search-result"
                onClick={() => {
                  if (pickerOpen === 'adjust') {
                    setAdjustProduct(p)
                    setAdjustQty(0)
                    setAdjustReason('')
                  } else {
                    setWriteOffProduct(p)
                    setWriteOffQty(0)
                    setWriteOffReason('')
                  }
                  setPickerOpen(null)
                  setPickerQ('')
                  setPickerResults([])
                }}
              >
                <span className="mono" style={{ fontSize: 11, color: 'var(--ink-faint)' }}>
                  {p.sku}
                </span>
                <span style={{ fontWeight: 600 }}>{p.name}</span>
                <span style={{ color: 'var(--ink-faint)', fontSize: 12 }}>
                  stock {fmtQty(p.stockOnHand)} {p.baseUnit}
                </span>
              </button>
            ))}
          </div>
        </Modal>
      ) : null}

      {/* Adjustment modal */}
      {adjustProduct ? (
        <Modal
          title={`Stock adjustment — ${adjustProduct.name}`}
          onClose={() => setAdjustProduct(null)}
          footer={
            <>
              <button className="btn" onClick={() => setAdjustProduct(null)}>
                Cancel
              </button>
              <button
                className="btn primary"
                onClick={() =>
                  api
                    .adjustStock(adjustProduct.id, adjustQty, adjustReason)
                    .then(() => {
                      toast('Adjustment posted to the ledger.', 'ok')
                      setAdjustProduct(null)
                      refresh()
                      props.onChanged()
                    })
                    .catch((err: Error) => toast(err.message, 'err'))
                }
                disabled={!adjustQty || !adjustReason.trim()}
              >
                Post adjustment
              </button>
            </>
          }
        >
          <p style={{ marginTop: 0, fontSize: 13 }}>
            Current available stock: <b>{fmtQty(adjustProduct.stockOnHand)} {adjustProduct.baseUnit}</b>
          </p>
          <div className="row">
            <div className="field">
              <label>Quantity change (+ in / − out)</label>
              <input className="input" type="number" step="0.001" value={adjustQty} onChange={(e) => setAdjustQty(Number(e.target.value))} />
            </div>
            <div className="field">
              <label>Reason (required, audited)</label>
              <input
                className="input"
                value={adjustReason}
                onChange={(e) => setAdjustReason(e.target.value)}
                placeholder="e.g. Found 2 broken packets during cleanup"
              />
            </div>
          </div>
        </Modal>
      ) : null}

      {/* Write-off modal */}
      {writeOffProduct ? (
        <Modal
          title={`Write-off — ${writeOffProduct.name}`}
          onClose={() => setWriteOffProduct(null)}
          footer={
            <>
              <button className="btn" onClick={() => setWriteOffProduct(null)}>
                Cancel
              </button>
              <button
                className="btn danger"
                onClick={() =>
                  api
                    .writeOff(writeOffProduct.id, writeOffQty, writeOffKind, writeOffReason)
                    .then(() => {
                      toast('Write-off recorded; quantity moved to quarantine.', 'ok')
                      setWriteOffProduct(null)
                      refresh()
                      props.onChanged()
                    })
                    .catch((err: Error) => toast(err.message, 'err'))
                }
                disabled={!(writeOffQty > 0) || !writeOffReason.trim()}
              >
                Write off
              </button>
            </>
          }
        >
          <p style={{ marginTop: 0, fontSize: 13 }}>
            Current available stock: <b>{fmtQty(writeOffProduct.stockOnHand)} {writeOffProduct.baseUnit}</b>.
            Written-off stock moves to a quarantine bucket (damaged/expired) — visible and valued until destroyed.
          </p>
          <div className="row">
            <div className="field">
              <label>Quantity</label>
              <input className="input" type="number" step="0.001" min="0" value={writeOffQty} onChange={(e) => setWriteOffQty(Number(e.target.value))} />
            </div>
            <div className="field">
              <label>Kind</label>
              <select className="select" value={writeOffKind} onChange={(e) => setWriteOffKind(e.target.value as 'damage' | 'expiry')}>
                <option value="damage">Damage</option>
                <option value="expiry">Expiry</option>
              </select>
            </div>
          </div>
          <div className="field">
            <label>Reason (required, audited)</label>
            <input
              className="input"
              value={writeOffReason}
              onChange={(e) => setWriteOffReason(e.target.value)}
              placeholder="e.g. Milk packets leaked; batch NPD-2605B expired"
            />
          </div>
        </Modal>
      ) : null}
    </>
  )
}

// ── Alerts ──
function AlertsTab(): React.ReactElement {
  const [alerts, setAlerts] = useState<StockAlert[] | null>(null)
  useEffect(() => {
    api.alerts().then(setAlerts).catch(() => setAlerts([]))
  }, [])
  if (!alerts) return <div className="empty">Checking stock…</div>
  if (!alerts.length) return <div className="empty">No alerts — stock levels and batches are healthy.</div>
  return (
    <div>
      {alerts.map((a, i) => (
        <div key={i} className={`alert-line ${a.severity}`}>
          <Chip kind={a.severity === 'danger' ? 'danger' : a.severity === 'warning' ? 'warn' : 'info'}>
            {a.kind.replace('_', ' ')}
          </Chip>
          <div style={{ flex: 1 }}>
            <b>{a.name}</b> <span style={{ color: 'var(--ink-faint)' }}>({a.sku})</span>
            <div style={{ fontSize: 12.5, color: 'var(--ink-soft)' }}>{a.detail}</div>
          </div>
        </div>
      ))}
    </div>
  )
}

// ── Physical counts ──
function CountsTab(props: { onChanged: () => void }): React.ReactElement {
  const [counts, setCounts] = useState<{ id: number; status: string; createdAt: string; approvedAt: string | null; note: string | null; lineCount: number }[]>([])
  const [active, setActive] = useState<StockCount | null>(null)
  const [approveAsk, setApproveAsk] = useState(false)

  const refresh = useCallback((): void => {
    api.stockCounts().then(setCounts).catch(() => undefined)
  }, [])
  useEffect(refresh, [refresh])

  const openNew = (): void => {
    api
      .openStockCount('Full store count')
      .then((c) => {
        setActive(c)
        refresh()
      })
      .catch((err: Error) => toast(err.message, 'err'))
  }

  return (
    <>
      <div style={{ marginBottom: 12 }}>
        <button className="btn primary small" onClick={openNew}>
          + New count session
        </button>{' '}
        <span style={{ fontSize: 12, color: 'var(--ink-soft)' }}>
          Expected quantities are frozen when the session opens; approving posts auditable variance
          adjustments.
        </span>
      </div>
      <table className="grid">
        <thead>
          <tr>
            <th>Session</th>
            <th>Opened</th>
            <th>Products</th>
            <th>Status</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {counts.length === 0 ? (
            <tr>
              <td colSpan={5}>
                <div className="empty">No count sessions yet.</div>
              </td>
            </tr>
          ) : (
            counts.map((c) => (
              <tr key={c.id}>
                <td>#{c.id} {c.note ? `— ${c.note}` : ''}</td>
                <td>{fmtDateTime(c.createdAt)}</td>
                <td>{c.lineCount}</td>
                <td>
                  <Chip kind={c.status === 'approved' ? 'ok' : c.status === 'open' ? 'info' : 'neutral'}>{c.status}</Chip>
                </td>
                <td style={{ textAlign: 'right' }}>
                  {c.status === 'open' ? (
                    <button
                      className="btn small"
                      onClick={() =>
                        api
                          .getStockCount(c.id)
                          .then(setActive)
                          .catch((err: Error) => toast(err.message, 'err'))
                      }
                    >
                      Continue
                    </button>
                  ) : null}
                </td>
              </tr>
            ))
          )}
        </tbody>
      </table>

      {active ? (
        <Modal
          title={`Stock count #${active.id} — enter counted quantities`}
          wide
          onClose={() => {
            setActive(null)
            refresh()
          }}
          footer={
            <>
              <button
                className="btn"
                onClick={() => {
                  api
                    .cancelStockCount(active.id)
                    .then(() => {
                      toast('Count session cancelled.', 'ok')
                      setActive(null)
                      refresh()
                    })
                    .catch((err: Error) => toast(err.message, 'err'))
                }}
              >
                Cancel session
              </button>
              <button className="btn primary" onClick={() => setApproveAsk(true)}>
                Approve &amp; post variances
              </button>
            </>
          }
        >
          <div style={{ maxHeight: 460, overflow: 'auto' }}>
            <table className="grid">
              <thead>
                <tr>
                  <th>Product</th>
                  <th className="num">Expected</th>
                  <th className="num">Counted</th>
                  <th className="num">Variance</th>
                </tr>
              </thead>
              <tbody>
                {active.lines.map((l) => {
                  const variance = l.countedQty === null ? null : Math.round((l.countedQty - l.expectedQty) * 1000) / 1000
                  return (
                    <tr key={l.productId}>
                      <td>
                        <b>{l.name}</b> <span style={{ color: 'var(--ink-faint)', fontSize: 11 }}>({l.sku})</span>
                      </td>
                      <td className="num">{fmtQty(l.expectedQty)}</td>
                      <td className="num">
                        <input
                          className="input qty-input"
                          type="number"
                          step="0.001"
                          value={l.countedQty ?? ''}
                          onChange={(e) => {
                            const v = e.target.value === '' ? null : Number(e.target.value)
                            api
                              .setCountedQty(active.id, l.productId, v)
                              .then(() =>
                                setActive({
                                  ...active,
                                  lines: active.lines.map((x) => (x.productId === l.productId ? { ...x, countedQty: v } : x))
                                })
                              )
                              .catch((err: Error) => toast(err.message, 'err'))
                          }}
                        />
                      </td>
                      <td
                        className="num"
                        style={{
                          fontWeight: 600,
                          color: variance === null ? 'var(--ink-faint)' : variance === 0 ? 'var(--ok)' : 'var(--danger)'
                        }}
                      >
                        {variance === null ? '—' : variance > 0 ? `+${fmtQty(variance)}` : fmtQty(variance)}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </Modal>
      ) : null}

      {approveAsk && active ? (
        <Confirm
          open
          title="Approve stock count"
          message={`Post variances from count #${active.id}?`}
          detail={
            active.lines.filter((l) => l.countedQty !== null && l.countedQty !== l.expectedQty).length +
            ' product(s) will receive audited count adjustments.'
          }
          confirmLabel="Approve & post"
          onCancel={() => setApproveAsk(false)}
          onConfirm={() => {
            api
              .approveStockCount(active.id)
              .then(() => {
                toast('Count approved; variances posted to the ledger.', 'ok')
                setApproveAsk(false)
                setActive(null)
                refresh()
                props.onChanged()
              })
              .catch((err: Error) => toast(err.message, 'err'))
          }}
        />
      ) : null}
    </>
  )
}

// ── Valuation ──
function ValuationTab(): React.ReactElement {
  const [data, setData] = useState<{ rows: { productId: number; sku: string; name: string; categoryName: string | null; baseUnit: string; available: number; damaged: number; expired: number; avgCost: number; stockValue: number }[]; totalValue: number } | null>(null)
  useEffect(() => {
    api.valuation().then(setData).catch(() => setData(null))
  }, [])
  if (!data) return <div className="empty">Calculating valuation…</div>
  return (
    <>
      <div className="kpi-grid" style={{ marginBottom: 12 }}>
        <div className="kpi">
          <div className="label">Total stock value (available)</div>
          <div className="value">PKR {fmtMoney(data.totalValue)}</div>
          <div className="sub">Perpetual moving weighted-average cost</div>
        </div>
      </div>
      <table className="grid">
        <thead>
          <tr>
            <th>Product</th>
            <th>Category</th>
            <th className="num">Available</th>
            <th className="num">Damaged</th>
            <th className="num">Expired</th>
            <th className="num">Avg cost</th>
            <th className="num">Value</th>
          </tr>
        </thead>
        <tbody>
          {data.rows.map((r) => (
            <tr key={r.productId}>
              <td>
                <b>{r.name}</b> <span style={{ color: 'var(--ink-faint)', fontSize: 11 }}>({r.sku})</span>
              </td>
              <td>{r.categoryName ?? '—'}</td>
              <td className="num">{fmtQty(r.available)} {r.baseUnit}</td>
              <td className="num" style={{ color: r.damaged ? 'var(--warn)' : undefined }}>
                {fmtQty(r.damaged)}
              </td>
              <td className="num" style={{ color: r.expired ? 'var(--danger)' : undefined }}>
                {fmtQty(r.expired)}
              </td>
              <td className="num">{fmtMoney(r.avgCost)}</td>
              <td className="num">
                <b>{fmtMoney(r.stockValue)}</b>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  )
}
