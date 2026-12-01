// ─── Reporting catalogue (PRD REP-01..REP-03, §7.1) ─────────────────────────
// Every report returns a uniform shape (columns, rows, totals) so the UI and
// CSV export stay generic. All totals reconcile to the underlying ledger.
import { getDb, round2 } from '../db/connection'
import { getProfitAndLoss, getCashFlow, getTrialBalance, expensesByCategory, listExpenses } from './finance'
import { listSales } from './pos'
import { listCustomers, receivablesAgeing } from './customers'
import { listSuppliersFull, payablesAgeing, listGoodsReceipts, listPurchaseReturns, listPurchaseOrders } from './purchasing'
import { listShifts } from './shifts'
import { listAttendance, attendanceSummary, listPayrollPeriods } from './employees'
import { getValuation } from './inventory'

export interface ReportResult {
  id: string
  title: string
  columns: string[]
  rows: (string | number)[][]
  totals: { label: string; value: string | number }[]
}

export interface ReportParams {
  from?: string
  to?: string
  q?: string
  limit?: number
}

export interface ReportMeta {
  id: string
  title: string
  group: string
  dateRange: boolean
}

export function listReports(): ReportMeta[] {
  return [
    { id: 'sales-by-day', title: 'Sales by Day', group: 'Sales', dateRange: true },
    { id: 'sales-by-month', title: 'Sales by Month', group: 'Sales', dateRange: true },
    { id: 'invoice-details', title: 'Invoice Details', group: 'Sales', dateRange: true },
    { id: 'payment-methods', title: 'Payment Method Totals', group: 'Sales', dateRange: true },
    { id: 'product-sales', title: 'Product Sales', group: 'Sales', dateRange: true },
    { id: 'category-sales', title: 'Category Sales', group: 'Sales', dateRange: true },
    { id: 'discounts', title: 'Discounts Given', group: 'Sales', dateRange: true },
    { id: 'returns', title: 'Sales Returns & Refunds', group: 'Sales', dateRange: true },
    { id: 'stock', title: 'Current Stock & Valuation', group: 'Inventory', dateRange: false },
    { id: 'low-stock', title: 'Low / Out of Stock', group: 'Inventory', dateRange: false },
    { id: 'expiry', title: 'Expiry Watchlist', group: 'Inventory', dateRange: false },
    { id: 'shrinkage', title: 'Damage, Expiry & Shrinkage', group: 'Inventory', dateRange: true },
    { id: 'purchase-register', title: 'Purchase Register (GRNs)', group: 'Purchases & Suppliers', dateRange: true },
    { id: 'supplier-purchases', title: 'Supplier-wise Purchases', group: 'Purchases & Suppliers', dateRange: true },
    { id: 'purchase-returns', title: 'Purchase Returns', group: 'Purchases & Suppliers', dateRange: true },
    { id: 'unpaid-invoices', title: 'Unpaid Supplier Invoices', group: 'Purchases & Suppliers', dateRange: false },
    { id: 'payables-ageing', title: 'Payable Ageing', group: 'Purchases & Suppliers', dateRange: false },
    { id: 'outstanding-orders', title: 'Outstanding Purchase Orders', group: 'Purchases & Suppliers', dateRange: false },
    { id: 'customer-sales', title: 'Customer Sales & Credit', group: 'Customers', dateRange: true },
    { id: 'receivables-ageing', title: 'Receivable Ageing', group: 'Customers', dateRange: false },
    { id: 'profit-loss', title: 'Profit & Loss', group: 'Finance', dateRange: true },
    { id: 'cash-flow', title: 'Cash Flow Statement', group: 'Finance', dateRange: true },
    { id: 'expenses', title: 'Expenses by Category', group: 'Finance', dateRange: true },
    { id: 'expense-list', title: 'Expense List', group: 'Finance', dateRange: true },
    { id: 'trial-balance', title: 'Trial Balance', group: 'Finance', dateRange: false },
    { id: 'attendance', title: 'Attendance Summary', group: 'Employees', dateRange: true },
    { id: 'payroll', title: 'Payroll History', group: 'Employees', dateRange: false },
    { id: 'shifts', title: 'Shift Closing Summary', group: 'Employees', dateRange: false }
  ]
}

