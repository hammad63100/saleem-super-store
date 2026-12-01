// ─── Expenses (PRD FIN-01) — record, track paid/unpaid, settle ───────────────
import React, { useCallback, useEffect, useState } from 'react'
import { api } from '../lib/api'
import { fmtMoney, todayStr, daysAgoStr } from '../lib/format'
import { Modal, toast, EmptyState } from '../components/ui'
import type { Expense, ExpenseInput } from '../lib/types'

const CATEGORIES = ['Rent', 'Electricity', 'Utilities', 'Salaries', 'Transport', 'Maintenance', 'Supplies', 'Other']

export default function Expenses(): React.ReactElement {
  const [list, setList] = useState<Expense[]>([])
  const [form, setForm] = useState<ExpenseInput | null>(null)
  const [filterCat, setFilterCat] = useState('')
  const [filterStatus, setFilterStatus] = useState('')

  const refresh = useCallback((): void => {
    api
      .expensesList({ from: daysAgoStr(90), to: todayStr(), category: filterCat || undefined, status: filterStatus || undefined })
      .then(setList)
      .catch(() => undefined)
  }, [filterCat, filterStatus])
  useEffect(refresh, [refresh])

  const save = (): void => {
    if (!form) return
    api
      .saveExpense(form)
      .then(() => {
        toast('Expense recorded.', 'ok')
        setForm(null)
        refresh()
      })
      .catch((err: Error) => toast(err.message, 'err'))
  }

  const total = list.reduce((s, e) => s + e.amount, 0)

  return (
    <div>
      <div className="page-toolbar">
        <select className="select" value={filterCat} onChange={(e) => setFilterCat(e.target.value)}>
          <option value="">All categories</option>
          {CATEGORIES.map((c) => (
            <option key={c} value={c}>{c}</option>
          ))}
        </select>
        <select className="select" value={filterStatus} onChange={(e) => setFilterStatus(e.target.value)}>
          <option value="">All statuses</option>
          <option value="paid">Paid</option>
          <option value="unpaid">Unpaid</option>
        </select>
        <span className="spacer" />
        <span style={{ fontWeight: 600 }}>Total: {fmtMoney(total)}</span>
        <button
          className="btn primary"
          onClick={() =>
            setForm({ category: 'Rent', amount: 0, expenseDate: todayStr(), method: 'cash', payee: null, reference: null, description: null, status: 'paid' })
          }
        >
          + New expense
        </button>
      </div>

      <div className="card">
        {list.length === 0 ? (
          <EmptyState text="No expenses in the last 90 days." />
        ) : (
          <table className="grid">
            <thead>
              <tr>
                <th>Date</th>
                <th>Category</th>
                <th>Payee</th>
                <th>Description</th>
                <th>Method</th>
                <th>Status</th>
                <th className="num">Amount</th>
                <th style={{ textAlign: 'right' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {list.map((e) => (
                <tr key={e.id}>
                  <td>{e.expenseDate}</td>
                  <td style={{ fontWeight: 600 }}>{e.category}</td>
                  <td>{e.payee ?? '—'}</td>
                  <td>{e.description ?? '—'}</td>
                  <td>{e.method}</td>
                  <td>
                    <span className={`chip ${e.status === 'paid' ? 'ok' : 'danger'}`}>{e.status}</span>
                  </td>
                  <td className="num">{fmtMoney(e.amount)}</td>
                  <td style={{ textAlign: 'right' }}>
                    {e.status === 'unpaid' ? (
                      <button
                        className="btn small primary"
                        onClick={() =>
                          api.payExpense(e.id, 'cash').then(() => { toast('Expense settled in cash.', 'ok'); refresh() }).catch((err: Error) => toast(err.message, 'err'))
                        }
                      >
                        Pay (cash)
                      </button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {form ? (
        <Modal
          title="New expense"
          onClose={() => setForm(null)}
          footer={
            <>
              <button className="btn" onClick={() => setForm(null)}>Cancel</button>
              <button className="btn primary" onClick={save} disabled={!(form.amount > 0)}>Record expense</button>
            </>
          }
        >
          <div className="field-row">
            <div className="field">
              <label>Category *</label>
              <select className="select" style={{ width: '100%' }} value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </div>
            <div className="field">
              <label>Amount (PKR) *</label>
              <input className="input" type="number" min="0" step="0.01" autoFocus value={form.amount || ''} onChange={(e) => setForm({ ...form, amount: Number(e.target.value) || 0 })} />
            </div>
          </div>
          <div className="field-row">
            <div className="field">
              <label>Date *</label>
              <input className="input" type="date" value={form.expenseDate} onChange={(e) => setForm({ ...form, expenseDate: e.target.value })} />
            </div>
            <div className="field">
              <label>Payment</label>
              <select className="select" style={{ width: '100%' }} value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value as 'paid' | 'unpaid' })}>
                <option value="paid">Paid now</option>
                <option value="unpaid">Unpaid (payable)</option>
              </select>
            </div>
          </div>
          {form.status === 'paid' ? (
            <div className="field">
              <label>Paid by</label>
              <select className="select" style={{ width: '100%' }} value={form.method} onChange={(e) => setForm({ ...form, method: e.target.value as 'cash' | 'card' | 'bank' | 'wallet' })}>
                <option value="cash">Cash</option>
                <option value="card">Card</option>
                <option value="bank">Bank transfer</option>
                <option value="wallet">Wallet</option>
              </select>
            </div>
          ) : null}
          <div className="field-row">
            <div className="field">
              <label>Payee</label>
              <input className="input" value={form.payee ?? ''} onChange={(e) => setForm({ ...form, payee: e.target.value || null })} placeholder="e.g. K-Electric" />
            </div>
            <div className="field">
              <label>Reference</label>
              <input className="input" value={form.reference ?? ''} onChange={(e) => setForm({ ...form, reference: e.target.value || null })} />
            </div>
          </div>
          <div className="field">
            <label>Description</label>
            <input className="input" value={form.description ?? ''} onChange={(e) => setForm({ ...form, description: e.target.value || null })} />
          </div>
          <p style={{ fontSize: 12, color: 'var(--ink-soft)' }}>
            Expenses post to their category account in the ledger. Unpaid expenses raise a payable you can settle later.
          </p>
        </Modal>
      ) : null}
    </div>
  )
}
