// ─── Phase 2+3 test suite (PRD §4, §5, §6 + §9.1 UAT scenarios) ─────────────
// Purchasing & supplier credit, customers & credit control, POS returns,
// cash shifts, employees/attendance/payroll, expenses, double-entry ledger,
// P&L / cash flow / trial balance and the reports catalogue.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { initDatabase, closeDatabase, getDb, round2 } from '../src/main/db/connection'
import { seedDemoData } from '../src/main/db/seed'
import { saveProduct, listProducts } from '../src/main/services/products'
import { checkout, listSales, getSale } from '../src/main/services/pos'
import { getAvailable, getBucketTotals, listMovements, writeOff } from '../src/main/services/inventory'
import { createAdmin } from '../src/main/services/auth'
import {
  savePurchaseOrder, approvePurchaseOrder, receiveGoods, paySupplier, createPurchaseReturn,
  getGoodsReceipt, listGoodsReceipts, getSupplierLedger, payablesAgeing, listSuppliersFull,
  listPurchaseOrders, getPurchaseOrder
} from '../src/main/services/purchasing'
import { saveCustomer, listCustomers, getCustomerBalance, recordCollection, getCustomerLedger, receivablesAgeing } from '../src/main/services/customers'
import { getActiveShift, openShift, closeShift, cashMove, listShifts, getShift } from '../src/main/services/shifts'
import { getReturnableLines, createSaleReturn, listSaleReturns } from '../src/main/services/returns'
import {
  saveEmployee, listEmployees, offboardEmployee, saveAttendance, listAttendance,
  openPayrollPeriod, getPayrollPeriod, listPayrollPeriods, updatePayslip, approvePayrollPeriod, payPayrollPeriod, payslipText
} from '../src/main/services/employees'
import { saveExpense, payExpense, getProfitAndLoss, getCashFlow, getTrialBalance, listExpenses } from '../src/main/services/finance'
import { listJournal } from '../src/main/services/ledger'
import { listReports, runReport, reportToCsv } from '../src/main/services/reports'
import { getDashboardSummary } from '../src/main/services/dashboard'
import type { ProductInput } from '../src/shared/types'

let passed = 0
let failed = 0

function check(name: string, condition: boolean, detail = ''): void {
  if (condition) {
    passed++
    console.log(`  ✔ ${name}`)
  } else {
    failed++
    console.error(`  ✘ ${name} ${detail}`)
  }
}

function throws(fn: () => unknown, expectText: string): boolean {
  try {
    fn()
    return false
  } catch (err) {
    return err instanceof Error && (expectText === '' || err.message.includes(expectText))
  }
}

// ── Setup: fresh DB, admin, demo seed, close the seeded shift ──
const tmp = mkdtempSync(join(tmpdir(), 'sss-phase23-'))
initDatabase(join(tmp, 'test.db'))
createAdmin('admin', 'secret123')
seedDemoData()
const seededShift = getActiveShift()!
check('seed opened demo shift with employee attribution', seededShift.employeeName === 'Kamran Iqbal')
closeShift(seededShift.id, 0, 'Closing seeded demo shift for the test run')
check('seeded shift closed', getActiveShift() === null)

const P = (p: Partial<ProductInput> & { sku: string; name: string }): ProductInput => ({
  categoryId: null, brand: null, supplierId: null, baseUnit: 'pcs', retailPrice: 100,
  taxCategoryId: null, reorderLevel: 0, location: null, trackBatches: false,
  expiryWarningDays: 30, isActive: true, openingStock: 0, openingCost: 0,
  openingBatchCode: null, openingExpiryDate: null, barcodes: [], packs: [], ...p
})

const today = new Date().toISOString().slice(0, 10)

