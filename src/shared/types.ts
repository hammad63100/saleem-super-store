// ─── Saleem Super Store — shared type definitions ───────────────────────────
// Used by both the Electron main process and the React renderer.

export interface AdminAccountInfo {
  username: string
  hasAccount: boolean
  lastLoginAt: string | null
}

// ── Users & roles (feature pack: salesperson login) ──
export type UserRole = 'admin' | 'salesperson'

/** Signed-in user carried by the session in the main process. */
export interface SessionUser {
  id: number
  username: string
  displayName: string
  role: UserRole
}

export interface AppUser {
  id: number
  username: string
  displayName: string
  role: UserRole
  isActive: number
  lastLoginAt: string | null
  createdAt: string
}

export interface UserInput {
  username: string
  displayName: string
  role: UserRole
  password: string
}

export interface LoginResult {
  token: string
  username: string
  displayName: string
  role: UserRole
}

/** Barcode label sheet print payload (feature pack: label printing). */
export interface LabelSheetInput {
  productId: number
  copies: number
  pdf?: boolean
}

export interface StoreSettings {
  storeName: string
  storeAddress: string
  storePhone: string
  currency: string
  receiptFooter: string
  invoicePrefix: string
  receiptPaper: 'thermal58' | 'thermal80' | 'a4'
  printerName: string
  idleLockMinutes: number
  autoBackupEnabled: boolean
  autoBackupIntervalHours: number
  backupRetention: number
  backupDir: string
  expiryWarningDays: number
  lowStockAlertsEnabled: boolean
  allowBelowCostSale: boolean
  blockNegativeStock: boolean
  creditDueDays: number
  cashDiffTolerance: number
  blindCashCount: boolean
}

export interface Category {
  id: number
  name: string
  parentId: number | null
}

export interface SupplierLite {
  id: number
  name: string
  phone: string | null
}

export interface TaxCategory {
  id: number
  name: string
  ratePercent: number
  isDefault: number
}

export interface ProductUnitPack {
  id: number
  productId: number
  unitName: string
  basePerUnit: number
  price: number | null
}

export interface Product {
  id: number
  sku: string
  name: string
  categoryId: number | null
  categoryName: string | null
  brand: string | null
  supplierId: number | null
  supplierName: string | null
  baseUnit: string
  avgCost: number
  retailPrice: number
  taxCategoryId: number | null
  taxCategoryName: string | null
  taxRate: number
  reorderLevel: number
  location: string | null
  trackBatches: number
  expiryWarningDays: number
  isActive: number
  stockOnHand: number
  barcode: string | null
  barcodes: string[]
  packs: ProductUnitPack[]
}

export interface ProductInput {
  id?: number
  sku: string
  name: string
  categoryId: number | null
  brand: string | null
  supplierId: number | null
  baseUnit: string
  retailPrice: number
  taxCategoryId: number | null
  reorderLevel: number
  location: string | null
  trackBatches: boolean
  expiryWarningDays: number
  isActive: boolean
  openingStock: number
  openingCost: number
  openingBatchCode: string | null
  openingExpiryDate: string | null
  barcodes: string[]
  packs: { unitName: string; basePerUnit: number; price: number | null }[]
}

export type MovementType =
  | 'opening'
  | 'purchase_receipt'
  | 'sale'
  | 'customer_return'
  | 'supplier_return'
  | 'damage'
  | 'expiry'
  | 'adjustment'
  | 'count_adjustment'

export interface StockMovement {
  id: number
  productId: number
  productName: string
  sku: string
  movementType: MovementType
  bucket: string
  quantity: number
  unitCost: number | null
  balanceAfter: number
  batchCode: string | null
  expiryDate: string | null
  reason: string | null
  referenceType: string | null
  referenceId: string | null
  createdAt: string
  createdBy: string
}

export interface CartLineInput {
  productId: number
  qty: number
  unit: string
  unitPrice: number
  discount: number
  overrideReason?: string | null
  belowCostConfirmed?: boolean
}

export interface PaymentInput {
  method: 'cash' | 'card' | 'bank' | 'wallet' | 'credit'
  amount: number
  reference?: string | null
}

