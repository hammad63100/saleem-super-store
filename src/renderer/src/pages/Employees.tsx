// ─── Employees, attendance & payroll (PRD HR-01..HR-05) ────────────────────
// Employees are business records, not application logins. Attendance is manual
// with audited corrections; payroll flows draft → approve → pay.
import React, { useCallback, useEffect, useState } from 'react'
import { api } from '../lib/api'
import { fmtMoney, fmtDate, todayStr, daysAgoStr } from '../lib/format'
import { Modal, toast, EmptyState } from '../components/ui'
import type { Employee, EmployeeInput, AttendanceRecord, PayrollPeriod, Payslip } from '../lib/types'

const emptyEmp: EmployeeInput = {
  name: '',
  phone: null,
  address: null,
  jobTitle: null,
  department: null,
  joiningDate: null,
  salaryType: 'monthly',
  basicSalary: 0,
  emergencyContact: null,
  notes: null
}

export default function Employees(): React.ReactElement {
  const [tab, setTab] = useState<'staff' | 'attendance' | 'payroll'>('staff')
  const [staff, setStaff] = useState<Employee[]>([])
  const [attendance, setAttendance] = useState<AttendanceRecord[]>([])
  const [periods, setPeriods] = useState<PayrollPeriod[]>([])
  const [empForm, setEmpForm] = useState<EmployeeInput | null>(null)
  const [attForm, setAttForm] = useState<{ employeeId: number; date: string; checkIn: string; checkOut: string; status: string; note: string } | null>(null)
  const [correctionReason, setCorrectionReason] = useState('')
  const [offboard, setOffboard] = useState<Employee | null>(null)
  const [offboardReason, setOffboardReason] = useState('')
  const [periodForm, setPeriodForm] = useState(false)
  const [periodLabel, setPeriodLabel] = useState(new Date().toISOString().slice(0, 7))
  const [activePeriod, setActivePeriod] = useState<PayrollPeriod | null>(null)
  const [editSlip, setEditSlip] = useState<Payslip | null>(null)
  const [slipText, setSlipText] = useState<{ name: string; text: string } | null>(null)

  const refresh = useCallback((): void => {
    api.employeesList().then(setStaff).catch(() => undefined)
    api.attendanceList({ from: daysAgoStr(14), to: todayStr() }).then(setAttendance).catch(() => undefined)
    api.payrollPeriods().then(setPeriods).catch(() => undefined)
  }, [])
  useEffect(refresh, [refresh])

  const saveEmp = (): void => {
    if (!empForm) return
    api
      .saveEmployee(empForm)
      .then(() => {
        toast(empForm.id ? 'Employee updated.' : 'Employee created.', 'ok')
        setEmpForm(null)
        refresh()
      })
      .catch((err: Error) => toast(err.message, 'err'))
  }

  const saveAtt = (): void => {
    if (!attForm) return
    api
      .saveAttendance({
        employeeId: attForm.employeeId,
        date: attForm.date,
        checkIn: attForm.checkIn || null,
        checkOut: attForm.checkOut || null,
        status: attForm.status as 'present' | 'absent' | 'leave' | 'late' | 'half_day',
        note: attForm.note.trim() || null,
        correctionReason: correctionReason.trim() || null
      })
      .then(() => {
        toast('Attendance saved.', 'ok')
        setAttForm(null)
        setCorrectionReason('')
        refresh()
      })
      .catch((err: Error) => toast(err.message, 'err'))
  }

  const openPeriod = (): void => {
    api
      .payrollOpen(periodLabel, null)
      .then((p) => {
        toast(`Payroll period ${periodLabel} opened with ${p.payslips.length} payslips.`, 'ok')
        setPeriodForm(false)
        setActivePeriod(p)
        refresh()
      })
      .catch((err: Error) => toast(err.message, 'err'))
  }

  const updateSlip = (): void => {
    if (!editSlip) return
    api
      .payrollUpdateSlip(editSlip.id, {
        overtimeHours: editSlip.overtimeHours,
        allowances: editSlip.allowances,
        deductions: editSlip.deductions,
        advances: editSlip.advances,
        bonus: editSlip.bonus
      })
      .then((p) => {
        toast('Payslip updated.', 'ok')
        setEditSlip(null)
        setActivePeriod(p)
        refresh()
      })
      .catch((err: Error) => toast(err.message, 'err'))
  }

  const activeStaff = staff.filter((e) => e.employmentStatus === 'active')

  return (
    <div>
      <div className="page-toolbar">
        <div className="tabs" style={{ marginBottom: 0 }}>
          <button className={tab === 'staff' ? 'tab active' : 'tab'} onClick={() => setTab('staff')}>Staff ({staff.length})</button>
          <button className={tab === 'attendance' ? 'tab active' : 'tab'} onClick={() => setTab('attendance')}>Attendance</button>
          <button className={tab === 'payroll' ? 'tab active' : 'tab'} onClick={() => setTab('payroll')}>Payroll ({periods.length})</button>
        </div>
        <span className="spacer" />
        {tab === 'staff' ? (
          <button className="btn primary" onClick={() => setEmpForm({ ...emptyEmp, joiningDate: todayStr() })}>+ New employee</button>
        ) : null}
        {tab === 'attendance' ? (
          <button
            className="btn primary"
            onClick={() => setAttForm({ employeeId: activeStaff[0]?.id ?? 0, date: todayStr(), checkIn: '', checkOut: '', status: 'present', note: '' })}
          >
            + Record attendance
          </button>
        ) : null}
        {tab === 'payroll' ? (
          <button className="btn primary" onClick={() => setPeriodForm(true)}>+ Open payroll period</button>
        ) : null}
      </div>

      {tab === 'staff' ? (
        <div className="card">
          {staff.length === 0 ? (
            <EmptyState text="No employees yet. Add your staff — employee records are separate from the application login." />
          ) : (
            <table className="grid">
              <thead>
                <tr>
                  <th>Code</th>
                  <th>Name</th>
                  <th>Job title</th>
                  <th>Department</th>
                  <th>Joined</th>
                  <th className="num">Basic salary</th>
                  <th>Status</th>
                  <th style={{ textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {staff.map((e) => (
                  <tr key={e.id}>
                    <td className="mono">{e.empCode}</td>
                    <td style={{ fontWeight: 600 }}>{e.name}</td>
                    <td>{e.jobTitle ?? '—'}</td>
                    <td>{e.department ?? '—'}</td>
                    <td>{fmtDate(e.joiningDate)}</td>
                    <td className="num">{fmtMoney(e.basicSalary)}</td>
                    <td>
                      <span className={`chip ${e.employmentStatus === 'active' ? 'ok' : 'neutral'}`}>{e.employmentStatus}</span>
                    </td>
                    <td style={{ textAlign: 'right' }}>
                      {e.employmentStatus === 'active' ? (
                        <button className="btn small danger" onClick={() => { setOffboard(e); setOffboardReason('') }}>Offboard</button>
                      ) : null}{' '}
                      <button
                        className="btn small ghost"
                        onClick={() =>
                          setEmpForm({
                            id: e.id,
                            name: e.name,
                            phone: e.phone,
                            address: e.address,
                            jobTitle: e.jobTitle,
                            department: e.department,
                            joiningDate: e.joiningDate,
                            salaryType: e.salaryType,
                            basicSalary: e.basicSalary,
                            emergencyContact: e.emergencyContact,
                            notes: e.notes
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
      ) : null}

      {tab === 'attendance' ? (
        <div className="card">
          {attendance.length === 0 ? (
            <EmptyState text="No attendance in the last 14 days. Record check-in/out, absences and leave." />
          ) : (
            <table className="grid">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Employee</th>
                  <th>Check in</th>
                  <th>Check out</th>
                  <th className="num">Hours</th>
                  <th>Status</th>
                  <th>Note</th>
                </tr>
              </thead>
              <tbody>
                {attendance.map((a) => (
                  <tr key={a.id}>
                    <td>{fmtDate(a.date)}</td>
                    <td style={{ fontWeight: 600 }}>{a.employeeName}</td>
                    <td>{a.checkIn ? a.checkIn.slice(11, 16) : '—'}</td>
                    <td>{a.checkOut ? a.checkOut.slice(11, 16) : '—'}</td>
                    <td className="num">{a.hours ?? '—'}</td>
                    <td>
                      <span className={`chip ${a.status === 'present' ? 'ok' : a.status === 'late' ? 'warn' : a.status === 'absent' ? 'danger' : 'neutral'}`}>{a.status.replace('_', ' ')}</span>
                    </td>
                    <td>{a.note ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      ) : null}

      {tab === 'payroll' ? (
        <div>
          <div className="card">
            <div className="card-title">Payroll periods</div>
            {periods.length === 0 ? (
              <EmptyState text="No payroll periods yet." />
            ) : (
              <table className="grid">
                <thead>
                  <tr>
                    <th>Period</th>
                    <th>Status</th>
                    <th className="num">Payslips</th>
                    <th className="num">Net payable</th>
                    <th className="num">Paid</th>
                    <th style={{ textAlign: 'right' }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {periods.map((p) => (
                    <tr key={p.id}>
                      <td style={{ fontWeight: 600 }}>{p.label}</td>
                      <td>
                        <span className={`chip ${p.status === 'paid' ? 'ok' : p.status === 'approved' ? 'info' : 'neutral'}`}>{p.status}</span>
                      </td>
                      <td className="num">{p.payslips.length}</td>
                      <td className="num">{fmtMoney(p.totalNet)}</td>
                      <td className="num">{fmtMoney(p.paidTotal)}</td>
                      <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                        <button className="btn small" onClick={() => setActivePeriod(p)}>Open</button>{' '}
                        {p.status === 'draft' ? (
                          <button className="btn small primary" onClick={() => api.payrollApprove(p.id).then((x) => { toast('Payroll approved and posted to the ledger.', 'ok'); setActivePeriod(x); refresh() }).catch((e: Error) => toast(e.message, 'err'))}>
                            Approve
                          </button>
                        ) : null}
                        {p.status === 'approved' ? (
                          <button className="btn small primary" onClick={() => api.payrollPay(p.id, 'cash').then((x) => { toast('Payroll paid in cash.', 'ok'); setActivePeriod(x); refresh() }).catch((e: Error) => toast(e.message, 'err'))}>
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
          {activePeriod ? (
            <div className="card" style={{ marginTop: 14 }}>
              <div className="card-title">Payslips — {activePeriod.label}</div>
              <table className="grid">
                <thead>
                  <tr>
                    <th>Code</th>
                    <th>Employee</th>
                    <th className="num">Basic</th>
                    <th className="num">OT hrs</th>
                    <th className="num">OT amount</th>
                    <th className="num">Allowances</th>
                    <th className="num">Deductions</th>
                    <th className="num">Net payable</th>
                    <th>Status</th>
                    <th style={{ textAlign: 'right' }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {activePeriod.payslips.map((s) => (
                    <tr key={s.id}>
                      <td className="mono">{s.empCode}</td>
                      <td style={{ fontWeight: 600 }}>{s.employeeName}</td>
                      <td className="num">{fmtMoney(s.basic)}</td>
                      <td className="num">{s.overtimeHours}</td>
                      <td className="num">{fmtMoney(s.overtimeAmount)}</td>
                      <td className="num">{fmtMoney(s.allowances)}</td>
                      <td className="num">{fmtMoney(s.deductions + s.advances)}</td>
                      <td className="num" style={{ fontWeight: 600 }}>{fmtMoney(s.netPayable)}</td>
                      <td>
                        <span className={`chip ${s.isPaid ? 'ok' : 'warn'}`}>{s.isPaid ? `paid (${s.method})` : 'unpaid'}</span>
                      </td>
                      <td style={{ textAlign: 'right' }}>
                        {activePeriod.status === 'draft' ? (
                          <button className="btn small" onClick={() => setEditSlip(s)}>Edit</button>
                        ) : null}{' '}
                        <button className="btn small ghost" onClick={() => api.payslipText(s.id).then((text) => setSlipText({ name: s.employeeName, text })).catch((e: Error) => toast(e.message, 'err'))}>
                          Payslip
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p style={{ fontSize: 12, color: 'var(--ink-soft)' }}>
                Overtime is paid at 1.5× the implied hourly rate (basic ÷ 208 hours). Approval posts the Salaries expense;
                paying marks every slip paid and records the cash movement.
              </p>
            </div>
          ) : null}
        </div>
      ) : null}

      {empForm ? (
        <Modal
          title={empForm.id ? 'Edit employee' : 'New employee'}
          onClose={() => setEmpForm(null)}
          footer={
            <>
              <button className="btn" onClick={() => setEmpForm(null)}>Cancel</button>
              <button className="btn primary" onClick={saveEmp} disabled={!empForm.name.trim()}>Save</button>
            </>
          }
        >
          <div className="field-row">
            <div className="field">
              <label>Full name *</label>
              <input className="input" autoFocus value={empForm.name} onChange={(e) => setEmpForm({ ...empForm, name: e.target.value })} />
            </div>
            <div className="field">
              <label>Phone</label>
              <input className="input" value={empForm.phone ?? ''} onChange={(e) => setEmpForm({ ...empForm, phone: e.target.value || null })} />
            </div>
          </div>
          <div className="field-row">
            <div className="field">
              <label>Job title</label>
              <input className="input" value={empForm.jobTitle ?? ''} onChange={(e) => setEmpForm({ ...empForm, jobTitle: e.target.value || null })} />
            </div>
            <div className="field">
              <label>Department</label>
              <input className="input" value={empForm.department ?? ''} onChange={(e) => setEmpForm({ ...empForm, department: e.target.value || null })} />
            </div>
          </div>
          <div className="field-row">
            <div className="field">
              <label>Joining date</label>
              <input className="input" type="date" value={empForm.joiningDate ?? ''} onChange={(e) => setEmpForm({ ...empForm, joiningDate: e.target.value || null })} />
            </div>
            <div className="field">
              <label>Salary type</label>
              <select className="select" style={{ width: '100%' }} value={empForm.salaryType} onChange={(e) => setEmpForm({ ...empForm, salaryType: e.target.value })}>
                <option value="monthly">Monthly</option>
                <option value="daily">Daily</option>
                <option value="hourly">Hourly</option>
              </select>
            </div>
          </div>
          <div className="field-row">
            <div className="field">
              <label>Basic salary (PKR)</label>
              <input className="input" type="number" min="0" step="0.01" value={empForm.basicSalary} onChange={(e) => setEmpForm({ ...empForm, basicSalary: Number(e.target.value) || 0 })} />
            </div>
            <div className="field">
              <label>Emergency contact</label>
              <input className="input" value={empForm.emergencyContact ?? ''} onChange={(e) => setEmpForm({ ...empForm, emergencyContact: e.target.value || null })} />
            </div>
          </div>
          <div className="field">
            <label>Address</label>
            <input className="input" value={empForm.address ?? ''} onChange={(e) => setEmpForm({ ...empForm, address: e.target.value || null })} />
          </div>
          <div className="field">
            <label>Notes</label>
            <input className="input" value={empForm.notes ?? ''} onChange={(e) => setEmpForm({ ...empForm, notes: e.target.value || null })} />
          </div>
        </Modal>
      ) : null}

      {attForm ? (
        <Modal
          title="Record attendance"
          onClose={() => { setAttForm(null); setCorrectionReason('') }}
          footer={
            <>
              <button className="btn" onClick={() => { setAttForm(null); setCorrectionReason('') }}>Cancel</button>
              <button className="btn primary" onClick={saveAtt} disabled={!attForm.employeeId || !attForm.date}>Save</button>
            </>
          }
        >
          <div className="field-row">
            <div className="field">
              <label>Employee *</label>
              <select className="select" style={{ width: '100%' }} value={attForm.employeeId} onChange={(e) => setAttForm({ ...attForm, employeeId: Number(e.target.value) })}>
                {activeStaff.map((e) => (
                  <option key={e.id} value={e.id}>{e.empCode} — {e.name}</option>
                ))}
              </select>
            </div>
            <div className="field">
              <label>Date *</label>
              <input className="input" type="date" value={attForm.date} onChange={(e) => setAttForm({ ...attForm, date: e.target.value })} />
            </div>
          </div>
          <div className="field-row">
            <div className="field">
              <label>Check in (time)</label>
              <input className="input" type="time" value={attForm.checkIn} onChange={(e) => setAttForm({ ...attForm, checkIn: e.target.value ? `${attForm.date}T${e.target.value}:00Z` : '' })} />
            </div>
            <div className="field">
              <label>Check out (time)</label>
              <input className="input" type="time" value={attForm.checkOut ? attForm.checkOut.slice(11, 16) : ''} onChange={(e) => setAttForm({ ...attForm, checkOut: e.target.value ? `${attForm.date}T${e.target.value}:00Z` : '' })} />
            </div>
          </div>
          <div className="field">
            <label>Status</label>
            <select className="select" style={{ width: '100%' }} value={attForm.status} onChange={(e) => setAttForm({ ...attForm, status: e.target.value })}>
              <option value="present">Present</option>
              <option value="late">Late arrival</option>
              <option value="half_day">Half day</option>
              <option value="absent">Absent</option>
              <option value="leave">Leave</option>
            </select>
          </div>
          <div className="field">
            <label>Note (optional)</label>
            <input className="input" value={attForm.note} onChange={(e) => setAttForm({ ...attForm, note: e.target.value })} />
          </div>
          <div className="field">
            <label>Correction reason (only needed when overwriting an existing record)</label>
            <input className="input" value={correctionReason} onChange={(e) => setCorrectionReason(e.target.value)} placeholder="e.g. Fixed wrong check-out time" />
          </div>
        </Modal>
      ) : null}

      {offboard ? (
        <Modal
          title={`Offboard ${offboard.name}`}
          onClose={() => setOffboard(null)}
          footer={
            <>
              <button className="btn" onClick={() => setOffboard(null)}>Cancel</button>
              <button className="btn danger" onClick={() => api.offboardEmployee(offboard.id, offboardReason).then(() => { toast('Employee offboarded — history is kept.', 'ok'); setOffboard(null); refresh() }).catch((e: Error) => toast(e.message, 'err'))} disabled={!offboardReason.trim()}>
                Confirm offboarding
              </button>
            </>
          }
        >
          <p style={{ marginTop: 0, fontSize: 13.5 }}>
            The employee is marked inactive. Attendance, payroll and attributed sales history remain intact (HR-05).
          </p>
          <div className="field">
            <label>Reason *</label>
            <input className="input" autoFocus value={offboardReason} onChange={(e) => setOffboardReason(e.target.value)} placeholder="e.g. Resigned — last working day 30 Nov" />
          </div>
        </Modal>
      ) : null}

      {periodForm ? (
        <Modal
          title="Open payroll period"
          onClose={() => setPeriodForm(false)}
          footer={
            <>
              <button className="btn" onClick={() => setPeriodForm(false)}>Cancel</button>
              <button className="btn primary" onClick={openPeriod}>Open period</button>
            </>
          }
        >
          <div className="field">
            <label>Period (YYYY-MM) *</label>
            <input className="input" autoFocus value={periodLabel} onChange={(e) => setPeriodLabel(e.target.value)} placeholder="2026-11" />
          </div>
          <p style={{ fontSize: 12, color: 'var(--ink-soft)' }}>
            A payslip is generated for every active employee with their basic salary; edit overtime and allowances before approving.
          </p>
        </Modal>
      ) : null}

      {editSlip ? (
        <Modal
          title={`Edit payslip — ${editSlip.employeeName}`}
          onClose={() => setEditSlip(null)}
          footer={
            <>
              <button className="btn" onClick={() => setEditSlip(null)}>Cancel</button>
              <button className="btn primary" onClick={updateSlip}>Save payslip</button>
            </>
          }
        >
          <div className="field-row">
            <div className="field">
              <label>Overtime hours</label>
              <input className="input" type="number" min="0" step="0.5" value={editSlip.overtimeHours} onChange={(e) => setEditSlip({ ...editSlip, overtimeHours: Number(e.target.value) || 0 })} />
            </div>
            <div className="field">
              <label>Allowances</label>
              <input className="input" type="number" min="0" step="0.01" value={editSlip.allowances} onChange={(e) => setEditSlip({ ...editSlip, allowances: Number(e.target.value) || 0 })} />
            </div>
          </div>
          <div className="field-row">
            <div className="field">
              <label>Bonus</label>
              <input className="input" type="number" min="0" step="0.01" value={editSlip.bonus} onChange={(e) => setEditSlip({ ...editSlip, bonus: Number(e.target.value) || 0 })} />
            </div>
            <div className="field">
              <label>Deductions</label>
              <input className="input" type="number" min="0" step="0.01" value={editSlip.deductions} onChange={(e) => setEditSlip({ ...editSlip, deductions: Number(e.target.value) || 0 })} />
            </div>
            <div className="field">
              <label>Advances</label>
              <input className="input" type="number" min="0" step="0.01" value={editSlip.advances} onChange={(e) => setEditSlip({ ...editSlip, advances: Number(e.target.value) || 0 })} />
            </div>
          </div>
          <p style={{ fontSize: 12, color: 'var(--ink-soft)' }}>
            Net payable = basic + overtime (1.5×) + allowances + bonus − deductions − advances.
          </p>
        </Modal>
      ) : null}

      {slipText ? (
        <Modal title={`Payslip — ${slipText.name}`} onClose={() => setSlipText(null)}>
          <pre className="statement-pre">{slipText.text}</pre>
        </Modal>
      ) : null}
    </div>
  )
}