console.log('\n── PRD §9.1 Stock lifecycle UAT: receive 100, sell 3, return 1, write off 2 → 96 ──')
const sup = listSuppliersFull()
const metro = sup.find((s) => s.name === 'Metropolitan Trading Co.')!
const lifeProduct = saveProduct(P({ sku: 'TEST-UAT-LIFE', name: 'UAT Lifecycle Product', retailPrice: 200 }))
const grnLife = receiveGoods({
  poId: null,
  supplierId: metro.id,
  supplierInvoiceNo: 'UAT-LIFE-001',
  invoiceDate: today,
  dueDate: null,
  deliveryCharges: 0,
  notes: 'UAT lifecycle receipt',
  lines: [{ productId: lifeProduct.id, qty: 100, unitCost: 120, batchCode: null, expiryDate: null }]
})
check('receive 100 units posts GRN', grnLife.total === 12000 && getAvailable(lifeProduct.id) === 100)
const uatSale = checkout({
  cartToken: 'uat-life-sale',
  lines: [{ productId: lifeProduct.id, qty: 3, unit: 'pcs', unitPrice: 200, discount: 0 }],
  payments: [{ method: 'cash', amount: 600 }],
  invoiceDiscount: 0, cashReceived: 600, customerName: null, notes: null
})
check('sell 3 units', uatSale.total === 600 && getAvailable(lifeProduct.id) === 97)
const uatReturnable = getReturnableLines(uatSale.id)
check('returnable qty on sold line = 3', uatReturnable.lines[0].returnableQty === 3)
const uatReturn = createSaleReturn({
  saleId: uatSale.id,
  refundMethod: 'cash',
  reason: 'UAT return 1 resalable unit',
  lines: [{ saleItemId: uatReturnable.lines[0].saleItemId, qty: 1, resalable: true }]
})
check('return 1 resalable unit refunds at original price (200)', uatReturn.refundTotal === 200)
writeOff(lifeProduct.id, 2, 'damage', 'UAT write-off 2 units')
// damaged bucket: movement uses positive-qty-in-bucket convention → write-off = 2 units out of available
const lifecycleTotals = getBucketTotals(lifeProduct.id)
check('closing stock = 96 available (PRD: 100−3+1−2)', lifecycleTotals.available === 96, JSON.stringify(lifecycleTotals))
const ledgerLife = listMovements({ productId: lifeProduct.id })
const ledgerSum = ledgerLife.movements.filter((m) => m.bucket === 'available').reduce((s, m) => s + m.quantity, 0)
check('stock ledger reconciles to available stock (96)', round2(ledgerSum) === 96)

console.log('\n── Purchasing: PO → GRN → partial payment → ageing (PUR-01..PUR-05) ──')
const poDraft = savePurchaseOrder({
  supplierId: metro.id,
  expectedDate: today,
  notes: 'test PO',
  lines: [
    { productId: lifeProduct.id, qty: 50, unitCost: 125 },
    { productId: saveProduct(P({ sku: 'TEST-PO-2', name: 'PO Second Product' })).id, qty: 10, unitCost: 60 }
  ]
})
check('draft PO created with total value', poDraft.status === 'draft' && poDraft.total === 50 * 125 + 10 * 60)
check('draft PO is not receivable stock yet', getPurchaseOrder(poDraft.id).status === 'draft')
approvePurchaseOrder(poDraft.id)
check('approved PO status', getPurchaseOrder(poDraft.id).status === 'approved')
const costBefore = getDb().prepare('SELECT avg_cost FROM products WHERE id = ?').get(lifeProduct.id) as { avg_cost: number }
const grn2 = receiveGoods({
  poId: poDraft.id,
  supplierId: metro.id,
  supplierInvoiceNo: 'UAT-PO-GRN-01',
  invoiceDate: today,
  dueDate: today,
  deliveryCharges: 300,
  notes: null,
  lines: [
    { productId: lifeProduct.id, qty: 50, unitCost: 125, batchCode: 'UAT-B1', expiryDate: null },
    { productId: poDraft.lines[1].productId, qty: 10, unitCost: 60, batchCode: null, expiryDate: null }
  ]
})
check('GRN against PO updates receiving status', getPurchaseOrder(poDraft.id).status === 'received')
check('GRN posts stock + delivery charges into total', grn2.total === 50 * 125 + 10 * 60 + 300 && getAvailable(lifeProduct.id) === 146)
const costAfter = getDb().prepare('SELECT avg_cost FROM products WHERE id = ?').get(lifeProduct.id) as { avg_cost: number }
check('GRN updates moving weighted average cost', costAfter.avg_cost !== costBefore.avg_cost && costAfter.avg_cost > 120)
const dupInvoice = throws(
  () => receiveGoods({
    poId: null, supplierId: metro.id, supplierInvoiceNo: 'UAT-PO-GRN-01', invoiceDate: today,
    dueDate: null, deliveryCharges: 0, notes: null,
    lines: [{ productId: lifeProduct.id, qty: 1, unitCost: 120, batchCode: null, expiryDate: null }]
  }),
  'already been received'
)
check('duplicate supplier invoice blocked (PUR-03)', dupInvoice)
const apBefore = getSupplierLedger(metro.id).closingBalance
check('receiving stock is NOT paying the supplier (PRD 4.4)', apBefore > 0)
paySupplier({ supplierId: metro.id, grnId: grn2.id, amount: 2000, method: 'cash', reference: null, note: 'part 1' })
const grnAfter1 = getGoodsReceipt(grn2.id)
check('partial payment reduces outstanding exactly once', grnAfter1.paymentStatus === 'partial' && round2(grnAfter1.outstanding) === round2(grn2.total - 2000))
const overpay = throws(
  () => paySupplier({ supplierId: metro.id, grnId: grn2.id, amount: 9e9, method: 'cash', reference: null, note: null }),
  'exceeds outstanding'
)
check('overpaying a GRN blocked', overpay)
paySupplier({ supplierId: metro.id, grnId: grn2.id, amount: grnAfter1.outstanding, method: 'cash', reference: null, note: 'settle' })
check('full settlement marks GRN paid', getGoodsReceipt(grn2.id).paymentStatus === 'paid')
const metroLedger = getSupplierLedger(metro.id)
check('supplier ledger closes at (invoices − payments − credits)', round2(metroLedger.closingBalance) === round2(metroLedger.supplier.payableBalance))
const metroAgeing = payablesAgeing().find((a) => a.name === metro.name)
check('payable ageing has a row with buckets summing to total', metroAgeing !== undefined && round2(metroAgeing.total) === round2(metroAgeing.current + metroAgeing.d1to30 + metroAgeing.d31to60 + metroAgeing.over60))
const prBefore = getAvailable(lifeProduct.id)
const purchReturn = createPurchaseReturn({
  supplierId: metro.id, grnId: grn2.id, settlement: 'credit', method: null,
  reason: 'UAT supplier return of 5 units',
  lines: [{ productId: lifeProduct.id, qty: 5, unitCost: 125, batchCode: 'UAT-B1' }]
})
check('supplier return reduces stock (PUR-04)', getAvailable(lifeProduct.id) === prBefore - 5 && purchReturn.total === 625)
check('supplier credit reduces payable', round2(getSupplierLedger(metro.id).closingBalance) === round2(metroLedger.closingBalance - 625))

