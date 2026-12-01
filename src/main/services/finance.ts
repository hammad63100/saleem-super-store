// ─── Expenses, P&L, cash flow & trial balance (PRD FIN-01..FIN-06, §6.2) ────
// Expenses post to their category account and reduce cash/bank when paid (or
// raise AP when unpaid). P&L follows PRD §6.2 exactly: net sales exclude
// collected tax; COGS from journal; gross profit; operating profit; net profit.
// Cash flow derives from cash/bank journal activity — never from P&L.
import { getDb, round2 } from '../db/connection'
import { logAudit } from './audit'
import { postJournal, ACC, moneyAccount, accountBalance } from './ledger'
import { recordCashMovement } from './shifts'
import type { Expense, ExpenseInput, ProfitAndLoss, CashFlowReport, TrialBalanceRow } from '../../shared/types'

export const EXPENSE_CATEGORIES: { key: string; account: string }[] = [
  { key: 'Rent', account: ACC.RENT },
  { key: 'Electricity', account: ACC.UTILITIES },
  { key: 'Utilities', account: ACC.UTILITIES },
  { key: 'Salaries', account: ACC.SALARIES },
  { key: 'Transport', account: ACC.TRANSPORT },
  { key: 'Maintenance', account: ACC.MAINTENANCE },
  { key: 'Supplies', account: ACC.SUPPLIES },
  { key: 'Other', account: ACC.OTHER_EXPENSES }
]

function accountForCategory(category: string): string {
  const found = EXPENSE_CATEGORIES.find((c) => c.key.toLowerCase() === category.toLowerCase())
  return found?.account ?? ACC.OTHER_EXPENSES
}

function rowToExpense(r: Record<string, unknown>): Expense {
  return {
    id: r.id as number,
    category: r.category as string,
    amount: round2((r.amount as number) ?? 0),
    expenseDate: r.expense_date as string,
    method: r.method as string,
    payee: (r.payee as string | null) ?? null,
    reference: (r.reference as string | null) ?? null,
    description: (r.description as string | null) ?? null,
    status: r.status as string,
    createdAt: r.created_at as string
  }
}

export function listExpenses(filter: { from?: string; to?: string; category?: string; status?: string } = {}): Expense[] {
  const db = getDb()
  const where: string[] = []
  const params: unknown[] = []
  if (filter.from) {
    where.push('expense_date >= ?')
    params.push(filter.from)
  }
  if (filter.to) {
    where.push('expense_date <= ?')
    params.push(filter.to)
  }
  if (filter.category) {
    where.push('category = ?')
    params.push(filter.category)
  }
  if (filter.status) {
    where.push('status = ?')
    params.push(filter.status)
  }
  const rows = db
    .prepare(
      `SELECT * FROM expenses ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY expense_date DESC, id DESC LIMIT 500`
    )
    .all(...params) as Record<string, unknown>[]
  return rows.map(rowToExpense)
}

