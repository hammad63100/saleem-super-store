// ─── Employees, attendance & payroll (PRD HR-01..HR-05) ──────────────────────
// Employees are business records, NOT application logins (v1 single-Admin).
// Attendance is manual baseline with audited corrections. Payroll: draft
// period → payslips → approve (posts Salaries expense / Accrued Salaries) →
// pay (cash out per slip). Offboarding keeps history intact.
import { getDb, round2 } from '../db/connection'
import { logAudit } from './audit'
import { postJournal, ACC, moneyAccount } from './ledger'
import { recordCashMovement } from './shifts'
import type { Employee, EmployeeInput, AttendanceRecord, AttendanceInput, PayrollPeriod, Payslip } from '../../shared/types'

function nextEmpCode(): string {
  const db = getDb()
  const row = db.prepare("SELECT value FROM counters WHERE name = 'employee'").get() as { value: number } | undefined
  const next = (row?.value ?? 0) + 1
  if (row) db.prepare("UPDATE counters SET value = ? WHERE name = 'employee'").run(next)
  else db.prepare("INSERT INTO counters (name, value) VALUES ('employee', ?)").run(next)
  return `EMP-${String(next).padStart(3, '0')}`
}

function rowToEmployee(r: Record<string, unknown>): Employee {
  return {
    id: r.id as number,
    empCode: r.emp_code as string,
    name: r.name as string,
    phone: (r.phone as string | null) ?? null,
    address: (r.address as string | null) ?? null,
    jobTitle: (r.job_title as string | null) ?? null,
    department: (r.department as string | null) ?? null,
    joiningDate: (r.joining_date as string | null) ?? null,
    employmentStatus: r.employment_status as string,
    salaryType: r.salary_type as string,
    basicSalary: round2((r.basic_salary as number) ?? 0),
    emergencyContact: (r.emergency_contact as string | null) ?? null,
    notes: (r.notes as string | null) ?? null
  }
}

export function listEmployees(q = '', includeInactive = true): Employee[] {
  const db = getDb()
  const where = includeInactive ? '' : 'WHERE employment_status = ' + "'active'"
  const rows = db
    .prepare(
      `SELECT * FROM employees ${where} ${q ? (where ? 'AND' : 'WHERE') + ' (name LIKE ? OR emp_code LIKE ? OR phone LIKE ?)' : ''}
       ORDER BY employment_status = 'active' DESC, name`
    )
    .all(...(q ? [`%${q}%`, `%${q}%`, `%${q}%`] : [])) as Record<string, unknown>[]
  return rows.map(rowToEmployee)
}

export function saveEmployee(input: EmployeeInput): Employee {
  const db = getDb()
  if (!input.name?.trim()) throw new Error('Employee name is required.')
  if (!Number.isFinite(input.basicSalary) || input.basicSalary < 0) throw new Error('Basic salary cannot be negative.')
  const apply = db.transaction((): number => {
    let id = input.id ?? 0
    if (id) {
      const existing = db.prepare('SELECT employment_status FROM employees WHERE id = ?').get(id) as
        | { employment_status: string }
        | undefined
      if (!existing) throw new Error('Employee not found.')
      db.prepare(
        `UPDATE employees SET name = ?, phone = ?, address = ?, job_title = ?, department = ?, joining_date = ?,
           salary_type = ?, basic_salary = ?, emergency_contact = ?, notes = ?
         WHERE id = ?`
      ).run(
        input.name.trim(),
        input.phone?.trim() || null,
        input.address?.trim() || null,
        input.jobTitle?.trim() || null,
        input.department?.trim() || null,
        input.joiningDate || null,
        input.salaryType || 'monthly',
        round2(input.basicSalary),
        input.emergencyContact?.trim() || null,
        input.notes?.trim() || null,
        id
      )
      logAudit({ action: 'employee.updated', entity: 'employee', entityId: id, newValue: { name: input.name } })
    } else {
      const empCode = nextEmpCode()
      const info = db
        .prepare(
          `INSERT INTO employees (emp_code, name, phone, address, job_title, department, joining_date,
             salary_type, basic_salary, emergency_contact, notes, employment_status)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active')`
        )
        .run(
          empCode,
          input.name.trim(),
          input.phone?.trim() || null,
          input.address?.trim() || null,
          input.jobTitle?.trim() || null,
          input.department?.trim() || null,
          input.joiningDate || null,
          input.salaryType || 'monthly',
          round2(input.basicSalary),
          input.emergencyContact?.trim() || null,
          input.notes?.trim() || null
        ) as { lastInsertRowid: number | bigint }
      id = Number(info.lastInsertRowid)
      logAudit({ action: 'employee.created', entity: 'employee', entityId: id, newValue: { empCode, name: input.name } })
    }
    return id
  })
  const id2 = apply()
  return listEmployees().find((e) => e.id === id2)!
}