export interface CheckoutRequest {
  cartToken: string
  lines: CartLineInput[]
  payments: PaymentInput[]
  invoiceDiscount: number
  cashReceived: number
  customerName: string | null
  notes: string | null
  customerId?: number | null
  employeeId?: number | null
}

export interface SaleSummary {
  id: number
  invoiceNo: string
  status: string
  customerName: string | null
  customerId: number | null
  customerCode: string | null
  createdBy: string
  subtotal: number
  discountTotal: number
  taxTotal: number
  total: number
  returnedTotal: number
  cashReceived: number | null
  changeDue: number | null
  createdAt: string
  paymentMethods: string
  itemCount: number
}

export interface SaleDetail extends SaleSummary {
  lines: {
    id: number
    productId: number | null
    name: string
    sku: string
    unit: string
    qty: number
    unitPrice: number
    discount: number
    taxRate: number
    taxAmount: number
    lineTotal: number
    priceOverride: number
    unitCostSnapshot: number
  }[]
  payments: { id: number; method: string; amount: number; reference: string | null }[]
}

export interface HeldCart {
  saleId: number
  label: string
  createdAt: string
  itemCount: number
  total: number
}

export interface StockAlert {
  kind: 'low_stock' | 'out_of_stock' | 'near_expiry' | 'expired' | 'slow_moving'
  productId: number
  sku: string
  name: string
  detail: string
  severity: 'info' | 'warning' | 'danger'
}

export interface AuditEntry {
  id: number
  ts: string
  action: string
  entity: string
  entityId: string | null
  oldValue: string | null
  newValue: string | null
  reason: string | null
  actor: string
}

export interface StockCountLine {
  productId: number
  sku: string
  name: string
  expectedQty: number
  countedQty: number | null
}

export interface StockCount {
  id: number
  status: string
  note: string | null
  createdAt: string
  approvedAt: string | null
  lines: StockCountLine[]
}

export interface BackupRecord {
  id: number
  ts: string
  type: string
  filename: string
  path: string
  sizeBytes: number
  status: string
  note: string | null
}

export interface DashboardSummary {
  range: string
  from: string
  to: string
  generatedAt: string
  salesTotal: number
  invoiceCount: number
  avgInvoice: number
  returnsTotal: number
  netSales: number
  cogs: number
  grossProfit: number
  grossMarginPct: number | null
  expensesTotal: number
  netProfit: number
  cashBalance: number
  bankBalance: number
  stockValue: number
  receivables: number
  payables: number
  lowStockCount: number
  expiredCount: number
  heldCartCount: number
  todayCashIn: number
  recentSales: SaleSummary[]
  topProducts: { name: string; qty: number; total: number }[]
  salesTrend: { day: string; sales: number; profit: number }[]
  expenseBreakdown: { category: string; amount: number }[]
  paymentMix: { method: string; amount: number }[]
}

export interface ImportIssue {
  row: number
  message: string
}

export interface ImportPreview {
  headers: string[]
  rows: string[][]
  issues: ImportIssue[]
  validCount: number
}

export interface ImportResult {
  created: number
  skipped: number
  issues: ImportIssue[]
}

// ─── Phase 2 — Operations (PRD §4, §5.3) ───────────────────────────────────

export interface Customer {
  id: number
  code: string
  name: string
  phone: string | null
  address: string | null
  openingBalance: number
  creditLimit: number | null
  notes: string | null
  isActive: number
  balance: number
}

export interface CustomerInput {
  id?: number
  name: string
  phone: string | null
  address: string | null
  openingBalance: number
  creditLimit: number | null
  notes: string | null
  isActive: boolean
}

export interface CustomerLedgerLine {
  date: string
  kind: 'invoice' | 'collection' | 'return' | 'opening'
  reference: string
  detail: string
  debit: number
  credit: number
  balance: number
  dueDate: string | null
  saleId: number | null
}

export interface CustomerLedger {
  customer: Customer
  openingBalance: number
  lines: CustomerLedgerLine[]
  closingBalance: number
  ageing: { bucket: string; amount: number }[]
}

export interface CollectionInput {
  customerId: number
  saleId: number | null
  amount: number
  method: 'cash' | 'card' | 'bank' | 'wallet'
  reference: string | null
  note: string | null
}