export function saveExpense(input: ExpenseInput): Expense {
  const db = getDb()
  if (!input.category?.trim()) throw new Error('Expense category is required.')
  if (!Number.isFinite(input.amount) || input.amount <= 0) throw new Error('Expense amount must be greater than zero.')
  if (!input.expenseDate) throw new Error('Expense date is required.')
  const apply = db.transaction((): number => {
    let id = input.id ?? 0
    if (id) {
      const existing = db.prepare('SELECT status FROM expenses WHERE id = ?').get(id) as { status: string } | undefined
      if (!existing) throw new Error('Expense not found.')
      throw new Error('Posted expenses cannot be edited. Record a reversal or credit note instead (FIN-05).')
    }
    const info = db
      .prepare(
        `INSERT INTO expenses (category, amount, expense_date, method, payee, reference, description, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        input.category.trim(),
        round2(input.amount),
        input.expenseDate,
        input.status === 'unpaid' ? 'cash' : input.method,
        input.payee?.trim() || null,
        input.reference?.trim() || null,
        input.description?.trim() || null,
        input.status
      ) as { lastInsertRowid: number | bigint }
    id = Number(info.lastInsertRowid)
    // Journal: expense account Dr; cash/bank Cr when paid, AP Cr when unpaid
    const acc = accountForCategory(input.category)
    if (input.status === 'paid') {
      postJournal(
        [
          { account: acc, debit: round2(input.amount) },
          { account: moneyAccount(input.method), credit: round2(input.amount) }
        ],
        `Expense — ${input.category}${input.payee ? ` (${input.payee.trim()})` : ''}`,
        'expense',
        id
      )
      if (input.method === 'cash') {
        recordCashMovement('expense', round2(-input.amount), input.reference || null, `Expense ${input.category}`)
      }
    } else {
      postJournal(
        [
          { account: acc, debit: round2(input.amount) },
          { account: ACC.AP, credit: round2(input.amount) }
        ],
        `Unpaid expense — ${input.category}${input.payee ? ` (${input.payee.trim()})` : ''}`,
        'expense',
        id
      )
    }
    logAudit({
      action: 'expense.created',
      entity: 'expense',
      entityId: id,
      newValue: { category: input.category, amount: round2(input.amount), date: input.expenseDate, status: input.status }
    })
    return id
  })
  const id2 = apply()
  return listExpenses().find((e) => e.id === id2)!
}

/** Pay a previously-unpaid expense. */
export function payExpense(id: number, method: 'cash' | 'card' | 'bank' | 'wallet'): Expense {
  const db = getDb()
  const apply = db.transaction((): void => {
    const e = db.prepare('SELECT category, amount, payee, status FROM expenses WHERE id = ?').get(id) as
      | { category: string; amount: number; payee: string | null; status: string }
      | undefined
    if (!e) throw new Error('Expense not found.')
    if (e.status !== 'unpaid') throw new Error('This expense is already paid.')
    db.prepare("UPDATE expenses SET status = 'paid', method = ? WHERE id = ?").run(method, id)
    postJournal(
      [
        { account: ACC.AP, debit: round2(e.amount) },
        { account: moneyAccount(method), credit: round2(e.amount) }
      ],
      `Expense payment — ${e.category}`,
      'expense_payment',
      id
    )
    if (method === 'cash') {
      recordCashMovement('expense', round2(-e.amount), null, `Paid expense ${e.category}`)
    }
    logAudit({ action: 'expense.paid', entity: 'expense', entityId: id, newValue: { method, amount: round2(e.amount) } })
  })
  apply()
  return listExpenses().find((x) => x.id === id)!
}

// ── P&L (FIN-03, §6.2) ───────────────────────────────────────────────────────

function sumAccount(code: string, from: string, to: string, side: 'debit' | 'credit'): number {
  const db = getDb()
  const row = db
    .prepare(
      `SELECT COALESCE(SUM(jl.${side}), 0) AS s FROM journal_lines jl
       JOIN journal_entries je ON je.id = jl.entry_id
       WHERE jl.account_code = ? AND je.ts >= ? AND je.ts <= ?`
    )
    .get(code, from, to + 'T23:59:59Z') as { s: number }
  return round2(row.s)
}

export function getProfitAndLoss(from: string, to: string): ProfitAndLoss {
  const db = getDb()
  const revenue = round2(sumAccount(ACC.SALES, from, to, 'credit') - sumAccount(ACC.SALES, from, to, 'debit'))
  const returns = round2(sumAccount(ACC.SALES_RETURNS, from, to, 'debit') - sumAccount(ACC.SALES_RETURNS, from, to, 'credit'))
  const netSales = round2(revenue - returns)
  const cogs = round2(sumAccount(ACC.COGS, from, to, 'debit') - sumAccount(ACC.COGS, from, to, 'credit'))
  const grossProfit = round2(netSales - cogs)
  const expenseAccounts = db
    .prepare("SELECT code, name FROM accounts WHERE type = 'expense' AND code != ?")
    .all(ACC.COGS) as { code: string; name: string }[]
  const expenseLines: { category: string; amount: number }[] = []
  for (const a of expenseAccounts) {
    const amount = round2(sumAccount(a.code, from, to, 'debit') - sumAccount(a.code, from, to, 'credit'))
    if (amount > 0) expenseLines.push({ category: a.name, amount })
  }
  const totalExpenses = round2(expenseLines.reduce((s, l) => s + l.amount, 0))
  const operatingProfit = round2(grossProfit - totalExpenses)
  return {
    from,
    to,
    netSales,
    cogs,
    grossProfit,
    grossMarginPct: netSales > 0 ? round2((grossProfit / netSales) * 100) : null,
    expenseLines,
    totalExpenses,
    operatingProfit,
    netProfit: operatingProfit // no other income/expense/tax recorded in v1
  }
}

// ── Cash flow (FIN-04) ───────────────────────────────────────────────────────

const SOURCE_LABELS: Record<string, string> = {
  sale: 'Cash sales',
  customer_collection: 'Customer collections',
  supplier_payment: 'Supplier payments',
  expense: 'Expenses paid',
  expense_payment: 'Expenses paid',
  payroll_payment: 'Salaries paid',
  purchase_return: 'Supplier refunds',
  shift_cash: 'Cash in/out to drawer',
  sale_return: 'Customer refunds',
  customer_opening: 'Opening receivables collected',
  migration: 'Opening balances',
  supplier_opening: 'Opening payables settled'
}

export function getCashFlow(from: string, to: string): CashFlowReport {
  const db = getDb()
  const openingCash = round2(
    accountBalance(ACC.CASH, from + 'T00:00:00Z') + accountBalance(ACC.BANK, from + 'T00:00:00Z')
  )
  const rows = db
    .prepare(
      `SELECT je.source_type, jl.debit, jl.credit
       FROM journal_lines jl
       JOIN journal_entries je ON je.id = jl.entry_id
       JOIN accounts a ON a.code = jl.account_code
       WHERE a.code IN (?, ?) AND je.ts >= ? AND je.ts <= ?`
    )
    .all(ACC.CASH, ACC.BANK, from + 'T00:00:00Z', to + 'T23:59:59Z') as { source_type: string | null; debit: number; credit: number }[]
  const inflowMap = new Map<string, number>()
  const outflowMap = new Map<string, number>()
  for (const r of rows) {
    const label = SOURCE_LABELS[r.source_type ?? ''] ?? 'Other cash movements'
    if (r.debit > 0) inflowMap.set(label, round2((inflowMap.get(label) ?? 0) + r.debit))
    if (r.credit > 0) outflowMap.set(label, round2((outflowMap.get(label) ?? 0) + r.credit))
  }
  const inflow = [...inflowMap.entries()].map(([source, amount]) => ({ source, amount })).filter((x) => x.amount > 0)
  const outflow = [...outflowMap.entries()].map(([source, amount]) => ({ source, amount })).filter((x) => x.amount > 0)
  const totalInflow = round2(inflow.reduce((s, x) => s + x.amount, 0))
  const totalOutflow = round2(outflow.reduce((s, x) => s + x.amount, 0))
  return {
    from,
    to,
    openingCash,
    inflow,
    outflow,
    totalInflow,
    totalOutflow,
    netMovement: round2(totalInflow - totalOutflow),
    closingCash: round2(openingCash + totalInflow - totalOutflow)
  }
}

// ── Trial balance (REP finance catalogue) ────────────────────────────────────

export function getTrialBalance(asOf: string): { rows: TrialBalanceRow[]; totalDebit: number; totalCredit: number; balanced: boolean } {
  const db = getDb()
  const accounts = db.prepare('SELECT code, name, type FROM accounts ORDER BY code').all() as {
    code: string
    name: string
    type: string
  }[]
  const rows: TrialBalanceRow[] = []
  let totalDebit = 0
  let totalCredit = 0
  for (const a of accounts) {
    const r = db
      .prepare(
        `SELECT COALESCE(SUM(jl.debit), 0) AS d, COALESCE(SUM(jl.credit), 0) AS c
         FROM journal_lines jl JOIN journal_entries je ON je.id = jl.entry_id
         WHERE jl.account_code = ? AND je.ts <= ?`
      )
      .get(a.code, asOf + 'T23:59:59Z') as { d: number; c: number }
    const debit = round2(r.d)
    const credit = round2(r.c)
    const balance = round2(debit - credit)
    if (debit === 0 && credit === 0) continue
    totalDebit = round2(totalDebit + debit)
    totalCredit = round2(totalCredit + credit)
    rows.push({ code: a.code, name: a.name, type: a.type, debit, credit, balance })
  }
  return { rows, totalDebit, totalCredit, balanced: Math.abs(totalDebit - totalCredit) < 0.01 }
}

/** Expense summary by category for dashboards/reports. */
export function expensesByCategory(from: string, to: string): { category: string; amount: number }[] {
  const db = getDb()
  const rows = db
    .prepare(
      `SELECT category, COALESCE(SUM(amount), 0) AS amount FROM expenses
       WHERE expense_date >= ? AND expense_date <= ? GROUP BY category ORDER BY amount DESC`
    )
    .all(from, to) as { category: string; amount: number }[]
  return rows.map((r) => ({ category: r.category, amount: round2(r.amount) }))
}
