// ─── Cash register & shift control (PRD ACC-01..ACC-04) ────────────────────
import React, { useCallback, useEffect, useState } from 'react'
import { api } from '../lib/api'
import { fmtMoney, fmtDateTime } from '../lib/format'
import { Modal, toast, EmptyState } from '../components/ui'
import type { CashShiftDetail, CashShiftSummary, Employee } from '../lib/types'

const KIND_LABEL: Record<string, string> = {
  sale_cash: 'Cash sale',
  cash_in: 'Cash added',
  cash_out: 'Cash removed',
  refund: 'Refund paid out',
  customer_collection: 'Customer collection',
  expense: 'Expense paid',
  supplier_payment: 'Supplier payment',
  payroll: 'Payroll paid'
}

export default function Shifts(): React.ReactElement {
  const [active, setActive] = useState<CashShiftDetail | null>(null)
  const [history, setHistory] = useState<CashShiftSummary[]>([])
  const [employees, setEmployees] = useState<Employee[]>([])
  const [openForm, setOpenForm] = useState(false)
  const [openingCash, setOpeningCash] = useState('')
  const [openingNote, setOpeningNote] = useState('')
  const [openingEmployee, setOpeningEmployee] = useState(0)
  const [closeForm, setCloseForm] = useState(false)
  const [countedCash, setCountedCash] = useState('')
  const [explanation, setExplanation] = useState('')
  const [moveForm, setMoveForm] = useState<'cash_in' | 'cash_out' | null>(null)
  const [moveAmount, setMoveAmount] = useState('')
  const [moveRef, setMoveRef] = useState('')
  const [moveNote, setMoveNote] = useState('')
  const [detail, setDetail] = useState<CashShiftDetail | null>(null)

  const refresh = useCallback((): void => {
    api.activeShift().then(setActive).catch(() => undefined)
    api.shiftsList().then(setHistory).catch(() => undefined)
  }, [])
  useEffect(refresh, [refresh])
  useEffect(() => {
    api.employeesList().then((l) => setEmployees(l.filter((e) => e.employmentStatus === 'active'))).catch(() => undefined)
  }, [])

  const drawerTotal = active
    ? active.movements.reduce((s, m) => s + m.amount, 0)
    : 0
  const expected = active ? Math.round((active.openingCash + drawerTotal) * 100) / 100 : 0

  const openShiftNow = (): void => {
    api
      .openShift(Number(openingCash) || 0, openingNote.trim() || null, openingEmployee || null)
      .then(() => {
        toast('Shift opened.', 'ok')
        setOpenForm(false)
        setOpeningCash('')
        setOpeningNote('')
        setOpeningEmployee(0)
        refresh()
      })
      .catch((err: Error) => toast(err.message, 'err'))
  }

  const closeShiftNow = (): void => {
    if (!active) return
    api
      .closeShift(active.id, Number(countedCash) || 0, explanation.trim() || null)
      .then(() => {
        toast('Shift closed and reconciled.', 'ok')
        setCloseForm(false)
        setCountedCash('')
        setExplanation('')
        refresh()
      })
      .catch((err: Error) => toast(err.message, 'err'))
  }

  const moveCash = (): void => {
    if (!moveForm) return
    api
      .cashMove({ kind: moveForm, amount: Number(moveAmount) || 0, reference: moveRef.trim() || null, note: moveNote.trim() || null })
      .then(() => {
        toast(moveForm === 'cash_in' ? 'Cash added to drawer.' : 'Cash removed from drawer.', 'ok')
        setMoveForm(null)
        setMoveAmount('')
        setMoveRef('')
        setMoveNote('')
        refresh()
      })
      .catch((err: Error) => toast(err.message, 'err'))
  }

  return (
    <div>
      <div className="page-toolbar">
        <h3 style={{ margin: 0 }}>Cash Drawer &amp; Shifts</h3>
        <span className="spacer" />
        {active ? (
          <>
            <button className="btn" onClick={() => setMoveForm('cash_in')}>+ Cash in</button>
            <button className="btn" onClick={() => setMoveForm('cash_out')}>− Cash out</button>
            <button className="btn danger" onClick={() => setCloseForm(true)}>Close shift</button>
          </>
        ) : (
          <button className="btn primary" onClick={() => setOpenForm(true)}>Open shift</button>
        )}
      </div>

      {active ? (
        <div className="row" style={{ alignItems: 'stretch' }}>
          <div className="card" style={{ flex: 1.2 }}>
            <div className="card-title">
              Current shift {active.shiftNo}
              <span className="chip ok" style={{ marginLeft: 8 }}>OPEN</span>
            </div>
            <div className="kpi-grid" style={{ gridTemplateColumns: 'repeat(2, 1fr)' }}>
              <div className="kpi">
                <div className="label">Opening float</div>
                <div className="value">{fmtMoney(active.openingCash)}</div>
                <div className="sub">
                  {fmtDateTime(active.openedAt)}
                  {active.employeeName ? ` · ${active.employeeName}` : ''}
                </div>
              </div>
              <div className="kpi accent">
                <div className="label">Expected cash in drawer</div>
                <div className="value">{fmtMoney(expected)}</div>
                <div className="sub">
                  {active.movements.length} movements · cash sales {fmtMoney(active.cashSales)}
                </div>
              </div>
            </div>
            <div className="card-title" style={{ marginTop: 14 }}>Drawer movements</div>
            {active.movements.length === 0 ? (
              <EmptyState text="No movements yet — cash sales will appear here automatically." />
            ) : (
              <table className="grid">
                <thead>
                  <tr>
                    <th>Time</th>
                    <th>Movement</th>
                    <th>Reference</th>
                    <th className="num">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {active.movements.map((m) => (
                    <tr key={m.id}>
                      <td>{fmtDateTime(m.createdAt)}</td>
                      <td>{KIND_LABEL[m.kind] ?? m.kind}{m.note ? ` — ${m.note}` : ''}</td>
                      <td className="mono">{m.reference ?? '—'}</td>
                      <td className="num" style={{ fontWeight: 600, color: m.amount >= 0 ? 'var(--ok)' : 'var(--danger)' }}>
                        {m.amount >= 0 ? '+' : '−'}{fmtMoney(Math.abs(m.amount))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
          <div className="card">
            <div className="card-title">Payment totals in this shift</div>
            {active.methodTotals.length === 0 ? (
              <EmptyState text="No invoices in this shift yet." />
            ) : (
              <table className="grid">
                <thead>
                  <tr>
                    <th>Method</th>
                    <th className="num">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {active.methodTotals.map((m) => (
                    <tr key={m.method}>
                      <td className="pay-chip">{m.method}</td>
                      <td className="num">{fmtMoney(m.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <p style={{ fontSize: 12, color: 'var(--ink-soft)', marginTop: 12 }}>
              Expected drawer = opening float + cash sales + cash in − cash out − refunds − expenses − supplier &amp; salary
              payments. Close the shift by counting the physical cash; material differences need an explanation for the audit trail.
            </p>
          </div>
        </div>
      ) : (
        <div className="card">
          <EmptyState text="No shift is open. Open a shift with the opening cash float to start tracking the drawer." />
        </div>
      )}

      <div className="card" style={{ marginTop: 14 }}>
        <div className="card-title">Shift history &amp; reconciliation</div>
        {history.length === 0 ? (
          <EmptyState text="No shifts recorded yet." />
        ) : (
          <table className="grid">
            <thead>
              <tr>
                <th>Shift</th>
                <th>Status</th>
                <th>Employee</th>
                <th className="num">Opening</th>
                <th className="num">Cash sales</th>
                <th className="num">Expected</th>
                <th className="num">Counted</th>
                <th className="num">Difference</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {history.map((s) => (
                <tr key={s.id}>
                  <td className="mono">{s.shiftNo}</td>
                  <td>
                    <span className={`chip ${s.status === 'open' ? 'ok' : 'neutral'}`}>{s.status}</span>
                  </td>
                  <td>{s.employeeName ?? '—'}</td>
                  <td className="num">{fmtMoney(s.openingCash)}</td>
                  <td className="num">{fmtMoney(s.cashSales)}</td>
                  <td className="num">{s.expectedCash === null ? '—' : fmtMoney(s.expectedCash)}</td>
                  <td className="num">{s.countedCash === null ? '—' : fmtMoney(s.countedCash)}</td>
                  <td className="num" style={{ color: s.difference && Math.abs(s.difference) > 0.01 ? 'var(--danger)' : 'inherit' }}>
                    {s.difference === null ? '—' : fmtMoney(s.difference)}
                  </td>
                  <td>
                    <button className="btn small" onClick={() => api.getShift(s.id).then(setDetail).catch((e: Error) => toast(e.message, 'err'))}>
                      Details
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {openForm ? (
        <Modal
          title="Open cash shift"
          onClose={() => setOpenForm(false)}
          footer={
            <>
              <button className="btn" onClick={() => setOpenForm(false)}>Cancel</button>
              <button className="btn primary" onClick={openShiftNow}>Open shift</button>
            </>
          }
        >
          <div className="field">
            <label>Opening cash in drawer (float)</label>
            <input className="input" type="number" min="0" step="0.01" autoFocus value={openingCash} onChange={(e) => setOpeningCash(e.target.value)} placeholder="e.g. 5000" />
          </div>
          <div className="field">
            <label>Attribute shift to employee (optional)</label>
            <select className="select" style={{ width: '100%' }} value={openingEmployee} onChange={(e) => setOpeningEmployee(Number(e.target.value))}>
              <option value={0}>Not attributed</option>
              {employees.map((e) => (
                <option key={e.id} value={e.id}>{e.empCode} — {e.name}</option>
              ))}
            </select>
          </div>
          <div className="field">
            <label>Note (optional)</label>
            <input className="input" value={openingNote} onChange={(e) => setOpeningNote(e.target.value)} placeholder="e.g. Morning shift" />
          </div>
        </Modal>
      ) : null}

      {closeForm && active ? (
        <Modal
          title={`Close shift ${active.shiftNo}`}
          onClose={() => setCloseForm(false)}
          footer={
            <>
              <button className="btn" onClick={() => setCloseForm(false)}>Cancel</button>
              <button className="btn danger" onClick={closeShiftNow}>Confirm closing</button>
            </>
          }
        >
          <div className="kpi-grid" style={{ gridTemplateColumns: 'repeat(2, 1fr)', marginBottom: 12 }}>
            <div className="kpi accent">
              <div className="label">Expected in drawer</div>
              <div className="value">{fmtMoney(expected)}</div>
            </div>
            <div className="kpi">
              <div className="label">Difference</div>
              <div className="value">{fmtMoney((Number(countedCash) || 0) - expected)}</div>
            </div>
          </div>
          <div className="field">
            <label>Counted cash (physical count)</label>
            <input className="input" type="number" min="0" step="0.01" autoFocus value={countedCash} onChange={(e) => setCountedCash(e.target.value)} placeholder="Count the drawer…" />
          </div>
          <div className="field">
            <label>Explanation (required for material differences)</label>
            <input className="input" value={explanation} onChange={(e) => setExplanation(e.target.value)} placeholder="e.g. Gave wrong change once during rush hour" />
          </div>
        </Modal>
      ) : null}

      {moveForm ? (
        <Modal
          title={moveForm === 'cash_in' ? 'Cash added to drawer' : 'Cash removed from drawer'}
          onClose={() => setMoveForm(null)}
          footer={
            <>
              <button className="btn" onClick={() => setMoveForm(null)}>Cancel</button>
              <button className="btn primary" onClick={moveCash}>Record movement</button>
            </>
          }
        >
          <div className="field">
            <label>Amount</label>
            <input className="input" type="number" min="0" step="0.01" autoFocus value={moveAmount} onChange={(e) => setMoveAmount(e.target.value)} />
          </div>
          <div className="field">
            <label>Reference (optional)</label>
            <input className="input" value={moveRef} onChange={(e) => setMoveRef(e.target.value)} placeholder="e.g. bank withdrawal slip no." />
          </div>
          <div className="field">
            <label>Note / reason (required)</label>
            <input className="input" value={moveNote} onChange={(e) => setMoveNote(e.target.value)} placeholder="e.g. Owner working capital" />
          </div>
        </Modal>
      ) : null}

      {detail ? (
        <Modal title={`Shift ${detail.shiftNo}`} onClose={() => setDetail(null)} wide>
          <table className="grid">
            <tbody>
              <tr><td>Opened</td><td>{fmtDateTime(detail.openedAt)}{detail.employeeName ? ` by ${detail.employeeName}` : ''}</td></tr>
              <tr><td>Closed</td><td>{detail.closedAt ? fmtDateTime(detail.closedAt) : '—'}</td></tr>
              <tr><td>Opening float</td><td className="num">{fmtMoney(detail.openingCash)}</td></tr>
              <tr><td>Expected / counted</td><td className="num">{detail.expectedCash === null ? '—' : fmtMoney(detail.expectedCash)} / {detail.countedCash === null ? '—' : fmtMoney(detail.countedCash)}</td></tr>
              <tr><td>Difference</td><td className="num">{detail.difference === null ? '—' : fmtMoney(detail.difference)}</td></tr>
              {detail.explanation ? <tr><td>Explanation</td><td>{detail.explanation}</td></tr> : null}
            </tbody>
          </table>
          <div className="card-title" style={{ marginTop: 12 }}>Movements</div>
          <table className="grid">
            <thead>
              <tr><th>Time</th><th>Movement</th><th className="num">Amount</th></tr>
            </thead>
            <tbody>
              {detail.movements.map((m) => (
                <tr key={m.id}>
                  <td>{fmtDateTime(m.createdAt)}</td>
                  <td>{KIND_LABEL[m.kind] ?? m.kind}{m.note ? ` — ${m.note}` : ''}</td>
                  <td className="num">{m.amount >= 0 ? '+' : '−'}{fmtMoney(Math.abs(m.amount))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Modal>
      ) : null}
    </div>
  )
}