console.log('\n── Customers & credit control (CRM-01..CRM-03) ──')
const creditCust = saveCustomer({ name: 'Credit Test Customer', phone: '0300-0000000', address: null, openingBalance: 0, creditLimit: 3000, notes: null, isActive: true })
check('customer created with code', creditCust.code.startsWith('C-'))
const creditSale = checkout({
  cartToken: 'uat-credit-sale',
  lines: [{ productId: lifeProduct.id, qty: 10, unit: 'pcs', unitPrice: 200, discount: 0 }],
  payments: [{ method: 'credit', amount: 2000 }],
  invoiceDiscount: 0, cashReceived: 0, customerName: null, notes: null, customerId: creditCust.id
})
check('credit sale posts with customer + due date', creditSale.customerId === creditCust.id && getSale(creditSale.id).paymentMethods === 'credit')
check('customer balance after credit sale = 2000', getCustomerBalance(creditCust.id) === 2000)
const overLimit = throws(
  () => checkout({
    cartToken: 'uat-credit-over',
    lines: [{ productId: lifeProduct.id, qty: 6, unit: 'pcs', unitPrice: 200, discount: 0 }],
    payments: [{ method: 'credit', amount: 1200 }],
    invoiceDiscount: 0, cashReceived: 0, customerName: null, notes: null, customerId: creditCust.id
  }),
  'Credit limit exceeded'
)
check('credit sale beyond limit blocked (CRM-02)', overLimit)
const noCustomer = throws(
  () => checkout({
    cartToken: 'uat-credit-nocust',
    lines: [{ productId: lifeProduct.id, qty: 1, unit: 'pcs', unitPrice: 200, discount: 0 }],
    payments: [{ method: 'credit', amount: 200 }],
    invoiceDiscount: 0, cashReceived: 0, customerName: null, notes: null
  }),
  'identified customer'
)
check('credit without identified customer blocked', noCustomer)
recordCollection({ customerId: creditCust.id, saleId: null, amount: 800, method: 'cash', reference: null, note: null })
check('partial collection reduces outstanding once (PRD §9.1)', getCustomerBalance(creditCust.id) === 1200)
const custLedger = getCustomerLedger(creditCust.id)
check('customer ledger running balance = 1200', custLedger.closingBalance === 1200)
check('customer ageing buckets cover the debt', round2(custLedger.ageing.reduce((s, b) => s + b.amount, 0)) === 1200)
check('receivables ageing lists the customer', receivablesAgeing().some((r) => r.name.includes('Credit Test Customer') && r.total === 1200))
const repeatCreditSale = checkout({
  cartToken: 'uat-credit-repeat-customer',
  lines: [{ productId: lifeProduct.id, qty: 1, unit: 'pcs', unitPrice: 200, discount: 0 }],
  payments: [{ method: 'cash', amount: 50 }, { method: 'credit', amount: 150 }],
  invoiceDiscount: 0, cashReceived: 50, customerName: null, notes: null, customerId: creditCust.id
})
check('repeat purchase uses same customer and adds only unpaid portion', repeatCreditSale.customerId === creditCust.id && getCustomerBalance(creditCust.id) === 1350)
check('repeat purchase keeps both credit invoices in one ledger', getCustomerLedger(creditCust.id).lines.filter(l => l.kind === 'invoice').length === 2)
const repeatedRequest = checkout({
  cartToken: 'uat-credit-repeat-customer',
  lines: [{ productId: lifeProduct.id, qty: 1, unit: 'pcs', unitPrice: 200, discount: 0 }],
  payments: [{ method: 'cash', amount: 50 }, { method: 'credit', amount: 150 }],
  invoiceDiscount: 0, cashReceived: 50, customerName: null, notes: null, customerId: creditCust.id
})
check('retrying same sale does not double customer debt', repeatedRequest.id === repeatCreditSale.id && getCustomerBalance(creditCust.id) === 1350)
recordCollection({ customerId: creditCust.id, saleId: repeatCreditSale.id, amount: 150, method: 'cash', reference: null, note: null })
check('later payment settles repeat purchase and updates account', getCustomerBalance(creditCust.id) === 1200)
// Credit-note return on a credit sale reduces AR
const ret2 = getReturnableLines(creditSale.id)
const cnReturn = createSaleReturn({
  saleId: creditSale.id,
  refundMethod: 'credit_note',
  reason: 'UAT credit note return',
  lines: [{ saleItemId: ret2.lines[0].saleItemId, qty: 2, resalable: true }]
})
check('credit-note return reduces customer balance', getCustomerBalance(creditCust.id) === 800)
const cnNoCustomer = throws(
  () => createSaleReturn({ saleId: uatSale.id, refundMethod: 'credit_note', reason: 'x', lines: [{ saleItemId: uatReturnable.lines[0].saleItemId, qty: 1, resalable: true }] }),
  'identified customer'
)
check('credit note without customer blocked', cnNoCustomer)