export interface SupplierFull {
  id: number
  name: string
  contactPerson: string | null
  phone: string | null
  email: string | null
  address: string | null
  paymentTerms: string | null
  openingPayable: number
  creditLimit: number | null
  notes: string | null
  isActive: number
  payableBalance: number
}

export interface SupplierInput {
  id?: number
  name: string
  contactPerson: string | null
  phone: string | null
  email: string | null
  address: string | null
  paymentTerms: string | null
  openingPayable: number
  creditLimit: number | null
  notes: string | null
  isActive: boolean
}

export interface SupplierLedgerLine {
  date: string
  kind: 'opening' | 'invoice' | 'payment' | 'return'
  reference: string
  detail: string
  debit: number
  credit: number
  balance: number
  dueDate: string | null
  grnId: number | null
}

export interface SupplierLedger {
  supplier: SupplierFull
  openingPayable: number
  lines: SupplierLedgerLine[]
  closingBalance: number
  ageing: { bucket: string; amount: number }[]
}

export interface PurchaseOrderLineInput {
  productId: number
  qty: number
  unitCost: number
}

export interface PurchaseOrderInput {
  id?: number
  supplierId: number
  expectedDate: string | null
  notes: string | null
  lines: PurchaseOrderLineInput[]
}

export interface PurchaseOrderLine {
  id: number
  productId: number
  sku: string
  name: string
  qty: number
  unitCost: number
  receivedQty: number
}

export interface PurchaseOrder {
  id: number
  poNo: string
  supplierId: number
  supplierName: string
  status: string
  expectedDate: string | null
  notes: string | null
  createdAt: string
  approvedAt: string | null
  total: number
  lines: PurchaseOrderLine[]
}

export interface GoodsReceiptLineInput {
  productId: number
  qty: number
  unitCost: number
  batchCode: string | null
  expiryDate: string | null
}

export interface GoodsReceiptInput {
  poId: number | null
  supplierId: number
  supplierInvoiceNo: string
  invoiceDate: string | null
  dueDate: string | null
  deliveryCharges: number
  notes: string | null
  lines: GoodsReceiptLineInput[]
}

export interface GoodsReceipt {
  id: number
  grnNo: string
  poId: number | null
  poNo: string | null
  supplierId: number
  supplierName: string
  supplierInvoiceNo: string
  invoiceDate: string | null
  dueDate: string | null
  deliveryCharges: number
  subtotal: number
  total: number
  paidAmount: number
  outstanding: number
  paymentStatus: string
  notes: string | null
  createdAt: string
  lines: {
    id: number
    productId: number
    sku: string
    name: string
    qty: number
    unitCost: number
    batchCode: string | null
    expiryDate: string | null
  }[]
}

export interface SupplierPaymentInput {
  supplierId: number
  grnId: number | null
  amount: number
  method: 'cash' | 'card' | 'bank' | 'wallet'
  reference: string | null
  note: string | null
}

export interface PurchaseReturnInput {
  supplierId: number
  grnId: number | null
  settlement: 'credit' | 'refund'
  method: 'cash' | 'card' | 'bank' | 'wallet' | null
  reason: string
  lines: { productId: number; qty: number; unitCost: number; batchCode: string | null }[]
}

export interface PurchaseReturn {
  id: number
  prNo: string
  supplierId: number
  supplierName: string
  grnId: number | null
  settlement: string
  method: string | null
  reason: string
  total: number
  createdAt: string
  lines: { productId: number; sku: string; name: string; qty: number; unitCost: number; batchCode: string | null }[]
}

export interface CashShiftSummary {
  id: number
  shiftNo: string
  status: string
  openedAt: string
  closedAt: string | null
  openingCash: number
  expectedCash: number | null
  countedCash: number | null
  difference: number | null
  explanation: string | null
  employeeName: string | null
  cashSales: number
  cashMovementsNet: number
}

export interface CashShiftDetail extends CashShiftSummary {
  openingNote: string | null
  employeeId: number | null
  movements: {
    id: number
    kind: string
    amount: number
    reference: string | null
    note: string | null
    createdAt: string
  }[]
  methodTotals: { method: string; amount: number }[]
}

export interface CashMovementInput {
  kind: 'cash_in' | 'cash_out'
  amount: number
  reference: string | null
  note: string | null
}