/** HR-05 — offboard without removing history. */
export function offboardEmployee(id: number, reason: string): Employee {
  const db = getDb()
  if (!reason?.trim()) throw new Error('Offboarding reason is required.')
  const emp = db.prepare("SELECT employment_status FROM employees WHERE id = ?").get(id) as
    | { employment_status: string }
    | undefined
  if (!emp) throw new Error('Employee not found.')
  if (emp.employment_status === 'terminated') throw new Error('Employee is already offboarded.')
  const apply = db.transaction((): void => {
    db.prepare("UPDATE employees SET employment_status = 'terminated' WHERE id = ?").run(id)
    logAudit({ action: 'employee.offboarded', entity: 'employee', entityId: id, reason: reason.trim() })
  })
  apply()
  return listEmployees().find((e) => e.id === id)!
}

// ── Attendance (HR-02) ───────────────────────────────────────────────────────

function hoursBetween(checkIn: string, checkOut: string): number {
  const a = Date.parse(checkIn)
  const b = Date.parse(checkOut)
  if (!Number.isFinite(a) || !Number.isFinite(b) || b <= a) return 0
  return round2((b - a) / 3_600_000)
}

export function saveAttendance(input: AttendanceInput): AttendanceRecord {
  const db = getDb()
  if (!input.date || !/^\d{4}-\d{2}-\d{2}$/.test(input.date)) throw new Error('A valid date (YYYY-MM-DD) is required.')
  const apply = db.transaction((): number => {
    const emp = db.prepare("SELECT name FROM employees WHERE id = ? AND employment_status = 'active'").get(input.employeeId) as
      | { name: string }
      | undefined
    if (!emp) throw new Error('Employee not found or inactive.')
    const hours = input.checkIn && input.checkOut ? hoursBetween(input.checkIn, input.checkOut) : null
    const existing = db
      .prepare('SELECT id FROM attendance WHERE employee_id = ? AND date = ?')
      .get(input.employeeId, input.date) as { id: number } | undefined
    let id: number
    if (existing) {
      // Authorized correction: reason required (HR-02)
      if (!input.correctionReason?.trim()) {
        throw new Error(`Attendance already exists for ${input.date}. A correction reason is required.`)
      }
      db.prepare(
        'UPDATE attendance SET check_in = ?, check_out = ?, hours = ?, status = ?, note = ? WHERE id = ?'
      ).run(input.checkIn || null, input.checkOut || null, hours, input.status, input.note?.trim() || null, existing.id)
      id = existing.id
      logAudit({
        action: 'attendance.corrected',
        entity: 'attendance',
        entityId: id,
        oldValue: { date: input.date, employee: emp.name },
        reason: input.correctionReason.trim(),
        newValue: { status: input.status, checkIn: input.checkIn, checkOut: input.checkOut }
      })
    } else {
      const info = db
        .prepare('INSERT INTO attendance (employee_id, date, check_in, check_out, hours, status, note) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(input.employeeId, input.date, input.checkIn || null, input.checkOut || null, hours, input.status, input.note?.trim() || null) as {
        lastInsertRowid: number | bigint
      }
      id = Number(info.lastInsertRowid)
      logAudit({
        action: 'attendance.recorded',
        entity: 'attendance',
        entityId: id,
        newValue: { date: input.date, employee: emp.name, status: input.status }
      })
    }
    return id
  })
  return getAttendance(apply())
}

function getAttendance(id: number): AttendanceRecord {
  const db = getDb()
  const r = db
    .prepare(
      `SELECT a.*, e.name AS employee_name FROM attendance a
       JOIN employees e ON e.id = a.employee_id WHERE a.id = ?`
    )
    .get(id) as Record<string, unknown>
  return {
    id: r.id as number,
    employeeId: r.employee_id as number,
    employeeName: r.employee_name as string,
    date: r.date as string,
    checkIn: (r.check_in as string | null) ?? null,
    checkOut: (r.check_out as string | null) ?? null,
    hours: r.hours === null || r.hours === undefined ? null : round2(r.hours as number),
    status: r.status as string,
    note: (r.note as string | null) ?? null
  }
}