function dateBounds(params: ReportParams): { from: string; to: string } {
  const to = params.to || new Date().toISOString().slice(0, 10)
  const from = params.from || new Date(Date.parse(to) - 29 * 86_400_000).toISOString().slice(0, 10)
  return { from, to }
}

export function runReport(id: string, params: ReportParams = {}): ReportResult {
  const db = getDb()
  const { from, to } = dateBounds(params)
  const fromTs = from + 'T00:00:00Z'
  const toTs = to + 'T23:59:59Z'

  switch (id) {
    case 'sales-by-day': {
      const rows = db
        .prepare(
          `SELECT substr(s.created_at, 1, 10) AS day, COUNT(*) AS invoices, COALESCE(SUM(s.total - s.tax_total), 0) AS net,
                  COALESCE(SUM(s.total), 0) AS gross, COALESCE(SUM(s.returned_total), 0) AS returned
           FROM sales s WHERE s.status = 'completed' AND s.created_at BETWEEN ? AND ?
           GROUP BY day ORDER BY day DESC`
        )
        .all(fromTs, toTs) as { day: string; invoices: number; net: number; gross: number; returned: number }[]
      return {
        id,
        title: `Sales by Day (${from} → ${to})`,
        columns: ['Date', 'Invoices', 'Net Sales (PKR)', 'Gross incl. Tax (PKR)', 'Returned (PKR)'],
        rows: rows.map((r) => [r.day, r.invoices, round2(r.net), round2(r.gross), round2(r.returned)]),
        totals: [
          { label: 'Days', value: rows.length },
          { label: 'Gross', value: round2(rows.reduce((s, r) => s + r.gross, 0)) }
        ]
      }
    }
    case 'sales-by-month': {
      const rows = db
        .prepare(
          `SELECT substr(s.created_at, 1, 7) AS month, COUNT(*) AS invoices, COALESCE(SUM(s.total - s.tax_total), 0) AS net
           FROM sales s WHERE s.status = 'completed' AND s.created_at BETWEEN ? AND ?
           GROUP BY month ORDER BY month DESC`
        )
        .all(fromTs, toTs) as { month: string; invoices: number; net: number }[]
      return {
        id,
        title: `Sales by Month (${from} → ${to})`,
        columns: ['Month', 'Invoices', 'Net Sales (PKR)'],
        rows: rows.map((r) => [r.month, r.invoices, round2(r.net)]),
        totals: [{ label: 'Total Net', value: round2(rows.reduce((s, r) => s + r.net, 0)) }]
      }
    }
    case 'invoice-details': {
      const { sales } = listSales({ from: fromTs, to: toTs, limit: params.limit ?? 500 })
      return {
        id,
        title: `Invoice Details (${from} → ${to})`,
        columns: ['Invoice', 'Date', 'Customer', 'Items', 'Net (PKR)', 'Tax (PKR)', 'Total (PKR)', 'Returned (PKR)', 'Payments'],
        rows: sales.map((s) => [
          s.invoiceNo,
          s.createdAt.slice(0, 16).replace('T', ' '),
          s.customerName ?? 'Walk-in',
          s.itemCount,
          round2(s.total - s.taxTotal),
          s.taxTotal,
          s.total,
          s.returnedTotal,
          s.paymentMethods || '—'
        ]),
        totals: [{ label: 'Invoices', value: sales.length }]
      }
    }
    case 'payment-methods': {
      const rows = db
        .prepare(
          `SELECT pm.method, COUNT(*) AS txns, COALESCE(SUM(pm.amount), 0) AS amount
           FROM payments pm JOIN sales s ON s.id = pm.sale_id
           WHERE s.status = 'completed' AND s.created_at BETWEEN ? AND ?
           GROUP BY pm.method ORDER BY amount DESC`
        )
        .all(fromTs, toTs) as { method: string; txns: number; amount: number }[]
      return {
        id,
        title: `Payment Method Totals (${from} → ${to})`,
        columns: ['Method', 'Transactions', 'Amount (PKR)'],
        rows: rows.map((r) => [r.method, r.txns, round2(r.amount)]),
        totals: [{ label: 'Total', value: round2(rows.reduce((s, r) => s + r.amount, 0)) }]
      }
    }
    case 'product-sales': {
      const rows = db
        .prepare(
          `SELECT p.sku, p.name, c.name AS category, COALESCE(SUM(si.qty), 0) AS qty,
                  COALESCE(SUM(si.line_total), 0) AS revenue, COALESCE(SUM(si.qty * si.unit_cost_snapshot), 0) AS cogs
           FROM sale_items si JOIN sales s ON s.id = si.sale_id
           JOIN products p ON p.id = si.product_id
           LEFT JOIN categories c ON c.id = p.category_id
           WHERE s.status = 'completed' AND s.created_at BETWEEN ? AND ?
           GROUP BY si.product_id ORDER BY revenue DESC LIMIT 500`
        )
        .all(fromTs, toTs) as { sku: string; name: string; category: string | null; qty: number; revenue: number; cogs: number }[]
      return {
        id,
        title: `Product Sales (${from} → ${to})`,
        columns: ['SKU', 'Product', 'Category', 'Qty Sold', 'Revenue (PKR)', 'COGS (PKR)', 'Gross Profit (PKR)'],
        rows: rows.map((r) => [r.sku, r.name, r.category ?? '—', round2(r.qty), round2(r.revenue), round2(r.cogs), round2(r.revenue - r.cogs)]),
        totals: [
          { label: 'Revenue', value: round2(rows.reduce((s, r) => s + r.revenue, 0)) },
          { label: 'Gross Profit', value: round2(rows.reduce((s, r) => s + r.revenue - r.cogs, 0)) }
        ]
      }
    }
    case 'category-sales': {
      const rows = db
        .prepare(
          `SELECT COALESCE(c.name, 'Uncategorised') AS category, COALESCE(SUM(si.qty), 0) AS qty, COALESCE(SUM(si.line_total), 0) AS revenue
           FROM sale_items si JOIN sales s ON s.id = si.sale_id
           JOIN products p ON p.id = si.product_id LEFT JOIN categories c ON c.id = p.category_id
           WHERE s.status = 'completed' AND s.created_at BETWEEN ? AND ?
           GROUP BY c.id ORDER BY revenue DESC`
        )
        .all(fromTs, toTs) as { category: string; qty: number; revenue: number }[]
      return {
        id,
        title: `Category Sales (${from} → ${to})`,
        columns: ['Category', 'Qty Sold', 'Revenue (PKR)'],
        rows: rows.map((r) => [r.category, round2(r.qty), round2(r.revenue)]),
        totals: [{ label: 'Revenue', value: round2(rows.reduce((s, r) => s + r.revenue, 0)) }]
      }
    }
    case 'discounts': {
      const rows = db
        .prepare(
          `SELECT s.invoice_no, s.created_at, s.discount_total, s.total
           FROM sales s WHERE s.status = 'completed' AND s.discount_total > 0 AND s.created_at BETWEEN ? AND ?
           ORDER BY s.id DESC`
        )
        .all(fromTs, toTs) as { invoice_no: string; created_at: string; discount_total: number; total: number }[]
      return {
        id,
        title: `Discounts Given (${from} → ${to})`,
        columns: ['Invoice', 'Date', 'Discount (PKR)', 'Invoice Total (PKR)'],
        rows: rows.map((r) => [r.invoice_no, r.created_at.slice(0, 10), round2(r.discount_total), round2(r.total)]),
        totals: [{ label: 'Total Discounts', value: round2(rows.reduce((s, r) => s + r.discount_total, 0)) }]
      }
    }
    case 'returns': {
      const rows = db
        .prepare(
          `SELECT sr.return_no, sr.created_at, s.invoice_no, COALESCE(c.name, s.customer_name, 'Walk-in') AS customer,
                  sr.refund_total, sr.refund_method, sr.reason
           FROM sale_returns sr JOIN sales s ON s.id = sr.sale_id
           LEFT JOIN customers c ON c.id = sr.customer_id
           WHERE sr.created_at BETWEEN ? AND ? ORDER BY sr.id DESC`
        )
        .all(fromTs, toTs) as { return_no: string; created_at: string; invoice_no: string; customer: string; refund_total: number; refund_method: string; reason: string }[]
      return {
        id,
        title: `Sales Returns & Refunds (${from} → ${to})`,
        columns: ['Return #', 'Date', 'Invoice', 'Customer', 'Refund (PKR)', 'Method', 'Reason'],
        rows: rows.map((r) => [r.return_no, r.created_at.slice(0, 10), r.invoice_no, r.customer, round2(r.refund_total), r.refund_method, r.reason]),
        totals: [{ label: 'Total Refunds', value: round2(rows.reduce((s, r) => s + r.refund_total, 0)) }]
      }
    }
    case 'stock': {
      const v = getValuation()
      return {
        id,
        title: 'Current Stock & Valuation',
        columns: ['SKU', 'Product', 'Category', 'Unit', 'Available', 'Damaged', 'Expired', 'Avg Cost (PKR)', 'Stock Value (PKR)'],
        rows: v.rows.map((r) => [r.sku, r.name, r.categoryName ?? '—', r.baseUnit, r.available, r.damaged, r.expired, r.avgCost, r.stockValue]),
        totals: [{ label: 'Total Stock Value', value: v.totalValue }]
      }
    }
    case 'low-stock': {
      const rows = db
        .prepare(
          `SELECT p.sku, p.name, p.reorder_level, COALESCE(m.qty, 0) AS available
           FROM products p
           LEFT JOIN (SELECT product_id, SUM(quantity) AS qty FROM inventory_movements
                      WHERE bucket = 'available' GROUP BY product_id) m ON m.product_id = p.id
           WHERE p.is_active = 1 AND p.archived_at IS NULL AND COALESCE(m.qty, 0) <= p.reorder_level
           ORDER BY (CASE WHEN COALESCE(m.qty, 0) <= 0 THEN 0 ELSE 1 END), p.name`
        )
        .all() as { sku: string; name: string; reorder_level: number; available: number }[]
      return {
        id,
        title: 'Low / Out of Stock',
        columns: ['SKU', 'Product', 'Available', 'Reorder Level', 'Status'],
        rows: rows.map((r) => [
          r.sku,
          r.name,
          round2(r.available),
          round2(r.reorder_level),
          r.available <= 0 ? 'OUT OF STOCK' : 'Low'
        ]),
        totals: [{ label: 'Items', value: rows.length }]
      }
    }
    case 'expiry': {
      const rows = db
        .prepare(
          `SELECT p.sku, p.name, m.batch_code, m.expiry_date, SUM(m.quantity) AS qty
           FROM inventory_movements m JOIN products p ON p.id = m.product_id
           WHERE m.bucket = 'available' AND m.expiry_date IS NOT NULL
           GROUP BY p.id, m.batch_code HAVING SUM(m.quantity) > 0
           ORDER BY m.expiry_date ASC`
        )
        .all() as { sku: string; name: string; batch_code: string; expiry_date: string; qty: number }[]
      return {
        id,
        title: 'Expiry Watchlist',
        columns: ['SKU', 'Product', 'Batch', 'Expiry Date', 'Qty', 'Status'],
        rows: rows.map((r) => {
          const days = Math.floor((Date.parse(r.expiry_date) - Date.now()) / 86_400_000)
          return [r.sku, r.name, r.batch_code, r.expiry_date, round2(r.qty), days < 0 ? 'EXPIRED' : days <= 30 ? `⚠ ${days} days` : `${days} days`]
        }),
        totals: [{ label: 'Batches', value: rows.length }]
      }
    }
    case 'shrinkage': {
      const rows = db
        .prepare(
          `SELECT m.created_at, p.sku, p.name, m.movement_type, m.bucket, SUM(m.quantity) AS qty,
                  SUM(m.quantity * COALESCE(m.unit_cost, 0)) AS value
           FROM inventory_movements m JOIN products p ON p.id = m.product_id
           WHERE m.quantity < 0 AND m.movement_type IN ('damage','expiry','count_adjustment')
             AND m.created_at BETWEEN ? AND ?
           GROUP BY m.product_id, m.movement_type ORDER BY value ASC`
        )
        .all(fromTs, toTs) as { created_at: string; sku: string; name: string; movement_type: string; bucket: string; qty: number; value: number }[]
      return {
        id,
        title: `Damage, Expiry & Shrinkage (${from} → ${to})`,
        columns: ['Date', 'SKU', 'Product', 'Type', 'Qty', 'Cost Value (PKR)'],
        rows: rows.map((r) => [r.created_at.slice(0, 10), r.sku, r.name, r.movement_type, round2(Math.abs(r.qty)), round2(Math.abs(r.value))]),
        totals: [{ label: 'Total Shrinkage (at cost)', value: round2(rows.reduce((s, r) => s + Math.abs(r.value), 0)) }]
      }
    }
    case 'purchase-register': {
      const grns = listGoodsReceipts({ q: params.q })
      return {
        id,
        title: 'Purchase Register (Goods Receipts)',
        columns: ['GRN #', 'Date', 'Supplier', 'Supplier Invoice #', 'Due Date', 'Lines', 'Subtotal (PKR)', 'Charges (PKR)', 'Total (PKR)', 'Paid (PKR)', 'Status'],
        rows: grns.map((g) => [g.grnNo, g.createdAt.slice(0, 10), g.supplierName, g.supplierInvoiceNo, g.dueDate ?? '—', g.lines.length, g.subtotal, g.deliveryCharges, g.total, g.paidAmount, g.paymentStatus]),
        totals: [{ label: 'Total Purchased', value: round2(grns.reduce((s, g) => s + g.total, 0)) }]
      }
    }
    case 'supplier-purchases': {
      const rows = db
        .prepare(
          `SELECT su.name, COUNT(gr.id) AS invoices, COALESCE(SUM(gr.total), 0) AS spend, COALESCE(SUM(gr.paid_amount), 0) AS paid
           FROM suppliers su LEFT JOIN goods_receipts gr ON gr.supplier_id = su.id AND gr.created_at BETWEEN ? AND ?
           GROUP BY su.id HAVING invoices > 0 ORDER BY spend DESC`
        )
        .all(fromTs, toTs) as { name: string; invoices: number; spend: number; paid: number }[]
      return {
        id,
        title: `Supplier-wise Purchases (${from} → ${to})`,
        columns: ['Supplier', 'Invoices', 'Purchases (PKR)', 'Paid (PKR)', 'Outstanding (PKR)'],
        rows: rows.map((r) => [r.name, r.invoices, round2(r.spend), round2(r.paid), round2(r.spend - r.paid)]),
        totals: [{ label: 'Total Spend', value: round2(rows.reduce((s, r) => s + r.spend, 0)) }]
      }
    }
    case 'purchase-returns': {
      const prs = listPurchaseReturns()
      return {
        id,
        title: 'Purchase Returns',
        columns: ['PR #', 'Date', 'Supplier', 'Total (PKR)', 'Settlement', 'Reason'],
        rows: prs.map((p) => [p.prNo, p.createdAt.slice(0, 10), p.supplierName, p.total, p.settlement, p.reason]),
        totals: [{ label: 'Total Returned', value: round2(prs.reduce((s, p) => s + p.total, 0)) }]
      }
    }
    case 'unpaid-invoices': {
      const grns = listGoodsReceipts({ unpaidOnly: true })
      return {
        id,
        title: 'Unpaid Supplier Invoices',
        columns: ['GRN #', 'Date', 'Supplier', 'Invoice #', 'Due Date', 'Total (PKR)', 'Paid (PKR)', 'Outstanding (PKR)'],
        rows: grns.map((g) => [g.grnNo, g.createdAt.slice(0, 10), g.supplierName, g.supplierInvoiceNo, g.dueDate ?? '—', g.total, g.paidAmount, g.outstanding]),
        totals: [{ label: 'Total Outstanding', value: round2(grns.reduce((s, g) => s + g.outstanding, 0)) }]
      }
    }
    case 'payables-ageing': {
      const rows = payablesAgeing()
      return {
        id,
        title: 'Payable Ageing by Due Date',
        columns: ['Supplier', 'Current (PKR)', '1–30 days (PKR)', '31–60 days (PKR)', 'Over 60 (PKR)', 'Total (PKR)'],
        rows: rows.map((r) => [r.name, r.current, r.d1to30, r.d31to60, r.over60, r.total]),
        totals: [{ label: 'Total Payables', value: round2(rows.reduce((s, r) => s + r.total, 0)) }]
      }
    }
    case 'outstanding-orders': {
      const pos = listPurchaseOrders().filter((p) => p.status === 'approved' || p.status === 'partially_received')
      return {
        id,
        title: 'Outstanding Purchase Orders',
        columns: ['PO #', 'Supplier', 'Status', 'Expected', 'Lines', 'Value (PKR)'],
        rows: pos.map((p) => [p.poNo, p.supplierName, p.status, p.expectedDate ?? '—', p.lines.length, p.total]),
        totals: [{ label: 'Open Value', value: round2(pos.reduce((s, p) => s + p.total, 0)) }]
      }
    }
    case 'customer-sales': {
      const rows = db
        .prepare(
          `SELECT c.code, c.name, COUNT(DISTINCT s.id) AS invoices, COALESCE(SUM(s.total), 0) AS sales,
                  COALESCE((SELECT SUM(pm.amount) FROM payments pm JOIN sales s2 ON s2.id = pm.sale_id
                            WHERE s2.customer_id = c.id AND pm.method = 'credit' AND s2.status = 'completed'), 0) AS credit,
                  COALESCE((SELECT SUM(cp.amount) FROM customer_payments cp WHERE cp.customer_id = c.id), 0) AS collected
           FROM customers c LEFT JOIN sales s ON s.customer_id = c.id AND s.status = 'completed' AND s.created_at BETWEEN ? AND ?
           GROUP BY c.id ORDER BY sales DESC`
        )
        .all(fromTs, toTs) as { code: string; name: string; invoices: number; sales: number; credit: number; collected: number }[]
      return {
        id,
        title: `Customer Sales & Credit (${from} → ${to})`,
        columns: ['Code', 'Customer', 'Invoices', 'Sales (PKR)', 'Credit Taken (PKR)', 'Collected (PKR)'],
        rows: rows.map((r) => [r.code, r.name, r.invoices, round2(r.sales), round2(r.credit), round2(r.collected)]),
        totals: [{ label: 'Total Sales', value: round2(rows.reduce((s, r) => s + r.sales, 0)) }]
      }
    }
    case 'receivables-ageing': {
      const rows = receivablesAgeing()
      return {
        id,
        title: 'Receivable Ageing by Due Date',
        columns: ['Customer', 'Current (PKR)', '1–30 days (PKR)', '31–60 days (PKR)', 'Over 60 (PKR)', 'Total (PKR)'],
        rows: rows.map((r) => [r.name, r.current, r.d1to30, r.d31to60, r.over60, r.total]),
        totals: [{ label: 'Total Receivables', value: round2(rows.reduce((s, r) => s + r.total, 0)) }]
      }
    }
    case 'profit-loss': {
      const pl = getProfitAndLoss(from, to)
      return {
        id,
        title: `Profit & Loss (${from} → ${to})`,
        columns: ['Line', 'Amount (PKR)'],
        rows: [
          ['Net sales', pl.netSales],
          ['Cost of goods sold', pl.cogs],
          ['Gross profit', pl.grossProfit],
          ...pl.expenseLines.map((l) => [`  Expense — ${l.category}`, l.amount] as (string | number)[]),
          ['Total operating expenses', pl.totalExpenses],
          ['Operating profit', pl.operatingProfit],
          ['Net profit / loss', pl.netProfit]
        ],
        totals: [
          { label: 'Gross Margin', value: pl.grossMarginPct === null ? 'N/A' : `${pl.grossMarginPct.toFixed(1)}%` },
          { label: 'Net Profit', value: pl.netProfit }
        ]
      }
    }
    case 'cash-flow': {
      const cf = getCashFlow(from, to)
      return {
        id,
        title: `Cash Flow Statement (${from} → ${to})`,
        columns: ['Line', 'Amount (PKR)'],
        rows: [
          ['Opening cash & bank', cf.openingCash],
          ...cf.inflow.map((i) => [`  + ${i.source}`, i.amount] as (string | number)[]),
          ...cf.outflow.map((o) => [`  − ${o.source}`, -o.amount] as (string | number)[]),
          ['Net movement', cf.netMovement],
          ['Closing cash & bank', cf.closingCash]
        ],
        totals: [
          { label: 'Total Inflow', value: cf.totalInflow },
          { label: 'Total Outflow', value: cf.totalOutflow }
        ]
      }
    }
    case 'expenses': {
      const rows = expensesByCategory(from, to)
      return {
        id,
        title: `Expenses by Category (${from} → ${to})`,
        columns: ['Category', 'Amount (PKR)'],
        rows: rows.map((r) => [r.category, r.amount]),
        totals: [{ label: 'Total Expenses', value: round2(rows.reduce((s, r) => s + r.amount, 0)) }]
      }
    }
    case 'expense-list': {
      const rows = listExpenses({ from, to })
      return {
        id,
        title: `Expense List (${from} → ${to})`,
        columns: ['Date', 'Category', 'Payee', 'Method', 'Status', 'Amount (PKR)'],
        rows: rows.map((e) => [e.expenseDate, e.category, e.payee ?? '—', e.method, e.status, e.amount]),
        totals: [{ label: 'Total', value: round2(rows.reduce((s, e) => s + e.amount, 0)) }]
      }
    }
    case 'trial-balance': {
      const tb = getTrialBalance(to)
      return {
        id,
        title: `Trial Balance (as of ${to})`,
        columns: ['Code', 'Account', 'Type', 'Debits (PKR)', 'Credits (PKR)', 'Balance (PKR)'],
        rows: tb.rows.map((r) => [r.code, r.name, r.type, r.debit, r.credit, r.balance]),
        totals: [
          { label: 'Total Debits', value: tb.totalDebit },
          { label: 'Total Credits', value: tb.totalCredit },
          { label: 'Balanced', value: tb.balanced ? 'YES' : 'NO — CHECK LEDGER' }
        ]
      }
    }
    case 'attendance': {
      const rows = attendanceSummary(from, to)
      return {
        id,
        title: `Attendance Summary (${from} → ${to})`,
        columns: ['Employee', 'Present', 'Absent', 'Leave', 'Late', 'Hours'],
        rows: rows.map((r) => [r.employee, r.present, r.absent, r.leave, r.late, r.hours]),
        totals: [{ label: 'Employees', value: rows.length }]
      }
    }
    case 'payroll': {
      const periods = listPayrollPeriods()
      const rows: (string | number)[][] = []
      for (const p of periods) {
        for (const s of p.payslips) {
          rows.push([p.label, s.empCode, s.employeeName, s.basic, s.overtimeAmount, s.allowances, s.deductions + s.advances, s.netPayable, s.isPaid ? 'Paid' : 'Unpaid'])
        }
      }
      return {
        id,
        title: 'Payroll History',
        columns: ['Period', 'Code', 'Employee', 'Basic (PKR)', 'Overtime (PKR)', 'Allowances (PKR)', 'Deductions (PKR)', 'Net (PKR)', 'Status'],
        rows,
        totals: [{ label: 'Total Net', value: round2(rows.reduce((s, r) => s + (r[7] as number), 0)) }]
      }
    }
    case 'shifts': {
      const rows = listShifts(100)
      return {
        id,
        title: 'Shift Closing Summary',
        columns: ['Shift #', 'Opened', 'Closed', 'Opening (PKR)', 'Cash Sales (PKR)', 'Expected (PKR)', 'Counted (PKR)', 'Difference (PKR)'],
        rows: rows.map((s) => [s.shiftNo, s.openedAt.slice(0, 16).replace('T', ' '), s.closedAt?.slice(0, 16).replace('T', ' ') ?? 'OPEN', s.openingCash, s.cashSales, s.expectedCash ?? '—', s.countedCash ?? '—', s.difference ?? '—']),
        totals: [{ label: 'Shifts', value: rows.length }]
      }
    }
    default:
      throw new Error(`Unknown report "${id}".`)
  }
}

/** REP-02 — CSV export of any report. */
export function reportToCsv(id: string, params: ReportParams = {}): string {
  const r = runReport(id, params)
  const esc = (v: string | number): string => {
    const s = String(v)
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  const lines = [r.columns.map(esc).join(','), ...r.rows.map((row) => row.map(esc).join(','))]
  if (r.totals.length) lines.push(['', ...r.totals.map((t) => `${t.label}: ${t.value}`)].map(esc).join(','))
  return lines.join('\n')
}

export { listExpenses, listAttendance, listCustomers, listSuppliersFull }
