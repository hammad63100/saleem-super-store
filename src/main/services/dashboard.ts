// ─── Owner dashboard (PRD DASH-01..DASH-03, §6.3) ────────────────────────────
// KPIs (sales, invoices, gross/net profit, expenses, COGS, cash/bank, stock
// value, receivables, payables, low/expired stock), trends & breakdowns for a
// day/week/month/year/custom range, plus drill-down links to source records.
// Financial figures reconcile to the double-entry ledger (FIN-02).
import { getDb, round2 } from '../db/connection'
import { listSales } from './pos'
import { getProfitAndLoss, expensesByCategory } from './finance'
import { accountBalance, ACC, CASH_ACCOUNTS } from './ledger'
import { receivablesAgeing } from './customers'
import { payablesAgeing } from './purchasing'
import { getValuation } from './inventory'
import type { DashboardSummary } from '../../shared/types'

export type DashboardRange = 'today' | 'week' | 'month' | 'year' | 'custom'

function boundsFor(range: string, from?: string, to?: string): { from: string; to: string } {
  const now = new Date()
  const today = now.toISOString().slice(0, 10)
  switch (range) {
    case 'today':
      return { from: today, to: today }
    case 'week': {
      const d = new Date(now.getTime() - 6 * 86_400_000)
      return { from: d.toISOString().slice(0, 10), to: today }
    }
    case 'year':
      return { from: today.slice(0, 4) + '-01-01', to: today }
    case 'custom':
      return {
        from: from || new Date(now.getTime() - 29 * 86_400_000).toISOString().slice(0, 10),
        to: to || today
      }
    default:
      return { from: today.slice(0, 8) + '01', to: today } // month
  }
}

