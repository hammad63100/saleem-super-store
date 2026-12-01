// ─── Double-entry ledger (PRD FIN-02, §6.2) ─────────────────────────────────
// Every financial event (sale, return, receipt, payment, expense, payroll,
// shift cash move) posts one BALANCED journal entry. Posting happens inside
// the same SQLite transaction as its source document, so a document can
// never exist without its ledger trail. Debits must equal credits exactly.
import { getDb, round2 } from '../db/connection'
import type { JournalEntryView, JournalLineView } from '../../shared/types'

export interface JournalLineInput {
  account: string
  debit?: number
  credit?: number
}

export const ACC = {
  CASH: '1000',
  BANK: '1010', // card / bank / wallet settlements
  AR: '1100', // customers receivable
  INVENTORY: '1200',
  AP: '2000', // suppliers payable
  TAX_PAYABLE: '2100',
  ACCRUED_SALARIES: '2200',
  OWNER_CAPITAL: '3000',
  OWNER_DRAWINGS: '3100',
  SALES: '4000',
  SALES_RETURNS: '4100',
  COGS: '5000',
  SALARIES: '6000',
  RENT: '6100',
  UTILITIES: '6200',
  TRANSPORT: '6300',
  MAINTENANCE: '6400',
  SUPPLIES: '6500',
  OTHER_EXPENSES: '6900'
} as const

/** Cash-like accounts used by cash-flow reporting. */
export const CASH_ACCOUNTS = [ACC.CASH, ACC.BANK]

/** Map a customer-facing payment method to its money account. */
export function moneyAccount(method: string): string {
  return method === 'cash' ? ACC.CASH : ACC.BANK
}

/**
 * Post a balanced journal entry. Throws if debits ≠ credits, which aborts the
 * surrounding transaction — an unbalanced document can never be saved.
 */
export function postJournal(
  lines: JournalLineInput[],
  memo: string,
  sourceType?: string,
  sourceId?: string | number | null
): number {
  const db = getDb()
  const cleaned = lines
    .map((l) => ({
      account: l.account,
      debit: round2(Math.max(l.debit ?? 0, 0)),
      credit: round2(Math.max(l.credit ?? 0, 0))
    }))
    .filter((l) => l.debit > 0 || l.credit > 0)
  if (!cleaned.length) throw new Error(`Journal entry "${memo}" has no lines.`)
  const debit = round2(cleaned.reduce((s, l) => s + l.debit, 0))
  const credit = round2(cleaned.reduce((s, l) => s + l.credit, 0))
  if (Math.abs(debit - credit) > 0.005) {
    throw new Error(`Unbalanced journal entry "${memo}": debit ${debit.toFixed(2)} ≠ credit ${credit.toFixed(2)}.`)
  }
  const info = db
    .prepare('INSERT INTO journal_entries (memo, source_type, source_id) VALUES (?, ?, ?)')
    .run(memo, sourceType ?? null, sourceId === undefined || sourceId === null ? null : String(sourceId)) as {
    lastInsertRowid: number | bigint
  }
  const entryId = Number(info.lastInsertRowid)
  const stmt = db.prepare(
    'INSERT INTO journal_lines (entry_id, account_code, debit, credit) VALUES (?, ?, ?, ?)'
  )
  for (const l of cleaned) stmt.run(entryId, l.account, l.debit, l.credit)
  return entryId
}

/** Signed net balance (debit-positive) of one account, optionally up to a date. */
export function accountBalance(code: string, upTo?: string): number {
  const db = getDb()
  const row = db
    .prepare(
      `SELECT COALESCE(SUM(jl.debit - jl.credit), 0) AS b
       FROM journal_lines jl JOIN journal_entries je ON je.id = jl.entry_id
       WHERE jl.account_code = ? ${upTo ? "AND je.ts <= ?" : ''}`
    )
    .get(...(upTo ? [code, upTo] : [code])) as { b: number }
  return round2(row.b)
}

export function listJournal(filter: {
  q?: string
  from?: string
  to?: string
  limit?: number
  offset?: number
}): { entries: JournalEntryView[]; total: number } {
  const db = getDb()
  const limit = Math.min(filter.limit ?? 100, 500)
  const offset = filter.offset ?? 0
  const where: string[] = []
  const params: unknown[] = []
  if (filter.from) {
    where.push('je.ts >= ?')
    params.push(filter.from)
  }
  if (filter.to) {
    where.push('je.ts <= ?')
    params.push(filter.to + (filter.to.length === 10 ? 'T23:59:59Z' : ''))
  }
  if (filter.q) {
    where.push('(je.memo LIKE ? OR je.source_type LIKE ?)')
    const like = `%${filter.q}%`
    params.push(like, like)
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : ''
  const total = (
    db.prepare(`SELECT COUNT(*) AS c FROM journal_entries je ${whereSql}`).get(...params) as { c: number }
  ).c
  const rows = db
    .prepare(
      `SELECT je.id, je.ts, je.memo, je.source_type, je.source_id
       FROM journal_entries je ${whereSql}
       ORDER BY je.id DESC LIMIT ? OFFSET ?`
    )
    .all(...params, limit, offset) as {
    id: number
    ts: string
    memo: string
    source_type: string | null
    source_id: string | null
  }[]
  const lineStmt = db.prepare(
    `SELECT jl.account_code, a.name, jl.debit, jl.credit
     FROM journal_lines jl JOIN accounts a ON a.code = jl.account_code
     WHERE jl.entry_id = ? ORDER BY jl.id`
  )
  const entries: JournalEntryView[] = rows.map((r) => ({
    id: r.id,
    ts: r.ts,
    memo: r.memo,
    sourceType: r.source_type,
    sourceId: r.source_id,
    lines: (lineStmt.all(r.id) as { account_code: string; name: string; debit: number; credit: number }[]).map(
      (l): JournalLineView => ({
        accountCode: l.account_code,
        accountName: l.name,
        debit: round2(l.debit),
        credit: round2(l.credit)
      })
    )
  }))
  return { entries, total }
}
