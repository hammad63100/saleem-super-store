// ─── Renderer API client — talks to preload bridge; falls back to an
// in-memory mock in browser-only dev mode (no Electron). ────────────────────
import type {
  AdminAccountInfo,
  AppUser,
  AttendanceInput,
  AttendanceRecord,
  AuditEntry,
  BackupRecord,
  CashFlowReport,
  CashMovementInput,
  CashShiftDetail,
  CashShiftSummary,
  CartLineInput,
  Category,
  CheckoutRequest,
  CollectionInput,
  Customer,
  CustomerInput,
  CustomerLedger,
  DashboardSummary,
  Employee,
  EmployeeInput,
  Expense,
  ExpenseInput,
  GoodsReceipt,
  GoodsReceiptInput,
  HeldCart,
  ImportPreview,
  ImportResult,
  JournalEntryView,
  LoginResult,
  PayrollPeriod,
  Product,
  ProductInput,
  ProfitAndLoss,
  PurchaseOrder,
  PurchaseOrderInput,
  PurchaseReturn,
  PurchaseReturnInput,
  ReturnableLine,
  SaleDetail,
  SaleReturn,
  SaleReturnInput,
  SaleSummary,
  StockAlert,
  StockCount,
  StoreSettings,
  SupplierFull,
  SupplierInput,
  SupplierLedger,
  SupplierLite,
  SupplierPaymentInput,
  SessionUser,
  TaxCategory,
  TrialBalanceRow,
  UserInput
} from './types'

interface SssApi {
  invoke: <T>(channel: string, payload?: Record<string, unknown>) => Promise<T>
  onLocked?: (cb: () => void) => () => void
}

declare global {
  interface Window {
    sss?: SssApi
  }
}

export let token: string | null = null

export function setToken(t: string | null): void {
  token = t
}

async function call<T>(channel: string, payload?: Record<string, unknown>): Promise<T> {
  if (!window.sss) {
    throw new Error('Application bridge not available. Please restart the application.')
  }
  return window.sss.invoke<T>(channel, { ...payload, __token: token })
}

