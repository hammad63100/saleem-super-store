// ─── Customers: profiles, credit, collections & statements (PRD CRM-01..03) ─
import React, { useCallback, useEffect, useState } from 'react'
import { api } from '../lib/api'
import { fmtMoney } from '../lib/format'
import { Modal, toast, EmptyState } from '../components/ui'
import type { Customer, CustomerInput, CustomerLedger } from '../lib/types'

const emptyForm: CustomerInput = {
  name: '',
  phone: null,
  address: null,
  openingBalance: 0,
  creditLimit: 0,
  notes: null,
  isActive: true
}

export default function Customers(): React.ReactElement {
  const [list, setList] = useState<Customer[]>([])
  const [q, setQ] = useState('')
  const [form, setForm] = useState<CustomerInput | null>(null)
  const [ledger, setLedger] = useState<CustomerLedger | null>(null)
  const [collect, setCollect] = useState<Customer | null>(null)
  const [collectAmount, setCollectAmount] = useState('')
  const [collectMethod, setCollectMethod] = useState('cash')
  const [collectRef, setCollectRef] = useState('')
  const [collectNote, setCollectNote] = useState('')
  const [statement, setStatement] = useState<{ name: string; text: string } | null>(null)

  const refresh = useCallback((): void => {
    api.customersList(q).then(setList).catch(() => undefined)
  }, [q])
  useEffect(refresh, [refresh])

  const save = (): void => {
    if (!form) return
    api
      .saveCustomer(form)
      .then(() => {
        toast(form.id ? 'Customer updated.' : 'Customer created.', 'ok')
        setForm(null)
        refresh()
      })
      .catch((err: Error) => toast(err.message, 'err'))
  }

  const doCollect = (): void => {
    if (!collect) return
    api
      .collectFromCustomer({
        customerId: collect.id,
        saleId: null,
        amount: Number(collectAmount) || 0,
        method: collectMethod as 'cash' | 'card' | 'bank' | 'wallet',
        reference: collectRef.trim() || null,
        note: collectNote.trim() || null
      })
      .then(() => {
        toast('Collection recorded.', 'ok')
        setCollect(null)
        setCollectAmount('')
        setCollectMethod('cash')
        setCollectRef('')
        setCollectNote('')
        refresh()
      })
      .catch((err: Error) => toast(err.message, 'err'))
  }

  return (
    <div>
      <div className="page-toolbar">
        <input className="input" style={{ width: 260 }} placeholder="Search customers…" value={q} onChange={(e) => setQ(e.target.value)} />
        <span className="spacer" />
        <button className="btn primary" onClick={() => setForm({ ...emptyForm })}>+ New customer</button>
      </div>

      <div className="card">
        {list.length === 0 ? (
          <EmptyState text="No customers yet. Credit sales require an identified customer — create one here." />
        ) : (
          <table className="grid">
            <thead>
              <tr>
                <th>Code</th>
                <th>Name</th>
                <th>Phone</th>
                <th className="num">Balance (AR)</th>
                <th className="num">Credit limit</th>
                <th>Status</th>
                <th style={{ textAlign: 'right' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {list.map((c) => (
                <tr key={c.id}>
                  <td className="mono">{c.code}</td>
                  <td style={{ fontWeight: 600 }}>{c.name}</td>
                  <td>{c.phone ?? '—'}</td>
                  <td className="num" style={{ fontWeight: 600, color: c.balance > 0 ? 'var(--danger)' : 'inherit' }}>
                    {fmtMoney(c.balance)}
                  </td>
                  <td className="num">{c.creditLimit === null ? 'No limit' : fmtMoney(c.creditLimit)}</td>
                  <td>
                    <span className={`chip ${c.isActive ? 'ok' : 'neutral'}`}>{c.isActive ? 'active' : 'inactive'}</span>
                  </td>
                  <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                    <button className="btn small" onClick={() => api.customerLedger(c.id).then(setLedger).catch((e: Error) => toast(e.message, 'err'))}>
                      Ledger
                    </button>{' '}
                    <button className="btn small primary" onClick={() => setCollect(c)} disabled={c.balance <= 0}>
                      Collect
                    </button>{' '}
                    <button
                      className="btn small"
                      onClick={() => api.customerStatement(c.id).then((text) => setStatement({ name: c.name, text })).catch((e: Error) => toast(e.message, 'err'))}
                    >
                      Statement
                    </button>{' '}
                    <button
                      className="btn small ghost"
                      onClick={() =>
                        setForm({
                          id: c.id,
                          name: c.name,
                          phone: c.phone,
                          address: c.address,
                          openingBalance: c.openingBalance,
                          creditLimit: c.creditLimit,
                          notes: c.notes,
                          isActive: c.isActive === 1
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
          title={form.id ? `Edit customer` : 'New customer'}
          onClose={() => setForm(null)}
          footer={
            <>
              <button className="btn" onClick={() => setForm(null)}>Cancel</button>
              <button className="btn primary" onClick={save} disabled={!form.name.trim()}>Save</button>
            </>
          }
        >
          <div className="field">
            <label>Name *</label>
            <input className="input" autoFocus value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </div>
          <div className="field-row">
            <div className="field">
              <label>Phone</label>
              <input className="input" value={form.phone ?? ''} onChange={(e) => setForm({ ...form, phone: e.target.value || null })} />
            </div>
            <div className="field">
              <label>Address</label>
              <input className="input" value={form.address ?? ''} onChange={(e) => setForm({ ...form, address: e.target.value || null })} />
            </div>
          </div>
          {!form.id ? (
            <div className="field-row">
              <div className="field">
                <label>Opening balance (already owed)</label>
                <input className="input" type="number" step="0.01" value={form.openingBalance} onChange={(e) => setForm({ ...form, openingBalance: Number(e.target.value) || 0 })} />
              </div>
              <div className="field">
                <label>Credit limit (0 = no credit, blank = no limit)</label>
                <input
                  className="input"
                  type="number"
                  step="0.01"
                  value={form.creditLimit ?? ''}
                  onChange={(e) => setForm({ ...form, creditLimit: e.target.value === '' ? null : Number(e.target.value) })}
                />
              </div>
            </div>
          ) : (
            <div className="field">
              <label>Credit limit (0 = no credit, blank = no limit)</label>
              <input
                className="input"
                type="number"
                step="0.01"
                value={form.creditLimit ?? ''}
                onChange={(e) => setForm({ ...form, creditLimit: e.target.value === '' ? null : Number(e.target.value) })}
              />
            </div>
          )}
          <div className="field">
            <label>Notes</label>
            <input className="input" value={form.notes ?? ''} onChange={(e) => setForm({ ...form, notes: e.target.value || null })} />
          </div>
          <div className="field">
            <label>
              <input type="checkbox" checked={form.isActive} onChange={(e) => setForm({ ...form, isActive: e.target.checked })} /> Active customer
            </label>
          </div>
        </Modal>
      ) : null}

      {ledger ? (
        <Modal title={`Customer ledger — ${ledger.customer.name} (${ledger.customer.code})`} onClose={() => setLedger(null)} wide>
          <div className="kpi-grid" style={{ gridTemplateColumns: 'repeat(3, 1fr)', marginBottom: 12 }}>
            <div className="kpi">
              <div className="label">Opening balance</div>
              <div className="value">{fmtMoney(ledger.openingBalance)}</div>
            </div>
            <div className="kpi accent">
              <div className="label">Outstanding</div>
              <div className="value">{fmtMoney(ledger.closingBalance)}</div>
            </div>
            <div className="kpi">
              <div className="label">Credit limit</div>
              <div className="value">{ledger.customer.creditLimit === null ? 'No limit' : fmtMoney(ledger.customer.creditLimit)}</div>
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
                <th>Due date</th>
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
            <thead>
              <tr><th>Bucket</th><th className="num">Amount</th></tr>
            </thead>
            <tbody>
              {ledger.ageing.map((b) => (
                <tr key={b.bucket}>
                  <td>{b.bucket}</td>
                  <td className="num">{fmtMoney(b.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Modal>
      ) : null}

      {collect ? (
        <Modal
          title={`Collect payment — ${collect.name}`}
          onClose={() => setCollect(null)}
          footer={
            <>
              <button className="btn" onClick={() => setCollect(null)}>Cancel</button>
              <button className="btn primary" onClick={doCollect} disabled={!(Number(collectAmount) > 0)}>
                Record collection
              </button>
            </>
          }
        >
          <p style={{ marginTop: 0, fontSize: 13.5 }}>
            Outstanding balance: <b>{fmtMoney(collect.balance)}</b>. Partial payments are allowed — the balance reduces once.
          </p>
          <div className="field">
            <label>Amount received</label>
            <input className="input" type="number" min="0" step="0.01" autoFocus value={collectAmount} onChange={(e) => setCollectAmount(e.target.value)} />
          </div>
          <div className="field-row">
            <div className="field">
              <label>Method</label>
              <select className="select" style={{ width: '100%' }} value={collectMethod} onChange={(e) => setCollectMethod(e.target.value)}>
                <option value="cash">Cash</option>
                <option value="card">Card</option>
                <option value="bank">Bank transfer</option>
                <option value="wallet">Wallet</option>
              </select>
            </div>
            <div className="field">
              <label>Reference (optional)</label>
              <input className="input" value={collectRef} onChange={(e) => setCollectRef(e.target.value)} />
            </div>
          </div>
          <div className="field">
            <label>Note (optional)</label>
            <input className="input" value={collectNote} onChange={(e) => setCollectNote(e.target.value)} />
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