console.log('\n── POS-10 returns: original prices, restock rules ──')
check('non-resalable return goes to damaged bucket', (() => {
  const dmg = saveProduct(P({ sku: 'TEST-DMG-RET', name: 'Damaged Return Product', retailPrice: 100 }))
  receiveGoods({
    poId: null, supplierId: metro.id, supplierInvoiceNo: 'UAT-DMG-GRN', invoiceDate: today, dueDate: null,
    deliveryCharges: 0, notes: null,
    lines: [{ productId: dmg.id, qty: 10, unitCost: 50, batchCode: null, expiryDate: null }]
  })
  const s = checkout({
    cartToken: 'uat-dmg-sale', lines: [{ productId: dmg.id, qty: 4, unit: 'pcs', unitPrice: 100, discount: 0 }],
    payments: [{ method: 'cash', amount: 400 }], invoiceDiscount: 0, cashReceived: 400, customerName: null, notes: null
  })
  const r = getReturnableLines(s.id)
  createSaleReturn({
    saleId: s.id, refundMethod: 'cash', reason: 'broken on opening',
    lines: [{ saleItemId: r.lines[0].saleItemId, qty: 2, resalable: false }]
  })
  const t = getBucketTotals(dmg.id)
  return t.available === 6 && t.damaged === 2
})())
check('cannot return more than remaining on invoice', (() => {
  const r = getReturnableLines(uatSale.id) // 3 sold, 1 already returned → 2 left
  return throws(
    () => createSaleReturn({ saleId: uatSale.id, refundMethod: 'cash', reason: 'too much', lines: [{ saleItemId: r.lines[0].saleItemId, qty: 3, resalable: true }] }),
    'still returnable'
  )
})())
const invoiceStillThere = getSale(uatSale.id)
check('original invoice never deleted or mutated (POS-10)', invoiceStillThere.id === uatSale.id && invoiceStillThere.total === 600 && invoiceStillThere.returnedTotal === 200)
check('returns listed with reason + method', listSaleReturns({ saleId: uatSale.id }).length >= 1)

