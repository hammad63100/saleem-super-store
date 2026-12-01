// ─── Cash register & shift control (PRD ACC-01..ACC-04, §5.3) ───────────────
// One open shift at a time. Every cash-affecting event (cash sale, refund,
// collection, expense, supplier payment, payroll) writes a cash_movements row
// into the open shift. Expected drawer cash = opening float + Σ movements.
// Closing records counted cash, difference and explanation; material
// discrepancies require an explanation (configurable tolerance).
import { getDb, round2 } from '../db/connection'
import { logAudit } from './audit'
import { getSettings } from './settings'
import { postJournal, ACC } from './ledger'
import type { CashShiftSummary, CashShiftDetail, CashMovementInput } from '../../shared/types'

function nextNo(prefix: 'SH'): string {
  const db = getDb()
  const row = db.prepare("SELECT value FROM counters WHERE name = 'shift'").get() as { value: number } | undefined
  const next = (row?.value ?? 0) + 1
  if (row) db.prepare("UPDATE counters SET value = ? WHERE name = 'shift'").run(next)
  else db.prepare("INSERT INTO counters (name, value) VALUES ('shift', ?)").run(next)
  return `${prefix}-${String(next).padStart(5, '0')}`
}

export function getActiveShift(): CashShiftDetail | null {
  const db = getDb()
  const row = db
    .prepare("SELECT id FROM cash_shifts WHERE status = 'open' ORDER BY id DESC LIMIT 1")
    .get() as { id: number } | undefined
  return row ? getShift(row.id) : null
}

export function getShift(id: number): CashShiftDetail {
  const db = getDb()
  const s = db
    .prepare(
      `SELECT cs.*, e.name AS employee_name FROM cash_shifts cs
       LEFT JOIN employees e ON e.id = cs.employee_id WHERE cs.id = ?`
    )
    .get(id) as
    | {
        id: number
        shift_no: string
        status: string
        opened_at: string
        closed_at: string | null
        opening_cash: number
        expected_cash: number | null
        counted_cash: number | null
        difference: number | null
        explanation: string | null
        opening_note: string | null
        employee_id: number | null
        employee_name: string | null
      }
    | undefined
  if (!s) throw new Error('Shift not found.')
  const movements = (
    db
      .prepare(
        `SELECT id, kind, amount, reference, note, created_at FROM cash_movements
         WHERE shift_id = ? ORDER BY id`
      )
      .all(id) as { id: number; kind: string; amount: number; reference: string | null; note: string | null; created_at: string }[]
  ).map((m) => ({
    id: m.id,
    kind: m.kind,
    amount: round2(m.amount),
    reference: m.reference,
    note: m.note,
    createdAt: m.created_at
  }))
  const cashSales = round2(
    movements.filter((m) => m.kind === 'sale_cash').reduce((s2, m) => s2 + m.amount, 0)
  )
  const cashMovementsNet = round2(movements.reduce((s2, m) => s2 + (m.kind === 'sale_cash' ? 0 : m.amount), 0))
  const methodTotals = (
    db
      .prepare(
        `SELECT pm.method AS method, COALESCE(SUM(pm.amount), 0) AS amount
         FROM payments pm JOIN sales sa ON sa.id = pm.sale_id
         WHERE sa.shift_id = ? AND sa.status = 'completed'
         GROUP BY pm.method ORDER BY amount DESC`
      )
      .all(id) as { method: string; amount: number }[]
  ).map((r) => ({ method: r.method, amount: round2(r.amount) }))
  return {
    id: s.id,
    shiftNo: s.shift_no,
    status: s.status,
    openedAt: s.opened_at,
    closedAt: s.closed_at,
    openingCash: round2(s.opening_cash),
    expectedCash: s.expected_cash === null ? null : round2(s.expected_cash),
    countedCash: s.counted_cash === null ? null : round2(s.counted_cash),
    difference: s.difference === null ? null : round2(s.difference),
    explanation: s.explanation,
    employeeName: s.employee_name,
    employeeId: s.employee_id,
    openingNote: s.opening_note,
    cashSales,
    cashMovementsNet,
    movements,
    methodTotals
  }
}

export function expectedCashFor(shiftId: number): number {
  const row = getDb()
    .prepare('SELECT COALESCE(SUM(amount), 0) AS s FROM cash_movements WHERE shift_id = ?')
    .get(shiftId) as { s: number }
  const shift = getDb()
    .prepare('SELECT opening_cash FROM cash_shifts WHERE id = ?')
    .get(shiftId) as { opening_cash: number }
  return round2(shift.opening_cash + row.s)
}

/** ACC-01 — open a shift with opening float, optional employee attribution. */
export function openShift(openingCash: number, note: string | null, employeeId: number | null): CashShiftDetail {
  const db = getDb()
  if (getActiveShift()) throw new Error('A shift is already open. Close it before opening a new one.')
  if (!Number.isFinite(openingCash) || openingCash < 0) throw new Error('Opening cash must be zero or more.')
  const apply = db.transaction((): number => {
    const info = db
      .prepare(
        `INSERT INTO cash_shifts (shift_no, status, opening_cash, opening_note, employee_id)
         VALUES (?, 'open', ?, ?, ?)`
      )
      .run(nextNo('SH'), round2(openingCash), note?.trim() || null, employeeId) as { lastInsertRowid: number | bigint }
    const id = Number(info.lastInsertRowid)
    logAudit({
      action: 'shift.opened',
      entity: 'cash_shift',
      entityId: id,
      newValue: { openingCash: round2(openingCash), employeeId }
    })
    return id
  })
  return getShift(apply())
}

