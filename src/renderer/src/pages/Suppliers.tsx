// ─── Suppliers: profiles, payables, ledger, ageing & statements (PRD §4.2) ──
import React, { useCallback, useEffect, useState } from 'react'
import { api } from '../lib/api'
import { fmtMoney } from '../lib/format'
import { Modal, toast, EmptyState } from '../components/ui'
import type { SupplierFull, SupplierInput, SupplierLedger, GoodsReceipt } from '../lib/types'

const emptyForm: SupplierInput = {
  name: '',
  contactPerson: null,
  phone: null,
  email: null,
  address: null,
  paymentTerms: null,
  openingPayable: 0,
  creditLimit: null,
  notes: null,
  isActive: true
}

export default function Suppliers(): React.ReactElement {
  const [list, setList] = useState<SupplierFull[]>([])
  const [q, setQ] = useState('')
  const [form, setForm] = useState<SupplierInput | null>(null)
  const [ledger, setLedger] = useState<SupplierLedger | null>(null)
  const [pay, setPay] = useState<SupplierFull | null>(null)
  const [payAmount, setPayAmount] = useState('')
  const [payMethod, setPayMethod] = useState('cash')
  const [payRef, setPayRef] = useState('')
  const [payGrn, setPayGrn] = useState(0)
  const [payNote, setPayNote] = useState('')
  const [grns, setGrns] = useState<GoodsReceipt[]>([])
  const [statement, setStatement] = useState<{ name: string; text: string } | null>(null)

  const refresh = useCallback((): void => {
    api.suppliersFull(q).then(setList).catch(() => undefined)
  }, [q])
  useEffect(refresh, [refresh])

  const save = (): void => {
    if (!form) return
    api
      .saveSupplierFull(form)
      .then(() => {
        toast(form.id ? 'Supplier updated.' : 'Supplier created.', 'ok')
        setForm(null)
        refresh()
      })
      .catch((err: Error) => toast(err.message, 'err'))
  }

  const openPay = (s: SupplierFull): void => {
    setPay(s)
    setPayAmount('')
    setPayMethod('cash')
    setPayRef('')
    setPayGrn(0)
    setPayNote('')
    api
      .grnList({ supplierId: s.id, unpaidOnly: true })
      .then(setGrns)
      .catch(() => setGrns([]))
  }

  const doPay = (): void => {
    if (!pay) return
    api
      .paySupplier({
        supplierId: pay.id,
        grnId: payGrn || null,
        amount: Number(payAmount) || 0,
        method: payMethod as 'cash' | 'card' | 'bank' | 'wallet',
        reference: payRef.trim() || null,
        note: payNote.trim() || null
      })
      .then(() => {
        toast('Supplier payment recorded.', 'ok')
        setPay(null)
        refresh()
      })
      .catch((err: Error) => toast(err.message, 'err'))
  }

  return (
    <div>
      <div className="page-toolbar">
        <input className="input" style={{ width: 260 }} placeholder="Search suppliers…" value={q} onChange={(e) => setQ(e.target.value)} />
        <span className="spacer" />
        <button className="btn primary" onClick={() => setForm({ ...emptyForm })}>+ New supplier</button>
      </div>

      <div className="card">
        {list.length === 0 ? (
          <EmptyState text="No suppliers yet." />
        ) : (
          <table className="grid">
            <thead>
              <tr>
                <th>Name</th>
                <th>Contact</th>
                <th>Phone</th>
                <th>Terms</th>
                <th className="num">Payable balance</th>
                <th style={{ textAlign: 'right' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {list.map((s) => (
                <tr key={s.id}>
                  <td style={{ fontWeight: 600 }}>{s.name}</td>
                  <td>{s.contactPerson ?? '—'}</td>
                  <td>{s.phone ?? '—'}</td>
                  <td>{s.paymentTerms ?? '—'}</td>
                  <td className="num" style={{ fontWeight: 600, color: s.payableBalance > 0 ? 'var(--danger)' : 'inherit' }}>
                    {fmtMoney(s.payableBalance)}
                  </td>
                  <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                    <button className="btn small" onClick={() => api.supplierLedger(s.id).then(setLedger).catch((e: Error) => toast(e.message, 'err'))}>
                      Ledger
                    </button>{' '}
                    <button className="btn small primary" onClick={() => openPay(s)} disabled={s.payableBalance <= 0}>
                      Pay
                    </button>{' '}
                    <button className="btn small" onClick={() => api.supplierStatement(s.id).then((text) => setStatement({ name: s.name, text })).catch((e: Error) => toast(e.message, 'err'))}>
                      Statement
                    </button>{' '}
                    <button
                      className="btn small ghost"
                      onClick={() =>
                        setForm({
                          id: s.id,
                          name: s.name,
                          contactPerson: s.contactPerson,
                          phone: s.phone,
                          email: s.email,
                          address: s.address,
                          paymentTerms: s.paymentTerms,
                          openingPayable: s.openingPayable,
                          creditLimit: s.creditLimit,
                          notes: s.notes,
                          isActive: s.isActive === 1
                        })
                      }
                    >
                      Edit
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {form ? (
        <Modal
          title={form.id ? 'Edit supplier' : 'New supplier'}
          onClose={() => setForm(null)}
          footer={
            <>
              <button className="btn" onClick={() => setForm(null)}>Cancel</button>
              <button className="btn primary" onClick={save} disabled={!form.name.trim()}>Save</button>
            </>
          }
        >
          <div className="field">
            <label>Company / name *</label>
            <input className="input" autoFocus value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </div>
          <div className="field-row">
            <div className="field">
              <label>Contact person</label>
              <input className="input" value={form.contactPerson ?? ''} onChange={(e) => setForm({ ...form, contactPerson: e.target.value || null })} />
            </div>
            <div className="field">
              <label>Phone</label>
              <input className="input" value={form.phone ?? ''} onChange={(e) => setForm({ ...form, phone: e.target.value || null })} />
            </div>
          </div>
          <div className="field-row">
            <div className="field">
              <label>Email</label>
              <input className="input" value={form.email ?? ''} onChange={(e) => setForm({ ...form, email: e.target.value || null })} />
            </div>
            <div className="field">
              <label>Payment terms</label>
              <input className="input" value={form.paymentTerms ?? ''} onChange={(e) => setForm({ ...form, paymentTerms: e.target.value || null })} placeholder="e.g. Net 15 days" />
            </div>
          </div>
          {!form.id ? (
            <div className="field">
              <label>Opening payable (already owed)</label>
              <input className="input" type="number" step="0.01" value={form.openingPayable} onChange={(e) => setForm({ ...form, openingPayable: Number(e.target.value) || 0 })} />
            </div>
          ) : null}
          <div className="field">
            <label>Address</label>
            <input className="input" value={form.address ?? ''} onChange={(e) => setForm({ ...form, address: e.target.value || null })} />
          </div>
          <div className="field">
            <label>Notes</label>
            <input className="input" value={form.notes ?? ''} onChange={(e) => setForm({ ...form, notes: e.target.value || null })} />
          </div>
        </Modal>
      ) : null}

      {ledger ? (
        <Modal title={`Supplier ledger — ${ledger.supplier.name}`} onClose={() => setLedger(null)} wide>
          <div className="kpi-grid" style={{ gridTemplateColumns: 'repeat(2, 1fr)', marginBottom: 12 }}>
            <div className="kpi">
              <div className="label">Opening payable</div>
              <div className="value">{fmtMoney(ledger.openingPayable)}</div>
            </div>
            <div className="kpi accent">
              <div className="label">Outstanding payable</div>
              <div className="value">{fmtMoney(ledger.closingBalance)}</div>
            </div>
          </div>
          <table className="grid">
            <thead>
              <tr>
                <th>Date</th>
                <th>Kind</th>
                <th>Detail</th>
                <th className="num">Debit</th>
                <th className="num">Credit</th>
                <th className="num">Balance</th>
                <th>Due</th>
              </tr>
            </thead>
            <tbody>
              {ledger.lines.map((l, i) => (
                <tr key={i}>
                  <td>{(l.date || '').slice(0, 10) || '—'}</td>
                  <td>{l.kind}</td>
                  <td>{l.detail} <span className="mono" style={{ color: 'var(--ink-faint)' }}>{l.reference}</span></td>
                  <td className="num">{l.debit ? fmtMoney(l.debit) : '—'}</td>
                  <td className="num">{l.credit ? fmtMoney(l.credit) : '—'}</td>
                  <td className="num" style={{ fontWeight: 600 }}>{fmtMoney(l.balance)}</td>
                  <td>{l.dueDate ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="card-title" style={{ marginTop: 14 }}>Ageing by due date</div>
          <table className="grid">
            <thead><tr><th>Bucket</th><th className="num">Amount</th></tr></thead>
            <tbody>
              {ledger.ageing.map((b) => (
                <tr key={b.bucket}><td>{b.bucket}</td><td className="num">{fmtMoney(b.amount)}</td></tr>
              ))}
            </tbody>
          </table>
        </Modal>
      ) : null}

      {pay ? (
        <Modal
          title={`Pay supplier — ${pay.name}`}
          onClose={() => setPay(null)}
          footer={
            <>
              <button className="btn" onClick={() => setPay(null)}>Cancel</button>
              <button className="btn primary" onClick={doPay} disabled={!(Number(payAmount) > 0)}>Record payment</button>
            </>
          }
        >
          <p style={{ marginTop: 0, fontSize: 13.5 }}>
            Total payable: <b>{fmtMoney(pay.payableBalance)}</b>. Link the payment to an unpaid invoice or leave it on account.
          </p>
          <div className="field">
            <label>Against invoice (optional)</label>
            <select className="select" style={{ width: '100%' }} value={payGrn} onChange={(e) => setPayGrn(Number(e.target.value))}>
              <option value={0}>On account (no specific invoice)</option>
              {grns.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.grnNo} / {g.supplierInvoiceNo} — outstanding {fmtMoney(g.outstanding)}
                </option>
              ))}
            </select>
          </div>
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
          <div className="field-row">
            <div className="field">
              <label>Reference (optional)</label>
              <input className="input" value={payRef} onChange={(e) => setPayRef(e.target.value)} />
            </div>
            <div className="field">
              <label>Note (optional)</label>
              <input className="input" value={payNote} onChange={(e) => setPayNote(e.target.value)} />
            </div>
          </div>
        </Modal>
      ) : null}

      {statement ? (
        <Modal title={`Statement — ${statement.name}`} onClose={() => setStatement(null)} wide>
          <pre className="statement-pre">{statement.text}</pre>
        </Modal>
      ) : null}
    </div>
  )
}
