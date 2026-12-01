// ─── Reports catalogue (PRD REP-01..REP-03, §7.1) ───────────────────────────
// 28 reports across Sales / Inventory / Purchases / Customers / Finance /
// Employees, with date ranges and CSV export. Totals reconcile to the ledger.
import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { api } from '../lib/api'
import { fmtMoney, daysAgoStr, todayStr } from '../lib/format'
import { toast, EmptyState } from '../components/ui'

interface ReportMeta { id: string; title: string; group: string; dateRange: boolean }
interface ReportResult {
  id: string
  title: string
  columns: string[]
  rows: (string | number)[][]
  totals: { label: string; value: string | number }[]
}

export default function Reports(): React.ReactElement {
  const [catalogue, setCatalogue] = useState<ReportMeta[]>([])
  const [selected, setSelected] = useState('sales-by-day')
  const [from, setFrom] = useState(daysAgoStr(29))
  const [to, setTo] = useState(todayStr())
  const [result, setResult] = useState<ReportResult | null>(null)
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    api.reportsList().then(setCatalogue).catch(() => undefined)
  }, [])

  const run = useCallback((): void => {
    const meta = catalogue.find((r) => r.id === selected)
    const params = meta?.dateRange ? { from, to } : {}
    setLoading(true)
    api
      .runReport(selected, params.from, params.to)
      .then(setResult)
      .catch((err: Error) => { setResult(null); toast(err.message, 'err') })
      .finally(() => setLoading(false))
  }, [selected, from, to, catalogue])

  useEffect(() => {
    if (catalogue.length) run()
  }, [run, catalogue])

  const groups = useMemo(() => {
    const g = new Map<string, ReportMeta[]>()
    for (const r of catalogue) {
      g.set(r.group, [...(g.get(r.group) ?? []), r])
    }
    return [...g.entries()]
  }, [catalogue])

  const meta = catalogue.find((r) => r.id === selected)

  const exportCsv = (): void => {
    api
      .exportReportCsv(selected, meta?.dateRange ? from : undefined, meta?.dateRange ? to : undefined)
      .then((r) => (r.saved ? toast(`CSV saved to ${r.path}`, 'ok') : toast('Export cancelled.', 'info')))
      .catch((err: Error) => toast(err.message, 'err'))
  }

  return (
    <div>
      <div className="page-toolbar">
        <select className="select" style={{ minWidth: 280 }} value={selected} onChange={(e) => setSelected(e.target.value)}>
          {groups.map(([group, reports]) => (
            <optgroup key={group} label={group}>
              {reports.map((r) => (
                <option key={r.id} value={r.id}>{r.title}</option>
              ))}
            </optgroup>
          ))}
        </select>
        {meta?.dateRange ? (
          <>
            <input className="input" style={{ width: 150 }} type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
            <span style={{ color: 'var(--ink-faint)' }}>→</span>
            <input className="input" style={{ width: 150 }} type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </>
        ) : null}
        <button className="btn" onClick={run} disabled={loading}>⟳ Run</button>
        <span className="spacer" />
        <button className="btn primary" onClick={exportCsv} disabled={!result}>⤓ Export CSV</button>
      </div>

      {result ? (
        <div className="card">
          <div className="card-title">{result.title}</div>
          {result.rows.length === 0 ? (
            <EmptyState text="No data for this report and range." />
          ) : (
            <div className="report-scroll">
              <table className="grid">
                <thead>
                  <tr>
                    {result.columns.map((c, i) => (
                      <th key={i} className={i > 0 ? 'num' : ''}>{c}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {result.rows.map((row, i) => (
                    <tr key={i}>
                      {row.map((cell, j) => (
                        <td key={j} className={j > 0 ? 'num' : ''}>
                          {typeof cell === 'number' ? fmtMoney(cell) : String(cell)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {result.totals.length ? (
            <div className="report-totals">
              {result.totals.map((t) => (
                <span key={t.label} className="pay-chip">
                  {t.label}: <b>{typeof t.value === 'number' ? fmtMoney(t.value) : t.value}</b>
                </span>
              ))}
            </div>
          ) : null}
        </div>
      ) : (
        <div className="card">
          <EmptyState text={loading ? 'Running report…' : 'Pick a report and press Run.'} />
        </div>
      )}
    </div>
  )
}