/**
 * Internal helper used by checkout/refunds/expenses/payroll: record the cash
 * drawer effect of an event in the open shift (if one is open).
 */
export function recordCashMovement(
  kind: 'sale_cash' | 'cash_in' | 'cash_out' | 'refund' | 'customer_collection' | 'expense' | 'supplier_payment' | 'payroll',
  amount: number, // signed: positive = into drawer, negative = out of drawer
  reference: string | null,
  note: string | null
): void {
  const db = getDb()
  const active = db
    .prepare("SELECT id FROM cash_shifts WHERE status = 'open' ORDER BY id DESC LIMIT 1")
    .get() as { id: number } | undefined
  if (!active) return // no drawer session — nothing to track
  if (!Number.isFinite(amount) || amount === 0) return
  db.prepare(
    'INSERT INTO cash_movements (shift_id, kind, amount, reference, note) VALUES (?, ?, ?, ?, ?)'
  ).run(active.id, kind, round2(amount), reference, note)
}

/** ACC-02 — authorized cash in/out with journal entry (owner capital/drawings). */
export function cashMove(input: CashMovementInput): CashShiftDetail {
  const db = getDb()
  const active = getActiveShift()
  if (!active) throw new Error('Open a shift before recording cash movements.')
  if (!Number.isFinite(input.amount) || input.amount <= 0) throw new Error('Amount must be greater than zero.')
  if (!input.note?.trim()) throw new Error('A note/reason is required for cash in/out.')
  const signed = input.kind === 'cash_in' ? round2(input.amount) : round2(-input.amount)
  const apply = db.transaction(() => {
    recordCashMovement(input.kind, signed, input.reference, input.note?.trim() || null)
    postJournal(
      input.kind === 'cash_in'
        ? [
            { account: ACC.CASH, debit: round2(input.amount) },
            { account: ACC.OWNER_CAPITAL, credit: round2(input.amount) }
          ]
        : [
            { account: ACC.OWNER_DRAWINGS, debit: round2(input.amount) },
            { account: ACC.CASH, credit: round2(input.amount) }
          ],
      input.kind === 'cash_in' ? 'Cash added to drawer' : 'Cash removed from drawer',
      'shift_cash',
      active.id
    )
    logAudit({
      action: input.kind === 'cash_in' ? 'shift.cash_in' : 'shift.cash_out',
      entity: 'cash_shift',
      entityId: active.id,
      newValue: { amount: round2(input.amount), reference: input.reference, note: input.note }
    })
  })
  apply()
  return getShift(active.id)
}

/** ACC-03 — close shift: counted vs expected, difference, explanation. */
export function closeShift(
  shiftId: number,
  countedCash: number,
  explanation: string | null
): CashShiftDetail {
  const db = getDb()
  const settings = getSettings()
  const shift = db
    .prepare("SELECT id, status FROM cash_shifts WHERE id = ?")
    .get(shiftId) as { id: number; status: string } | undefined
  if (!shift) throw new Error('Shift not found.')
  if (shift.status !== 'open') throw new Error('This shift is already closed.')
  if (!Number.isFinite(countedCash) || countedCash < 0) throw new Error('Counted cash must be zero or more.')
  const apply = db.transaction((): void => {
    const expected = expectedCashFor(shiftId)
    const difference = round2(countedCash - expected)
    if (Math.abs(difference) > settings.cashDiffTolerance && !explanation?.trim()) {
      throw new Error(
        `Cash difference of PKR ${difference.toFixed(2)} exceeds the tolerance of PKR ${settings.cashDiffTolerance.toFixed(2)}. An explanation is required.`
      )
    }
    db.prepare(
      `UPDATE cash_shifts
       SET status = 'closed', closed_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'),
           expected_cash = ?, counted_cash = ?, difference = ?, explanation = ?
       WHERE id = ?`
    ).run(expected, round2(countedCash), difference, explanation?.trim() || null, shiftId)
    logAudit({
      action: 'shift.closed',
      entity: 'cash_shift',
      entityId: shiftId,
      newValue: { expected, counted: round2(countedCash), difference }
    })
  })
  apply()
  return getShift(shiftId)
}

export function listShifts(limit = 50): CashShiftSummary[] {
  const db = getDb()
  const rows = db
    .prepare(
      `SELECT cs.*, e.name AS employee_name,
         (SELECT COALESCE(SUM(amount),0) FROM cash_movements cm WHERE cm.shift_id = cs.id AND cm.kind = 'sale_cash') AS cash_sales,
         (SELECT COALESCE(SUM(amount),0) FROM cash_movements cm WHERE cm.shift_id = cs.id AND cm.kind != 'sale_cash') AS other_net
       FROM cash_shifts cs LEFT JOIN employees e ON e.id = cs.employee_id
       ORDER BY cs.id DESC LIMIT ?`
    )
    .all(limit) as {
    id: number
    shift_no: string
    status: string
    opened_at: string
    closed_at: string | null
    opening_cash: number
    expected_cash: number | null
    counted_cash: number | null
    difference: number | null
    explanation: string | null
    employee_name: string | null
    cash_sales: number
    other_net: number
  }[]
  return rows.map((r) => ({
    id: r.id,
    shiftNo: r.shift_no,
    status: r.status,
    openedAt: r.opened_at,
    closedAt: r.closed_at,
    openingCash: round2(r.opening_cash),
    expectedCash: r.expected_cash === null ? null : round2(r.expected_cash),
    countedCash: r.counted_cash === null ? null : round2(r.counted_cash),
    difference: r.difference === null ? null : round2(r.difference),
    explanation: r.explanation,
    employeeName: r.employee_name,
    cashSales: round2(r.cash_sales),
    cashMovementsNet: round2(r.other_net)
  }))
}