// ─── Sale returns (PRD POS-10) ─────────────────────────────────────────────

export interface ReturnableLine {
  saleItemId: number
  productId: number
  name: string
  sku: string
  unit: string
  qtySold: number
  qtyReturned: number
  returnableQty: number
  unitPrice: number
  taxRate: number
  refundPerUnit: number
  unitCost: number
  batchCode: string | null
  productName: string
}

export interface SaleReturnInput {
  saleId: number
  refundMethod: 'cash' | 'credit_note'
  reason: string
  lines: { saleItemId: number; qty: number; resalable: boolean }[]
}

export interface SaleReturn {
  id: number
  returnNo: string
  saleId: number
  invoiceNo: string
  customerName: string | null
  refundMethod: string
  reason: string
  subtotal: number
  taxTotal: number
  refundTotal: number
  createdAt: string
  lines: {
    name: string
    sku: string
    qty: number
    refundAmount: number
    resalable: number
    batchCode: string | null
  }[]
}

// ─── Phase 3 — Management (PRD §5, §6) ─────────────────────────────────────

export interface Employee {
  id: number
  empCode: string
  name: string
  phone: string | null
  address: string | null
  jobTitle: string | null
  department: string | null
  joiningDate: string | null
  employmentStatus: string
  salaryType: string
  basicSalary: number
  emergencyContact: string | null
  notes: string | null
}

export interface EmployeeInput {
  id?: number
  name: string
  phone: string | null
  address: string | null
  jobTitle: string | null
  department: string | null
  joiningDate: string | null
  salaryType: string
  basicSalary: number
  emergencyContact: string | null
  notes: string | null
}

export interface AttendanceRecord {
  id: number
  employeeId: number
  employeeName: string
  date: string
  checkIn: string | null
  checkOut: string | null
  hours: number | null
  status: string
  note: string | null
}

export interface AttendanceInput {
  employeeId: number
  date: string
  checkIn: string | null
  checkOut: string | null
  status: 'present' | 'absent' | 'leave' | 'late' | 'half_day'
  note: string | null
  correctionReason?: string | null
}

export interface Payslip {
  id: number
  periodId: number
  employeeId: number
  employeeName: string
  empCode: string
  basic: number
  overtimeHours: number
  overtimeAmount: number
  allowances: number
  deductions: number
  advances: number
  bonus: number
  netPayable: number
  isPaid: number
  paidAt: string | null
  method: string | null
}

export interface PayrollPeriod {
  id: number
  label: string
  status: string
  note: string | null
  approvedAt: string | null
  createdAt: string
  payslips: Payslip[]
  totalNet: number
  paidTotal: number
}

export interface Expense {
  id: number
  category: string
  amount: number
  expenseDate: string
  method: string
  payee: string | null
  reference: string | null
  description: string | null
  status: string
  createdAt: string
}

export interface ExpenseInput {
  id?: number
  category: string
  amount: number
  expenseDate: string
  method: 'cash' | 'card' | 'bank' | 'wallet'
  payee: string | null
  reference: string | null
  description: string | null
  status: 'paid' | 'unpaid'
}

export interface JournalLineView {
  accountCode: string
  accountName: string
  debit: number
  credit: number
}

export interface JournalEntryView {
  id: number
  ts: string
  memo: string
  sourceType: string | null
  sourceId: string | null
  lines: JournalLineView[]
}

export interface ProfitAndLoss {
  from: string
  to: string
  netSales: number
  cogs: number
  grossProfit: number
  grossMarginPct: number | null
  expenseLines: { category: string; amount: number }[]
  totalExpenses: number
  operatingProfit: number
  netProfit: number
}

export interface CashFlowReport {
  from: string
  to: string
  openingCash: number
  inflow: { source: string; amount: number }[]
  outflow: { source: string; amount: number }[]
  totalInflow: number
  totalOutflow: number
  netMovement: number
  closingCash: number
}

export interface TrialBalanceRow {
  code: string
  name: string
  type: string
  debit: number
  credit: number
  balance: number
}

export interface AgeingRow {
  name: string
  current: number
  d1to30: number
  d31to60: number
  over60: number
  total: number
}