export function listAttendance(filter: { from?: string; to?: string; employeeId?: number; limit?: number } = {}): AttendanceRecord[] {
  const db = getDb()
  const where: string[] = []
  const params: unknown[] = []
  if (filter.from) {
    where.push('a.date >= ?')
    params.push(filter.from)
  }
  if (filter.to) {
    where.push('a.date <= ?')
    params.push(filter.to)
  }
  if (filter.employeeId) {
    where.push('a.employee_id = ?')
    params.push(filter.employeeId)
  }
  const rows = db
    .prepare(
      `SELECT a.id FROM attendance a ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
       ORDER BY a.date DESC, a.id DESC LIMIT ?`
    )
    .all(...params, filter.limit ?? 200) as { id: number }[]
  return rows.map((r) => getAttendance(r.id))
}

export function attendanceSummary(from: string, to: string): {
  employee: string
  present: number
  absent: number
  leave: number
  late: number
  hours: number
}[] {
  const db = getDb()
  const rows = db
    .prepare(
      `SELECT e.name AS employee, a.status AS status, a.hours AS hours FROM attendance a
       JOIN employees e ON e.id = a.employee_id
       WHERE a.date >= ? AND a.date <= ?`
    )
    .all(from, to) as { employee: string; status: string; hours: number | null }[]
  const map = new Map<string, { employee: string; present: number; absent: number; leave: number; late: number; hours: number }>()
  for (const r of rows) {
    const entry = map.get(r.employee) ?? { employee: r.employee, present: 0, absent: 0, leave: 0, late: 0, hours: 0 }
    if (r.status === 'present' || r.status === 'half_day') entry.present++
    else if (r.status === 'absent') entry.absent++
    else if (r.status === 'leave') entry.leave++
    else if (r.status === 'late') entry.late++
    entry.hours = round2(entry.hours + (r.hours ?? 0))
    map.set(r.employee, entry)
  }
  return [...map.values()]
}

// ── Payroll (HR-03) ──────────────────────────────────────────────────────────

/** Overtime at 1.5× the implied hourly rate (208 working hours / month). */
function overtimeAmount(basic: number, otHours: number): number {
  if (otHours <= 0 || basic <= 0) return 0
  const hourly = basic / 208
  return round2(otHours * hourly * 1.5)
}

export function openPayrollPeriod(label: string, note: string | null): PayrollPeriod {
  const db = getDb()
  if (!/^\d{4}-\d{2}$/.test(label ?? '')) throw new Error('Period label must look like YYYY-MM.')
  const apply = db.transaction((): number => {
    const dup = db.prepare('SELECT id FROM payroll_periods WHERE label = ?').get(label) as { id: number } | undefined
    if (dup) throw new Error(`Payroll period ${label} already exists.`)
    const info = db
      .prepare("INSERT INTO payroll_periods (label, status, note) VALUES (?, 'draft', ?)")
      .run(label, note?.trim() || null) as { lastInsertRowid: number | bigint }
    const periodId = Number(info.lastInsertRowid)
    // Generate payslips for every active employee
    const employees = db
      .prepare("SELECT id, basic_salary FROM employees WHERE employment_status = 'active'")
      .all() as { id: number; basic_salary: number }[]
    const stmt = db.prepare(
      `INSERT INTO payslips (period_id, employee_id, basic, net_payable) VALUES (?, ?, ?, ?)`
    )
    for (const e of employees) {
      stmt.run(periodId, e.id, round2(e.basic_salary), round2(e.basic_salary))
    }
    logAudit({
      action: 'payroll.period_opened',
      entity: 'payroll_period',
      entityId: periodId,
      newValue: { label, employees: employees.length }
    })
    return periodId
  })
  return getPayrollPeriod(apply())
}