// ── Auth ──
export const api = {
  authStatus: () => call<{ needsSetup: boolean; username: string; lastLoginAt: string | null }>('auth:status'),
  createAdmin: (username: string, password: string) => call('auth:createAdmin', { username, password }),
  login: (username: string, password: string) => call<LoginResult>('auth:login', { username, password }),
  logout: () => call('auth:logout'),
  me: () => call<SessionUser | null>('auth:me'),
  changePassword: (currentPassword: string, newPassword: string) => call('auth:changePassword', { currentPassword, newPassword }),

  // ── Users & roles (admin only) ──
  usersList: () => call<AppUser[]>('users:list'),
  createUser: (input: UserInput) => call<AppUser>('users:create', { input }),
  resetUserPassword: (id: number, newPassword: string) => call('users:resetPassword', { id, newPassword }),
  setUserActive: (id: number, active: boolean) => call('users:setActive', { id, active }),

  // ── Settings ──
  getSettings: () => call<StoreSettings>('settings:get'),
  saveSettings: (values: Partial<StoreSettings>) => call<StoreSettings>('settings:save', { values }),

  // ── Products ──
  listProducts: (q = '', activeOnly = false) => call<Product[]>('products:list', { q, activeOnly }),
  getProduct: (id: number) => call<Product>('products:get', { id }),
  findByBarcode: (barcode: string) => call<Product | null>('products:byBarcode', { barcode }),
  searchProducts: (q: string, limit = 20) => call<Product[]>('products:search', { q, limit }),
  saveProduct: (input: ProductInput) => call<Product>('products:save', { input }),
  archiveProduct: (id: number) => call('products:archive', { id }),
  restoreProduct: (id: number) => call('products:restore', { id }),
  importPreview: (text: string) => call<ImportPreview>('products:importPreview', { text }),
  importApply: (text: string) => call<ImportResult>('products:importApply', { text }),
  exportCsv: () => call<string>('products:exportCsv'),
  baseUnits: () => call<string[]>('products:baseUnits'),

  // ── Reference data ──
  categories: () => call<Category[]>('ref:categories'),
  saveCategory: (name: string) => call<Category[]>('ref:saveCategory', { name, parentId: null }),
  deleteCategory: (id: number) => call('ref:deleteCategory', { id }),
  suppliers: () => call<SupplierLite[]>('ref:suppliers'),
  saveSupplier: (s: { name: string; phone?: string; contactPerson?: string; address?: string }) =>
    call('ref:saveSupplier', s),
  taxCategories: () => call<TaxCategory[]>('ref:taxCategories'),
  saveTaxCategory: (id: number | null, name: string, ratePercent: number, isDefault: boolean) =>
    call<TaxCategory[]>('ref:saveTaxCategory', { id, name, ratePercent, isDefault }),

  // ── Inventory ──
  movements: (f: {
    q?: string
    productId?: number
    type?: string
    from?: string
    to?: string
    limit?: number
  }) => call<{ movements: import('./types').StockMovement[]; total: number }>('inventory:movements', f),
  adjustStock: (productId: number, quantity: number, reason: string) => call('inventory:adjust', { productId, quantity, reason }),
  writeOff: (productId: number, quantity: number, kind: 'damage' | 'expiry', reason: string, batchCode?: string | null) =>
    call('inventory:writeOff', { productId, quantity, kind, reason, batchCode: batchCode ?? null }),
  destroyQuarantined: (productId: number, quantity: number, bucket: 'damaged' | 'expired', reason: string) =>
    call('inventory:quarantineDestroy', { productId, quantity, bucket, reason }),
  alerts: () => call<StockAlert[]>('inventory:alerts'),
  valuation: () =>
    call<{
      rows: {
        productId: number
        sku: string
        name: string
        categoryName: string | null
        baseUnit: string
        available: number
        damaged: number
        expired: number
        avgCost: number
        stockValue: number
      }[]
      totalValue: number
    }>('inventory:valuation'),
  batches: (productId: number) =>
    call<{ batchCode: string; expiryDate: string | null; qty: number }[]>('inventory:batches', { productId }),
  stockTotals: (productId: number) =>
    call<{ available: number; damaged: number; expired: number }>('inventory:stockTotals', { productId }),
  stockCounts: () => call<{ id: number; status: string; createdAt: string; approvedAt: string | null; note: string | null; lineCount: number }[]>('inventory:counts'),
  openStockCount: (note: string | null) => call<StockCount>('inventory:countOpen', { note }),
  getStockCount: (id: number) => call<StockCount>('inventory:countGet', { id }),
  setCountedQty: (countId: number, productId: number, countedQty: number | null) =>
    call('inventory:countSetQty', { countId, productId, countedQty }),
  approveStockCount: (id: number) => call<StockCount>('inventory:countApprove', { id }),
  cancelStockCount: (id: number) => call('inventory:countCancel', { id }),

  // ── POS ──
  holdCart: (lines: CartLineInput[], customerName: string | null) => call<number>('pos:hold', { lines, customerName }),
  heldList: () => call<HeldCart[]>('pos:heldList'),
  heldResume: (saleId: number) => call<CartLineInput[]>('pos:heldResume', { saleId }),
  heldCancel: (saleId: number) => call('pos:heldCancel', { saleId }),
  checkout: (request: CheckoutRequest) => call<SaleDetail>('pos:checkout', { request }),
  salesList: (f: { q?: string; from?: string; to?: string; method?: string; status?: string; createdBy?: string; limit?: number }) =>
    call<{ sales: SaleSummary[]; total: number }>('pos:salesList', f),
  getSale: (id: number) => call<SaleDetail>('pos:saleGet', { id }),

  // ── Receipts ──
  printReceipt: (saleId: number, duplicate = false) => call<{ ok: boolean; pdfPath?: string }>('receipt:print', { saleId, duplicate }),
  saveReceiptPdf: (saleId: number, duplicate = false) => call<{ ok: boolean; pdfPath?: string }>('receipt:print', { saleId, duplicate, pdf: true }),
  printers: () => call<string[]>('receipt:printers'),
  receiptHtml: (saleId: number, duplicate = false) => call<string>('receipt:html', { saleId, duplicate }),

  // ── Barcode labels (admin only) ──
  labelPrint: (productId: number, copies: number) => call<{ ok: boolean; pdfPath?: string }>('labels:print', { productId, copies }),
  labelPdf: (productId: number, copies: number) => call<{ ok: boolean; pdfPath?: string }>('labels:print', { productId, copies, pdf: true }),

  // ── Backup ──
  backupNow: () => call<BackupRecord>('backup:now'),
  listBackups: () => call<BackupRecord[]>('backup:list'),
  pruneBackups: (retention: number) => call<number>('backup:prune', { retention }),
  verifyBackup: (path: string) => call<{ ok: boolean; error?: string }>('backup:verify', { path }),
  restoreBackup: (path: string) => call<{ restored: boolean }>('backup:restore', { path }),

  // ── Dashboard & audit ──
  dashboard: (range = 'month', from?: string, to?: string) =>
    call<DashboardSummary>('dashboard:summary', { range, from, to }),
  audit: (q = '', limit = 200) => call<{ entries: AuditEntry[]; total: number }>('audit:list', { q, limit }),

  // ── Purchasing ──
  poList: (status = '', q = '') => call<PurchaseOrder[]>('purchase:poList', { status, q }),
  poGet: (id: number) => call<PurchaseOrder>('purchase:poGet', { id }),
  poSave: (input: PurchaseOrderInput) => call<PurchaseOrder>('purchase:poSave', { input }),
  poApprove: (id: number) => call<PurchaseOrder>('purchase:poApprove', { id }),
  poCancel: (id: number) => call<PurchaseOrder>('purchase:poCancel', { id }),
  receiveGoods: (input: GoodsReceiptInput) => call<GoodsReceipt>('purchase:receive', { input }),
  grnList: (f: { supplierId?: number; unpaidOnly?: boolean; q?: string } = {}) => call<GoodsReceipt[]>('purchase:grnList', f),
  paySupplier: (input: SupplierPaymentInput) => call<number>('purchase:paySupplier', { input }),
  purchaseReturn: (input: PurchaseReturnInput) => call<PurchaseReturn>('purchase:return', { input }),
  purchaseReturnList: (supplierId?: number) => call<PurchaseReturn[]>('purchase:returnList', { supplierId }),

  // ── Suppliers ──
  suppliersFull: (q = '') => call<SupplierFull[]>('supplier:listFull', { q }),
  saveSupplierFull: (input: SupplierInput) => call<SupplierFull>('supplier:save', { input }),
  supplierLedger: (id: number) => call<SupplierLedger>('supplier:ledger', { id }),
  supplierStatement: (id: number) => call<string>('supplier:statement', { id }),

  // ── Customers ──
  customersList: (q = '') => call<Customer[]>('customers:list', { q }),
  saveCustomer: (input: CustomerInput) => call<Customer>('customers:save', { input }),
  customerLedger: (id: number) => call<CustomerLedger>('customers:ledger', { id }),
  collectFromCustomer: (input: CollectionInput) => call<number>('customers:collect', { input }),
  customerStatement: (id: number) => call<string>('customers:statement', { id }),

  // ── Sale returns (POS-10) ──
  getReturnable: (saleId: number) =>
    call<{
      saleId: number
      invoiceNo: string
      customerName: string | null
      customerId: number | null
      createdAt: string
      lines: ReturnableLine[]
    }>('returns:getReturnable', { saleId }),
  createReturn: (input: SaleReturnInput) => call<SaleReturn>('returns:create', { input }),
  returnsList: (saleId?: number, q = '') => call<SaleReturn[]>('returns:list', { saleId, q }),

  // ── Cash shifts ──
  activeShift: () => call<CashShiftDetail | null>('shift:active'),
  openShift: (openingCash: number, note: string | null, employeeId: number | null) =>
    call<CashShiftDetail>('shift:open', { openingCash, note, employeeId }),
  closeShift: (shiftId: number, countedCash: number, explanation: string | null) =>
    call<CashShiftDetail>('shift:close', { shiftId, countedCash, explanation }),
  cashMove: (input: CashMovementInput) => call<CashShiftDetail>('shift:cashMove', { input }),
  shiftsList: () => call<CashShiftSummary[]>('shift:list'),
  getShift: (id: number) => call<CashShiftDetail>('shift:get', { id }),

  // ── Employees, attendance & payroll ──
  employeesList: (q = '', includeInactive = true) => call<Employee[]>('employees:list', { q, includeInactive }),
  saveEmployee: (input: EmployeeInput) => call<Employee>('employees:save', { input }),
  offboardEmployee: (id: number, reason: string) => call<Employee>('employees:offboard', { id, reason }),
  attendanceList: (f: { from?: string; to?: string; employeeId?: number } = {}) =>
    call<AttendanceRecord[]>('attendance:list', f),
  saveAttendance: (input: AttendanceInput) => call<AttendanceRecord>('attendance:save', { input }),
  payrollPeriods: () => call<PayrollPeriod[]>('payroll:periods'),
  payrollOpen: (label: string, note: string | null) => call<PayrollPeriod>('payroll:open', { label, note }),
  payrollGet: (id: number) => call<PayrollPeriod>('payroll:get', { id }),
  payrollUpdateSlip: (
    payslipId: number,
    fields: { overtimeHours?: number; allowances?: number; deductions?: number; advances?: number; bonus?: number }
  ) => call<PayrollPeriod>('payroll:updateSlip', { payslipId, fields }),
  payrollApprove: (id: number) => call<PayrollPeriod>('payroll:approve', { id }),
  payrollPay: (id: number, method: 'cash' | 'card' | 'bank' | 'wallet') => call<PayrollPeriod>('payroll:pay', { id, method }),
  payslipText: (payslipId: number) => call<string>('payroll:payslipText', { payslipId }),

  // ── Expenses & finance ──
  expensesList: (f: { from?: string; to?: string; category?: string; status?: string } = {}) =>
    call<Expense[]>('expenses:list', f),
  saveExpense: (input: ExpenseInput) => call<Expense>('expenses:save', { input }),
  payExpense: (id: number, method: 'cash' | 'card' | 'bank' | 'wallet') => call<Expense>('expenses:pay', { id, method }),
  profitAndLoss: (from: string, to: string) => call<ProfitAndLoss>('finance:pl', { from, to }),
  cashFlow: (from: string, to: string) => call<CashFlowReport>('finance:cashflow', { from, to }),
  trialBalance: (asOf: string) =>
    call<{ rows: TrialBalanceRow[]; totalDebit: number; totalCredit: number; balanced: boolean }>('finance:trialBalance', { asOf }),
  journal: (f: { q?: string; from?: string; to?: string; limit?: number; offset?: number } = {}) =>
    call<{ entries: JournalEntryView[]; total: number }>('finance:journal', f),

  // ── Reports ──
  reportsList: () =>
    call<{ id: string; title: string; group: string; dateRange: boolean }[]>('reports:list'),
  runReport: (id: string, from?: string, to?: string, q?: string) =>
    call<{
      id: string
      title: string
      columns: string[]
      rows: (string | number)[][]
      totals: { label: string; value: string | number }[]
    }>('reports:run', { id, from, to, q }),
  exportReportCsv: (id: string, from?: string, to?: string) =>
    call<{ saved: boolean; path?: string }>('reports:exportCsv', { id, from, to })
}

export function onLocked(cb: () => void): () => void {
  if (window.sss?.onLocked) return window.sss.onLocked(cb)
  return () => undefined
}

export function adminAccountInfo(): AdminAccountInfo | null {
  return null
}