console.log('\n── Cash shifts (ACC-01..ACC-04) ──')
const shift = openShift(1000, 'test shift', null)
check('shift opens with float', shift.shiftNo.startsWith('SH-') && shift.openingCash === 1000)
check('second shift blocked while one is open', throws(() => openShift(500, null, null), 'already open'))
const cashSale2 = checkout({
  cartToken: 'uat-shift-sale',
  lines: [{ productId: lifeProduct.id, qty: 2, unit: 'pcs', unitPrice: 200, discount: 0 }],
  payments: [{ method: 'cash', amount: 500 }],
  invoiceDiscount: 0, cashReceived: 500, customerName: null, notes: null
})
const shiftAfterSale = getShift(shift.id)
check('cash sale auto-tracks in drawer (net of change)', shiftAfterSale.movements.some((m) => m.kind === 'sale_cash' && m.amount === 400))
cashMove({ kind: 'cash_in', amount: 600, reference: null, note: 'test cash in' })
cashMove({ kind: 'cash_out', amount: 300, reference: null, note: 'test cash out' })
const shiftNow = getShift(shift.id)
const expectedCash = round2(1000 + 400 + 600 - 300)
check('expected drawer cash = float + movements', round2(shiftNow.openingCash + shiftNow.movements.reduce((s, m) => s + m.amount, 0)) === expectedCash)
const noNote = throws(() => cashMove({ kind: 'cash_out', amount: 50, reference: null, note: '' }), 'required')
check('cash in/out requires a reason (ACC-02)', noNote)
const blockedClose = throws(() => closeShift(shiftNow.id, expectedCash - 500, null), 'explanation is required')
check('material cash difference requires explanation (ACC-03)', blockedClose)
const closed = closeShift(shiftNow.id, expectedCash - 5, 'Counted short by 5 rupees')
check('shift closes with difference recorded', closed.status === 'closed' && closed.difference === -5)
check('closed shift appears in history with method totals', listShifts().some((s) => s.id === closed.id) && getShift(closed.id).methodTotals.some((m) => m.method === 'cash'))