export function getPayrollPeriod(id: number): PayrollPeriod {
  const db = getDb()
  const p = db.prepare('SELECT * FROM payroll_periods WHERE id = ?').get(id) as
    | { id: number; label: string; status: string; note: string | null; approved_at: string | null; created_at: string }
    | undefined
  if (!p) throw new Error('Payroll period not found.')
  const slips = (
    db
      .prepare(
        `SELECT ps.*, e.name AS employee_name, e.emp_code
         FROM payslips ps JOIN employees e ON e.id = ps.employee_id
         WHERE ps.period_id = ? ORDER BY e.name`
      )
      .all(id) as Record<string, unknown>[]
  ).map(
    (r): Payslip => ({
      id: r.id as number,
      periodId: r.period_id as number,
      employeeId: r.employee_id as number,
      employeeName: r.employee_name as string,
      empCode: r.emp_code as string,
      basic: round2((r.basic as number) ?? 0),
      overtimeHours: round2((r.overtime_hours as number) ?? 0),
      overtimeAmount: round2((r.overtime_amount as number) ?? 0),
      allowances: round2((r.allowances as number) ?? 0),
      deductions: round2((r.deductions as number) ?? 0),
      advances: round2((r.advances as number) ?? 0),
      bonus: round2((r.bonus as number) ?? 0),
      netPayable: round2((r.net_payable as number) ?? 0),
      isPaid: (r.is_paid as number) ?? 0,
      paidAt: (r.paid_at as string | null) ?? null,
      method: (r.method as string | null) ?? null
    })
  )
  return {
    id: p.id,
    label: p.label,
    status: p.status,
    note: p.note,
    approvedAt: p.approved_at,
    createdAt: p.created_at,
    payslips: slips,
    totalNet: round2(slips.reduce((s, x) => s + x.netPayable, 0)),
    paidTotal: round2(slips.filter((x) => x.isPaid).reduce((s, x) => s + x.netPayable, 0))
  }
}

export function listPayrollPeriods(): PayrollPeriod[] {
  const db = getDb()
  const ids = db.prepare('SELECT id FROM payroll_periods ORDER BY id DESC').all() as { id: number }[]
  return ids.map((r) => getPayrollPeriod(r.id))
}

export function updatePayslip(
  payslipId: number,
  fields: {
    overtimeHours?: number
    allowances?: number
    deductions?: number
    advances?: number
    bonus?: number
  }
): PayrollPeriod {
  const db = getDb()
  const apply = db.transaction((): void => {
    const slip = db.prepare('SELECT id, period_id, basic, overtime_hours, allowances, deductions, advances, bonus FROM payslips WHERE id = ?').get(payslipId) as
      | { id: number; period_id: number; basic: number; overtime_hours: number; allowances: number; deductions: number; advances: number; bonus: number }
      | undefined
    if (!slip) throw new Error('Payslip not found.')
    const period = db.prepare('SELECT status FROM payroll_periods WHERE id = ?').get(slip.period_id) as { status: string }
    if (period.status !== 'draft') throw new Error('Only draft periods can be edited.')
    const otHours = round2(fields.overtimeHours ?? slip.overtime_hours)
    const allowances = round2(fields.allowances ?? slip.allowances)
    const deductions = round2(fields.deductions ?? slip.deductions)
    const advances = round2(fields.advances ?? slip.advances)
    const bonus = round2(fields.bonus ?? slip.bonus)
    const net = round2(slip.basic + overtimeAmount(slip.basic, otHours) + allowances + bonus - deductions - advances)
    if (net < 0) throw new Error('Net payable cannot be negative.')
    db.prepare(
      'UPDATE payslips SET overtime_hours = ?, overtime_amount = ?, allowances = ?, deductions = ?, advances = ?, bonus = ?, net_payable = ? WHERE id = ?'
    ).run(otHours, overtimeAmount(slip.basic, otHours), allowances, deductions, advances, bonus, net, payslipId)
    logAudit({ action: 'payslip.updated', entity: 'payslip', entityId: payslipId, newValue: { net, otHours, allowances, deductions, advances, bonus } })
  })
  const slip = db.prepare('SELECT period_id FROM payslips WHERE id = ?').get(payslipId) as { period_id: number }
  apply()
  return getPayrollPeriod(slip.period_id)
}