export function getDashboardSummary(
  range: DashboardRange | string = 'month',
  customFrom?: string,
  customTo?: string
): DashboardSummary {
  const db = getDb()
  const { from, to } = boundsFor(range, customFrom, customTo)
  const fromTs = from + 'T00:00:00Z'
  const toTs = to + 'T23:59:59Z'
  const today = new Date().toISOString().slice(0, 10)

  // ── Sales KPIs ──
  const salesRow = db
    .prepare(
      `SELECT COUNT(*) AS c, COALESCE(SUM(total), 0) AS gross, COALESCE(SUM(tax_total), 0) AS tax,
              COALESCE(SUM(returned_total), 0) AS returned, COALESCE(SUM(discount_total), 0) AS discounts
       FROM sales WHERE status = 'completed' AND created_at BETWEEN ? AND ?`
    )
    .get(fromTs, toTs) as { c: number; gross: number; tax: number; returned: number; discounts: number }

  // ── Ledger KPIs (reconcile to journal) ──
  const pl = getProfitAndLoss(from, to)
  const cashBalance = round2(accountBalance(ACC.CASH))
  const bankBalance = round2(accountBalance(ACC.BANK))
  const receivables = round2(receivablesAgeing().reduce((s, r) => s + r.total, 0))
  const payables = round2(payablesAgeing().reduce((s, r) => s + r.total, 0))

  const valuation = getValuation()

  const lowStockRow = db
    .prepare(
      `SELECT COUNT(*) AS c FROM products p
       WHERE p.is_active = 1 AND p.archived_at IS NULL AND p.reorder_level > 0 AND
             COALESCE((SELECT SUM(quantity) FROM inventory_movements m
                       WHERE m.product_id = p.id AND m.bucket='available'), 0) <= p.reorder_level`
    )
    .get() as { c: number }
  const expiredRow = db
    .prepare(
      `SELECT COUNT(*) AS c FROM (
         SELECT product_id, batch_code, expiry_date, SUM(quantity) AS qty
         FROM inventory_movements
         WHERE bucket='available' AND batch_code IS NOT NULL AND expiry_date IS NOT NULL
         GROUP BY product_id, batch_code, expiry_date
         HAVING qty > 0 AND expiry_date < ?
       )`
    )
    .get(today) as { c: number }
  const heldRow = db.prepare("SELECT COUNT(*) AS c FROM sales WHERE status='held'").get() as { c: number }

  const todayCashRow = db
    .prepare(
      `SELECT COALESCE(SUM(p.amount), 0) AS cash FROM payments p JOIN sales s ON s.id = p.sale_id
       WHERE s.status='completed' AND s.created_at >= ? AND p.method = 'cash'`
    )
    .get(today) as { cash: number }

  const { sales: recentSales } = listSales({ limit: 8, status: 'completed' })

  const topProducts = (
    db
      .prepare(
        `SELECT si.name_snapshot AS name, SUM(si.qty) AS qty, SUM(si.line_total) AS total
         FROM sale_items si JOIN sales s ON s.id = si.sale_id
         WHERE s.status='completed' AND s.created_at BETWEEN ? AND ?
         GROUP BY si.name_snapshot ORDER BY total DESC LIMIT 5`
      )
      .all(fromTs, toTs) as { name: string; qty: number; total: number }[]
  ).map((t) => ({ name: t.name, qty: round2(t.qty), total: round2(t.total) }))

  // ── Trend: daily sales and profit over the range (≤ last 14 points) ──
  const trendDays = Math.max(1, Math.min(Math.floor((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1, 14))
  const trendFrom = new Date(Date.parse(to) - (trendDays - 1) * 86_400_000).toISOString().slice(0, 10)
  const trendRows = db
    .prepare(
      `SELECT substr(s.created_at, 1, 10) AS day, COALESCE(SUM(s.total - s.tax_total), 0) AS sales,
              COALESCE(SUM((SELECT COALESCE(SUM(si.qty * si.unit_cost_snapshot), 0) FROM sale_items si WHERE si.sale_id = s.id)), 0) AS cogs
       FROM sales s WHERE s.status='completed' AND s.created_at >= ? AND s.created_at <= ?
       GROUP BY day ORDER BY day`
    )
    .all(trendFrom + 'T00:00:00Z', toTs) as { day: string; sales: number; cogs: number }[]
  const trendMap = new Map(trendRows.map((r) => [r.day, r]))
  const salesTrend: { day: string; sales: number; profit: number }[] = []
  for (let i = 0; i < trendDays; i++) {
    const day = new Date(Date.parse(trendFrom) + i * 86_400_000).toISOString().slice(0, 10)
    const r = trendMap.get(day)
    const sales = round2(r?.sales ?? 0)
    const profit = round2(sales - (r?.cogs ?? 0))
    salesTrend.push({ day: day.slice(5), sales, profit })
  }

  const expenseBreakdown = expensesByCategory(from, to).slice(0, 8)

  const paymentMix = (
    db
      .prepare(
        `SELECT pm.method AS method, COALESCE(SUM(pm.amount), 0) AS amount
         FROM payments pm JOIN sales s ON s.id = pm.sale_id
         WHERE s.status='completed' AND s.created_at BETWEEN ? AND ?
         GROUP BY pm.method ORDER BY amount DESC`
      )
      .all(fromTs, toTs) as { method: string; amount: number }[]
  ).map((r) => ({ method: r.method, amount: round2(r.amount) }))

  const invoiceCount = salesRow.c
  const netSales = pl.netSales
  return {
    range,
    from,
    to,
    generatedAt: new Date().toISOString(),
    salesTotal: round2(salesRow.gross),
    invoiceCount,
    avgInvoice: invoiceCount > 0 ? round2(salesRow.gross / invoiceCount) : 0,
    returnsTotal: round2(salesRow.returned),
    netSales,
    cogs: pl.cogs,
    grossProfit: pl.grossProfit,
    grossMarginPct: pl.grossMarginPct,
    expensesTotal: pl.totalExpenses,
    netProfit: pl.netProfit,
    cashBalance,
    bankBalance,
    stockValue: round2(valuation.totalValue),
    receivables,
    payables,
    lowStockCount: lowStockRow.c,
    expiredCount: expiredRow.c,
    heldCartCount: heldRow.c,
    todayCashIn: round2(todayCashRow.cash),
    recentSales,
    topProducts,
    salesTrend,
    expenseBreakdown,
    paymentMix
  }
}

export { CASH_ACCOUNTS }