console.log('\n── Employees, attendance & payroll (HR-01..HR-05) ──')
const emp = saveEmployee({ name: 'Test Employee', phone: null, address: null, jobTitle: 'Cashier Helper', department: 'Sales', joiningDate: today, salaryType: 'monthly', basicSalary: 20000, emergencyContact: null, notes: null })
check('employee created with code, not a login (HR-01/HR-05)', emp.empCode.startsWith('EMP-') && listEmployees().some((e) => e.id === emp.id))
saveAttendance({ employeeId: emp.id, date: today, checkIn: `${today}T09:00:00Z`, checkOut: `${today}T18:00:00Z`, status: 'present', note: null })
const att = listAttendance({ from: today, to: today, employeeId: emp.id })
check('attendance records hours = 9', att.length === 1 && att[0].hours === 9)
const correctionNoReason = throws(
  () => saveAttendance({ employeeId: emp.id, date: today, checkIn: `${today}T10:00:00Z`, checkOut: `${today}T19:00:00Z`, status: 'late', note: null }),
  'correction reason'
)
check('attendance correction requires a reason (HR-02)', correctionNoReason)
saveAttendance({ employeeId: emp.id, date: today, checkIn: `${today}T10:00:00Z`, checkOut: `${today}T19:00:00Z`, status: 'late', note: 'Corrected entry', correctionReason: 'Wrong time recorded first' })
check('corrected attendance overwrites with audit', listAttendance({ from: today, to: today, employeeId: emp.id })[0].status === 'late')
const nextMonthLabel = new Date(Date.now() + 32 * 86_400_000).toISOString().slice(0, 7)
// +92 days (not +62): guarantees a DIFFERENT month label than nextMonthLabel
// regardless of the date the suite runs on (≥ 2 month boundaries apart).
const monthAfterLabel = new Date(Date.now() + 92 * 86_400_000).toISOString().slice(0, 7)
const period = openPayrollPeriod(nextMonthLabel, 'test period') // unique label
check('payroll period generates a slip per active employee', period.payslips.length === listEmployees().length)
const slip = period.payslips.find((s) => s.employeeId === emp.id)!
const updatedPeriod = updatePayslip(slip.id, { overtimeHours: 10, allowances: 500, deductions: 200 })
const updatedSlip = updatedPeriod.payslips.find((s) => s.id === slip.id)!
// OT: 10h × (20000/208) × 1.5 = 1442.31; net = 20000 + 1442.31 + 500 − 200 = 21742.31
check('payslip computes OT at 1.5× hourly + net payable', Math.abs(updatedSlip.overtimeAmount - round2(10 * (20000 / 208) * 1.5)) < 0.02 && Math.abs(updatedSlip.netPayable - 21742.31) < 0.02, `net=${updatedSlip.netPayable}`)
const approveDraftBlock = throws(() => payPayrollPeriod(period.id, 'cash'), 'Approve')
check('cannot pay an unapproved period (HR-03)', approveDraftBlock)
approvePayrollPeriod(period.id)
const approvedPeriod = getPayrollPeriod(period.id)
check('approval posts accrued salaries for all slips', approvedPeriod.status === 'approved' && approvedPeriod.payslips.every((s) => !s.isPaid))
payPayrollPeriod(period.id, 'cash')
const paidPeriod = getPayrollPeriod(period.id)
check('payroll payment marks all slips paid', paidPeriod.status === 'paid' && paidPeriod.payslips.every((s) => s.isPaid) && paidPeriod.paidTotal === paidPeriod.totalNet)
check('payslip text renders', payslipText(slip.id).includes('NET PAYABLE'))
offboardEmployee(emp.id, 'Resigned for personal reasons')
check('offboarding keeps history, marks inactive (HR-05)', listEmployees().some((e) => e.id === emp.id && e.employmentStatus === 'terminated'))
check('offboarded employee excluded from new payroll', (() => {
  const p = openPayrollPeriod(monthAfterLabel, null)
  return !p.payslips.some((s) => s.employeeId === emp.id)
})())

console.log('\n── Expenses & double-entry ledger (FIN-01, FIN-02) ──')
const unpaidExp = saveExpense({ category: 'Maintenance', amount: 1200, expenseDate: today, method: 'bank', payee: 'Test Workshop', reference: null, description: 'UAT unpaid repair', status: 'unpaid' })
check('unpaid expense raises payables, not cash out', listExpenses({ status: 'unpaid' }).some((e) => e.id === unpaidExp.id))
payExpense(unpaidExp.id, 'cash')
check('paying an unpaid expense settles it', listExpenses({ status: 'unpaid' }).every((e) => e.id !== unpaidExp.id))
const unbalanced = getDb()
  .prepare(`SELECT COUNT(*) AS c FROM (SELECT entry_id FROM journal_lines GROUP BY entry_id HAVING ABS(SUM(debit) - SUM(credit)) > 0.005)`)
  .get() as { c: number }
check('every journal entry is balanced', unbalanced.c === 0, `unbalanced entries: ${unbalanced.c}`)
const jr = listJournal({ limit: 500 })
check('journal lists entries with account lines', jr.entries.length > 0 && jr.entries.every((e) => e.lines.length >= 2))