/** Approve the period and post Salaries expense / Accrued Salaries. */
export function approvePayrollPeriod(id: number): PayrollPeriod {
  const db = getDb()
  const apply = db.transaction((): void => {
    const p = db.prepare('SELECT status, label FROM payroll_periods WHERE id = ?').get(id) as
      | { status: string; label: string }
      | undefined
    if (!p) throw new Error('Payroll period not found.')
    if (p.status !== 'draft') throw new Error('Only draft periods can be approved.')
    const total = (
      db.prepare('SELECT COALESCE(SUM(net_payable), 0) AS t FROM payslips WHERE period_id = ?').get(id) as { t: number }
    ).t
    if (round2(total) <= 0) throw new Error('Nothing to approve: the period is empty.')
    db.prepare(
      "UPDATE payroll_periods SET status = 'approved', approved_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?"
    ).run(id)
    postJournal(
      [
        { account: ACC.SALARIES, debit: round2(total) },
        { account: ACC.ACCRUED_SALARIES, credit: round2(total) }
      ],
      `Payroll approved — ${p.label}`,
      'payroll',
      id
    )
    logAudit({ action: 'payroll.approved', entity: 'payroll_period', entityId: id, newValue: { total: round2(total) } })
  })
  apply()
  return getPayrollPeriod(id)
}

/** Pay all unpaid slips of an approved period (cash out + drawer movement). */
export function payPayrollPeriod(id: number, method: 'cash' | 'card' | 'bank' | 'wallet'): PayrollPeriod {
  const db = getDb()
  const apply = db.transaction((): void => {
    const p = db.prepare('SELECT status, label FROM payroll_periods WHERE id = ?').get(id) as
      | { status: string; label: string }
      | undefined
    if (!p) throw new Error('Payroll period not found.')
    if (p.status !== 'approved') throw new Error('Approve the payroll period before paying.')
    const unpaid = db
      .prepare('SELECT id, net_payable, employee_id FROM payslips WHERE period_id = ? AND is_paid = 0')
      .all(id) as { id: number; net_payable: number; employee_id: number }[]
    if (!unpaid.length) throw new Error('All payslips in this period are already paid.')
    const total = round2(unpaid.reduce((s, u) => s + u.net_payable, 0))
    const mark = db.prepare(
      "UPDATE payslips SET is_paid = 1, paid_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'), method = ? WHERE id = ?"
    )
    for (const u of unpaid) mark.run(method, u.id)
    db.prepare("UPDATE payroll_periods SET status = 'paid' WHERE id = ?").run(id)
    postJournal(
      [
        { account: ACC.ACCRUED_SALARIES, debit: total },
        { account: moneyAccount(method), credit: total }
      ],
      `Payroll paid — ${p.label} (${method})`,
      'payroll_payment',
      id
    )
    if (method === 'cash') recordCashMovement('payroll', round2(-total), p.label, `Payroll ${p.label}`)
    logAudit({ action: 'payroll.paid', entity: 'payroll_period', entityId: id, newValue: { total, method, slips: unpaid.length } })
  })
  apply()
  return getPayrollPeriod(id)
}

/** Printable payslip text (HR-03). */
export function payslipText(payslipId: number): string {
  const db = getDb()
  const r = db
    .prepare(
      `SELECT ps.*, e.name, e.emp_code, e.job_title, pp.label
       FROM payslips ps JOIN employees e ON e.id = ps.employee_id
       JOIN payroll_periods pp ON pp.id = ps.period_id WHERE ps.id = ?`
    )
    .get(payslipId) as Record<string, unknown>
  const net = round2((r.net_payable as number) ?? 0)
  return [
    'SALEEM SUPER STORE — PAYSLIP',
    `Employee: ${r.name} (${r.emp_code})   ${r.job_title ?? ''}`,
    `Period: ${r.label}`,
    ''.padEnd(44, '─'),
    `Basic salary:            PKR ${round2((r.basic as number) ?? 0).toFixed(2)}`,
    `Overtime (${round2((r.overtime_hours as number) ?? 0)} hrs):      PKR ${round2((r.overtime_amount as number) ?? 0).toFixed(2)}`,
    `Allowances:              PKR ${round2((r.allowances as number) ?? 0).toFixed(2)}`,
    `Bonus:                   PKR ${round2((r.bonus as number) ?? 0).toFixed(2)}`,
    `Deductions:              PKR -${round2((r.deductions as number) ?? 0).toFixed(2)}`,
    `Advances:                PKR -${round2((r.advances as number) ?? 0).toFixed(2)}`,
    ''.padEnd(44, '─'),
    `NET PAYABLE:             PKR ${net.toFixed(2)}`,
    r.is_paid ? `PAID (${r.method})` : 'UNPAID'
  ].join('\n')
}
