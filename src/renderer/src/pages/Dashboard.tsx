// ─── Owner dashboard (PRD DASH-01..DASH-03) ─────────────────────────────────
// KPI cards (sales, profit, expenses, cash/bank, stock, AR/AP), a 14-day
// sales & profit trend, expense breakdown, payment mix, top products and
// recent invoices with drill-down navigation. Range: day/week/month/year.
import React, { useCallback, useEffect, useState } from 'react'
import { api } from '../lib/api'
import { fmtMoney, fmtDateTime } from '../lib/format'
import type { DashboardSummary } from '../lib/types'
import type { Page } from '../App'

const RANGES: { id: string; label: string }[] = [
  { id: 'today', label: 'Today' },
  { id: 'week', label: '7 days' },
  { id: 'month', label: 'This month' },
  { id: 'year', label: 'This year' }
]

export default function Dashboard(props: { onNavigate: (p: Page) => void }): React.ReactElement {
  const [summary, setSummary] = useState<DashboardSummary | null>(null)
  const [range, setRange] = useState('month')

  const load = useCallback((r: string): void => {
    api.dashboard(r).then(setSummary).catch(() => undefined)
  }, [])

  useEffect(() => load(range), [load, range])

  if (!summary) return <div className="empty">Loading the numbers…</div>

  const maxTrend = Math.max(1, ...summary.salesTrend.map((t) => Math.max(t.sales, t.profit)))

  return (
    <div>
      <div className="page-toolbar">
        <div className="tabs" style={{ marginBottom: 0 }}>
          {RANGES.map((r) => (
            <button key={r.id} className={range === r.id ? 'tab active' : 'tab'} onClick={() => setRange(r.id)}>
              {r.label}
            </button>
          ))}
        </div>
        <span className="spacer" />
        <span style={{ fontSize: 12, color: 'var(--ink-faint)' }}>
          {summary.from} → {summary.to} · refreshed {fmtDateTime(summary.generatedAt)}
        </span>
        <button className="btn small" onClick={() => load(range)}>
          ⟳ Refresh
        </button>
      </div>

      <div className="kpi-grid">
        <div className="kpi accent">
          <div className="label">Sales ({range === 'today' ? 'today' : 'period'})</div>
          <div className="value">{fmtMoney(summary.salesTotal)}</div>
          <div className="sub">
            {summary.invoiceCount} invoices · avg {fmtMoney(summary.avgInvoice)}
          </div>
        </div>
        <div className="kpi">
          <div className="label">Gross profit</div>
          <div className="value">{fmtMoney(summary.grossProfit)}</div>
          <div className="sub">
            COGS {fmtMoney(summary.cogs)}
            {summary.grossMarginPct !== null ? ` · margin ${summary.grossMarginPct.toFixed(1)}%` : ''}
          </div>
        </div>
        <div className="kpi">
          <div className="label">Net profit / loss</div>
          <div className={`value ${summary.netProfit < 0 ? 'neg' : ''}`}>
            {summary.netProfit < 0 ? '−' : ''}
            {fmtMoney(Math.abs(summary.netProfit))}
          </div>
          <div className="sub">after {fmtMoney(summary.expensesTotal)} expenses</div>
        </div>
        <div className="kpi">
          <div className="label">Cash in drawer / bank</div>
          <div className="value">
            {fmtMoney(summary.cashBalance)} / {fmtMoney(summary.bankBalance)}
          </div>
          <div className="sub">Cash sales today {fmtMoney(summary.todayCashIn)}</div>
        </div>
        <div className="kpi">
          <div className="label">Stock value (at cost)</div>
          <div className="value">{fmtMoney(summary.stockValue)}</div>
          <div className="sub">
            {summary.lowStockCount} low/out · {summary.expiredCount} expired batches
          </div>
        </div>
        <div className="kpi">
          <div className="label">Receivable / Payable</div>
          <div className="value">
            {fmtMoney(summary.receivables)} / {fmtMoney(summary.payables)}
          </div>
          <div className="sub">customer credit / supplier dues</div>
        </div>
      </div>

      <div className="card" style={{ marginTop: 14 }}>
        <div className="card-title">
          Sales &amp; profit — last {summary.salesTrend.length} days
          <span className="spacer" />
          <span style={{ fontSize: 11.5, color: 'var(--ink-faint)' }}>■ sales ■ gross profit</span>
        </div>
        <div className="trend-chart">
          {summary.salesTrend.map((t) => (
            <div className="trend-col" key={t.day} title={`${t.day}: sales ${fmtMoney(t.sales)}, profit ${fmtMoney(t.profit)}`}>
              <div className="trend-bars">
                <div className="trend-bar sales" style={{ height: `${Math.max(2, (t.sales / maxTrend) * 100)}%` }} />
                <div className="trend-bar profit" style={{ height: `${Math.max(1, (t.profit / maxTrend) * 100)}%` }} />
              </div>
              <div className="trend-label">{t.day}</div>
            </div>
          ))}
        </div>
      </div>

      <div className="row" style={{ marginTop: 14, alignItems: 'stretch' }}>
        <div className="card">
          <div className="card-title">
            Recent invoices
            <span className="spacer" />
            <button className="btn small ghost" onClick={() => props.onNavigate('sales')}>
              View all →
            </button>
          </div>
          {summary.recentSales.length === 0 ? (
            <div className="empty">No invoices yet — make your first sale in the Point of Sale screen.</div>
          ) : (
            <table className="grid">
              <thead>
                <tr>
                  <th>Invoice</th>
                  <th>Customer</th>
                  <th className="num">Total</th>
                </tr>
              </thead>
              <tbody>
                {summary.recentSales.map((s) => (
                  <tr key={s.id} className="row-click" onClick={() => props.onNavigate('sales')}>
                    <td className="mono">{s.invoiceNo}</td>
                    <td>
                      {s.customerName ?? 'Walk-in'}{' '}
                      {s.returnedTotal > 0 ? <span className="chip warn">returned {fmtMoney(s.returnedTotal)}</span> : null}
                    </td>
                    <td className="num" style={{ fontWeight: 600 }}>
                      {fmtMoney(s.total)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {summary.heldCartCount > 0 ? (
            <div style={{ marginTop: 12 }}>
              <span className="chip info">{summary.heldCartCount} held cart(s) waiting in POS</span>
            </div>
          ) : null}
        </div>
        <div className="card">
          <div className="card-title">
            Best sellers
            <span className="spacer" />
            <button className="btn small ghost" onClick={() => props.onNavigate('pos')}>
              New sale →
            </button>
          </div>
          {summary.topProducts.length === 0 ? (
            <div className="empty">Nothing sold in this range.</div>
          ) : (
            <table className="grid">
              <thead>
                <tr>
                  <th>Product</th>
                  <th className="num">Qty</th>
                  <th className="num">Amount</th>
                </tr>
              </thead>
              <tbody>
                {summary.topProducts.map((p) => (
                  <tr key={p.name}>
                    <td>{p.name}</td>
                    <td className="num">{p.qty}</td>
                    <td className="num">{fmtMoney(p.total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
        <div className="card">
          <div className="card-title">Expenses by category</div>
          {summary.expenseBreakdown.length === 0 ? (
            <div className="empty">No expenses recorded in this range.</div>
          ) : (
            <table className="grid">
              <thead>
                <tr>
                  <th>Category</th>
                  <th className="num">Amount</th>
                </tr>
              </thead>
              <tbody>
                {summary.expenseBreakdown.map((e) => (
                  <tr key={e.category}>
                    <td>{e.category}</td>
                    <td className="num">{fmtMoney(e.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <div className="card-title" style={{ marginTop: 16 }}>
            Payment mix
          </div>
          {summary.paymentMix.length === 0 ? (
            <div className="empty">No payments in this range.</div>
          ) : (
            <div className="pay-box">
              {summary.paymentMix.map((m) => (
                <div className="trow" key={m.method}>
                  <span className="pay-chip">{m.method}</span>
                  <span style={{ fontWeight: 600 }}>{fmtMoney(m.amount)}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