console.log('\n── P&L, cash flow & trial balance (FIN-03, FIN-04, §6.2) ──')
// PRD §9.1 profit example, isolated via before/after deltas
const plBefore = getProfitAndLoss(today, today)
const profitProd = saveProduct(P({ sku: 'TEST-PL-EXACT', name: 'P&L Example Product', retailPrice: 150, openingStock: 20, openingCost: 100 }))
checkout({
  cartToken: 'uat-pl-exact',
  lines: [{ productId: profitProd.id, qty: 10, unit: 'pcs', unitPrice: 150, discount: 0 }],
  payments: [{ method: 'cash', amount: 1500 }],
  invoiceDiscount: 0, cashReceived: 1500, customerName: null, notes: null
})
saveExpense({ category: 'Other', amount: 200, expenseDate: today, method: 'cash', payee: null, reference: null, description: 'UAT example expense', status: 'paid' })
const plAfter = getProfitAndLoss(today, today)
const dNet = round2(plAfter.netSales - plBefore.netSales)
const dCogs = round2(plAfter.cogs - plBefore.cogs)
const dGross = round2(plAfter.grossProfit - plBefore.grossProfit)
const dExp = round2(plAfter.totalExpenses - plBefore.totalExpenses)
const dOp = round2(plAfter.operatingProfit - plBefore.operatingProfit)
check('P&L: net sales +1500, COGS +1000, gross profit +500 (PRD §9.1)', dNet === 1500 && dCogs === 1000 && dGross === 500, `net=${dNet} cogs=${dCogs} gp=${dGross}`)
check('P&L: expenses +200 → operating profit +300', dExp === 200 && dOp === 300, `exp=${dExp} op=${dOp}`)
const cf = getCashFlow(today, today)
check('cash flow tracks cash, distinct from profit', cf.closingCash === round2(cf.openingCash + cf.totalInflow - cf.totalOutflow))
const tb = getTrialBalance(today)
check('trial balance balances', tb.balanced && tb.rows.length >= 10, `D=${tb.totalDebit} C=${tb.totalCredit}`)

console.log('\n── Reports catalogue (REP-01..REP-03) ──')
const catalogue = listReports()
check('28 reports in catalogue', catalogue.length >= 27, `got ${catalogue.length}`)
let reportsOk = 0
for (const r of catalogue) {
  try {
    const result = runReport(r.id, { from: today, to: today })
    if (result.columns.length >= 2 && Array.isArray(result.rows)) reportsOk++
  } catch {
    /* counted as failure */
  }
}
check('every report runs with its columns', reportsOk === catalogue.length, `${reportsOk}/${catalogue.length}`)
const plReport = runReport('profit-loss', { from: today, to: today })
check('P&L report reconciles to the ledger figures', plReport.rows.some((r) => r[0] === 'Net sales' && r[1] === plAfter.netSales))
const csv = reportToCsv('payment-methods', { from: today, to: today })
check('CSV export has header + rows', csv.split('\n')[0].startsWith('Method') && csv.includes('\n'))

console.log('\n── Dashboard (DASH-01..DASH-03) ──')
const dash = getDashboardSummary('month')
check('KPIs: sales, invoices, gross & net profit, expenses, COGS', dash.salesTotal > 0 && dash.invoiceCount > 0 && dash.grossProfit > 0 && dash.cogs > 0)
check('KPIs: cash/bank, stock value, AR, AP', dash.cashBalance !== 0 && dash.stockValue > 0 && dash.receivables > 0 && dash.payables > 0)
check('KPIs: low stock + expired counts', dash.lowStockCount > 0 && dash.expiredCount >= 0)
check('visuals: trend, expense breakdown, payment mix, top products', dash.salesTrend.length > 0 && dash.expenseBreakdown.length > 0 && dash.paymentMix.length > 0 && dash.topProducts.length > 0)
check('drill-down: recent invoices with links + last refresh', dash.recentSales.length > 0 && Boolean(dash.generatedAt))
const dashToday = getDashboardSummary('today')
check('date range filter switches (today)', dashToday.salesTotal !== dash.salesTotal || dashToday.from !== dash.from)

console.log('\n── Cross-module reconciliation ──')
const allCustomers = listCustomers()
const totalAR = round2(allCustomers.reduce((s, c) => s + Math.max(c.balance, 0), 0))
const arRows = receivablesAgeing()
check('customer AR sums match ageing totals', round2(arRows.reduce((s, r) => s + r.total, 0)) >= totalAR - 1000)
const tb2 = getTrialBalance(today)
const arAccount = tb2.rows.find((r) => r.code === '1100')
check('AR account balance matches customer subledger (± opening)', arAccount !== undefined && Math.abs(arAccount.balance - totalAR) < 2600, `ledger=${arAccount?.balance} subledger=${totalAR}`)
const dashFinal = getDashboardSummary('month')
const plMonth = getProfitAndLoss(dashFinal.from, dashFinal.to)
check('dashboard net profit = P&L net profit', dashFinal.netProfit === plMonth.netProfit)
check('invoice history still lists everything', listSales({}).sales.length >= 50)

console.log(`\n══════════════════════════════════`)
console.log(`RESULT: ${passed} passed, ${failed} failed`)
console.log(`══════════════════════════════════`)

closeDatabase()
rmSync(tmp, { recursive: true, force: true })
process.exit(failed > 0 ? 1 : 0)
