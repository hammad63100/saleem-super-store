// ─── IPC bridge (PRD 8.1): validated channels, DB access stays in main ─────
import { app, dialog, ipcMain } from 'electron'
import type { BrowserWindow } from 'electron'
import { initDatabase, defaultDbPath, closeDatabase } from './db/connection'
import { seedDemoData, isSeeded } from './db/seed'
import * as auth from './services/auth'
import * as settingsSvc from './services/settings'
import * as productsSvc from './services/products'
import * as inventorySvc from './services/inventory'
import * as posSvc from './services/pos'
import * as receiptsSvc from './services/receipts'
import * as backupSvc from './services/backup'
import * as dashboardSvc from './services/dashboard'
import * as purchasingSvc from './services/purchasing'
import * as customersSvc from './services/customers'
import * as shiftsSvc from './services/shifts'
import * as returnsSvc from './services/returns'
import * as employeesSvc from './services/employees'
import * as financeSvc from './services/finance'
import * as reportsSvc from './services/reports'
import * as ledgerSvc from './services/ledger'
import * as labelsSvc from './services/labels'
import { listAudit } from './services/audit'
import { CheckoutError } from './services/pos'
import { RoleError } from './services/auth'
import { writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'

type Payload = Record<string, unknown> & { __token?: string }
type Handler = (payload: Payload) => unknown | Promise<unknown>

export interface IpcContext {
  getMainWindow: () => BrowserWindow | null
}

/**
 * Demo data policy:
 * - packaged production installs start with a CLEAN, empty store (real go-live);
 * - `npm run dev` (unpacked) seeds the demo dataset for evaluation/training;
 * - env overrides: SSS_NO_DEMO_SEED=1 never seeds, SSS_DEMO_SEED=1 always seeds.
 */
function demoSeedAllowed(): boolean {
  if (process.env.SSS_NO_DEMO_SEED === '1') return false
  if (process.env.SSS_DEMO_SEED === '1') return true
  // app.isPackaged is true only in the built installer (production); the dev /
  // preview runs of this repository stay unpacked and keep the demo dataset.
  return !app.isPackaged
}

/** Initialise database (+ demo seed where allowed) and start background jobs. */
export function bootstrapDatabase(): void {
  const dbPath = defaultDbPath(app.getPath('userData'))
  initDatabase(dbPath)
  if (!isSeeded() && !auth.getAccountStatus().hasAccount && demoSeedAllowed()) {
    seedDemoData()
  }
  const s = settingsSvc.getSettings()
  if (s.autoBackupEnabled) {
    backupSvc.startScheduledBackups(app.getPath('userData'), s.autoBackupIntervalHours, s.backupRetention)
  }
}

export function registerIpc(ctx: IpcContext): void {
  const handle = (
    channel: string,
    fn: Handler,
    opts: { auth?: boolean; roles?: Array<'admin' | 'salesperson'> } = {}
  ): void => {
    ipcMain.handle(channel, async (_event, raw: Payload = {}) => {
      try {
        if (opts.auth !== false) {
          auth.requireSession(raw.__token)
          // Role guard: channels restricted to admin reject salesperson sessions.
          if (opts.roles && !opts.roles.includes(auth.currentUser()?.role ?? 'salesperson')) {
            throw new RoleError('This action requires an Admin account. Please sign in as the store owner.')
          }
        }
        const data = await fn(raw)
        return { ok: true, data }
      } catch (err) {
        if (err instanceof Error && /Not authenticated/.test(err.message)) {
          return { ok: false, error: { message: err.message, code: 'UNAUTHENTICATED' } }
        }
        const code =
          err instanceof CheckoutError
            ? err.code
            : err instanceof RoleError
              ? 'FORBIDDEN'
              : undefined
        const message = err instanceof Error ? err.message : 'Unexpected error'
        console.error(`[ipc:${channel}]`, err)
        return { ok: false, error: { message, code } }
      }
    })
  }

  /** Salespersons may only open/print their own invoices. */
  const ownSaleOrThrow = (saleId: number): void => {
    const user = auth.currentUser()
    if (!user || user.role !== 'salesperson') return
    const sale = posSvc.getSale(saleId)
    if (sale.createdBy !== user.username) {
      throw new RoleError('Salespersons can only open invoices they created themselves.')
    }
  }

  // ── Auth (PRD SYS-03) ──
  handle(
    'auth:status',
    () => {
      const acct = auth.getAccountStatus()
      return { needsSetup: !acct.hasAccount, username: acct.username, lastLoginAt: acct.lastLoginAt }
    },
    { auth: false }
  )
  handle(
    'auth:createAdmin',
    (p) => {
      auth.createAdmin(String(p.username ?? ''), String(p.password ?? ''))
      return { ok: true }
    },
    { auth: false }
  )
  handle(
    'auth:login',
    (p) => {
      const result = auth.login(String(p.username ?? ''), String(p.password ?? ''))
      return result
    },
    { auth: false }
  )
  handle('auth:logout', () => {
    auth.logout()
    return true
  })
  handle('auth:me', () => auth.currentUser())
  handle('auth:changePassword', (p) => {
    auth.changePassword(String(p.currentPassword ?? ''), String(p.newPassword ?? ''))
    return true
  })
  handle('app:lock', () => {
    auth.logout()
    return true
  })

  // ── Users & roles (admin only; feature pack: salesperson login) ──
  handle('users:list', () => auth.listUsers(), { roles: ['admin'] })
  handle('users:create', (p) => auth.createUser(p.input as never), { roles: ['admin'] })
  handle(
    'users:resetPassword',
    (p) => {
      auth.resetUserPassword(p.id as number, String(p.newPassword ?? ''))
      return true
    },
    { roles: ['admin'] }
  )
  handle(
    'users:setActive',
    (p) => {
      auth.setUserActive(p.id as number, Boolean(p.active))
      return true
    },
    { roles: ['admin'] }
  )

  // ── Settings (save is admin; read is safe for the POS session) ──
  handle('settings:get', () => settingsSvc.getSettings())
  handle('settings:save', (p) => {
    const saved = settingsSvc.saveSettings((p.values ?? {}) as Record<string, never>)
    const s = settingsSvc.getSettings()
    if (s.autoBackupEnabled) {
      backupSvc.startScheduledBackups(app.getPath('userData'), s.autoBackupIntervalHours, s.backupRetention)
    } else {
      backupSvc.stopScheduledBackups()
    }
    return saved
  }, { roles: ['admin'] })

  // ── Products (PRD INV-01..04) ──
  // Read lookups (get/byBarcode/search) stay open to salespersons so the POS
  // can resolve scans; every catalogue write is admin-only.
  handle('products:list', (p) =>
    productsSvc.listProducts({
      q: (p.q as string) || undefined,
      categoryId: (p.categoryId as number) || undefined,
      activeOnly: Boolean(p.activeOnly),
      includeArchived: Boolean(p.includeArchived)
    })
  )
  handle('products:get', (p) => productsSvc.getProduct(p.id as number))
  handle('products:byBarcode', (p) => productsSvc.getProductByBarcode(String(p.barcode ?? '')))
  handle('products:search', (p) => productsSvc.searchProducts(String(p.q ?? ''), (p.limit as number) || 20))
  handle('products:save', (p) => productsSvc.saveProduct(p.input as never), { roles: ['admin'] })
  handle(
    'products:archive',
    (p) => {
      productsSvc.archiveProduct(p.id as number)
      return true
    },
    { roles: ['admin'] }
  )
  handle(
    'products:restore',
    (p) => {
      productsSvc.restoreProduct(p.id as number)
      return true
    },
    { roles: ['admin'] }
  )
  handle('products:importPreview', (p) => productsSvc.previewImport(String(p.text ?? '')), { roles: ['admin'] })
  handle('products:importApply', (p) => productsSvc.applyImport(String(p.text ?? '')), { roles: ['admin'] })
  handle('products:exportCsv', () => productsSvc.exportProductsCsv(), { roles: ['admin'] })
  handle('products:baseUnits', () => productsSvc.getBaseUnits())

  // ── Reference data (catalogue maintenance → admin) ──
  handle('ref:categories', () => productsSvc.listCategories(), { roles: ['admin'] })
  handle('ref:saveCategory', (p) => productsSvc.saveCategory(String(p.name ?? ''), (p.parentId as number) ?? null), { roles: ['admin'] })
  handle(
    'ref:deleteCategory',
    (p) => {
      productsSvc.deleteCategory(p.id as number)
      return true
    },
    { roles: ['admin'] }
  )
  handle('ref:suppliers', () => productsSvc.listSuppliers(), { roles: ['admin'] })
  handle(
    'ref:saveSupplier',
    (p) => {
      productsSvc.saveSupplier({
        name: String(p.name ?? ''),
        contactPerson: (p.contactPerson as string) ?? null,
        phone: (p.phone as string) ?? null,
        address: (p.address as string) ?? null,
        notes: (p.notes as string) ?? null
      })
      return true
    },
    { roles: ['admin'] }
  )
  handle('ref:taxCategories', () => productsSvc.listTaxCategories(), { roles: ['admin'] })
  handle(
    'ref:saveTaxCategory',
    (p) =>
      productsSvc.saveTaxCategory(
        (p.id as number) ?? null,
        String(p.name ?? ''),
        Number(p.ratePercent ?? 0),
        Boolean(p.isDefault)
      ),
    { roles: ['admin'] }
  )

  // ── Inventory (PRD INV-05..09) — stock control is admin territory ──
  handle('inventory:movements', (p) =>
    inventorySvc.listMovements({
      q: (p.q as string) || undefined,
      productId: (p.productId as number) || undefined,
      type: (p.type as string) || undefined,
      bucket: (p.bucket as string) || undefined,
      from: (p.from as string) || undefined,
      to: (p.to as string) || undefined,
      limit: (p.limit as number) || 200,
      offset: (p.offset as number) || 0
    })
  )
  handle(
    'inventory:adjust',
    (p) => {
      inventorySvc.adjustStock(p.productId as number, Number(p.quantity), String(p.reason ?? ''))
      return true
    },
    { roles: ['admin'] }
  )
  handle(
    'inventory:writeOff',
    (p) => {
      inventorySvc.writeOff(
        p.productId as number,
        Number(p.quantity),
        (p.kind as 'damage' | 'expiry') ?? 'damage',
        String(p.reason ?? ''),
        (p.batchCode as string) ?? null
      )
      return true
    },
    { roles: ['admin'] }
  )
  handle(
    'inventory:quarantineDestroy',
    (p) => {
      inventorySvc.destroyQuarantined(
        p.productId as number,
        Number(p.quantity),
        (p.bucket as 'damaged' | 'expired') ?? 'damaged',
        String(p.reason ?? '')
      )
      return true
    },
    { roles: ['admin'] }
  )
  handle('inventory:alerts', () => inventorySvc.getAlerts(), { roles: ['admin'] })
  handle('inventory:valuation', () => inventorySvc.getValuation(), { roles: ['admin'] })
  handle('inventory:batches', (p) => inventorySvc.getBatchAvailability(p.productId as number))
  handle('inventory:stockTotals', (p) => inventorySvc.getBucketTotals(p.productId as number))
  handle('inventory:counts', () => inventorySvc.listStockCounts(), { roles: ['admin'] })
  handle('inventory:countOpen', (p) => inventorySvc.openStockCount((p.note as string) ?? null), { roles: ['admin'] })
  handle('inventory:countGet', (p) => inventorySvc.getStockCount(p.id as number), { roles: ['admin'] })
  handle(
    'inventory:countSetQty',
    (p) => {
      inventorySvc.setCountedQty(p.countId as number, p.productId as number, (p.countedQty as number) ?? null)
      return true
    },
    { roles: ['admin'] }
  )
  handle('inventory:countApprove', (p) => inventorySvc.approveStockCount(p.id as number), { roles: ['admin'] })
  handle(
    'inventory:countCancel',
    (p) => {
      inventorySvc.cancelStockCount(p.id as number)
      return true
    },
    { roles: ['admin'] }
  )

  // ── POS (PRD POS-01..09) — open to both roles; a salesperson's history is
  // restricted server-side to their own invoices (created_by) ──
  handle('pos:hold', (p) =>
    posSvc.holdCart((p.lines as never) ?? [], (p.customerName as string) ?? null)
  )
  handle('pos:heldList', () => posSvc.listHeld())
  handle('pos:heldResume', (p) => posSvc.resumeHeld(p.saleId as number))
  handle('pos:heldCancel', (p) => {
    posSvc.cancelHeld(p.saleId as number)
    return true
  })
  handle('pos:checkout', (p) => posSvc.checkout(p.request as never))
  handle('pos:salesList', (p) =>
    posSvc.listSales({
      q: (p.q as string) || undefined,
      from: (p.from as string) || undefined,
      to: (p.to as string) || undefined,
      method: (p.method as string) || undefined,
      status: (p.status as string) || undefined,
      createdBy:
        auth.currentUser()?.role === 'salesperson'
          ? auth.currentUser()?.username
          : ((p.createdBy as string) || undefined),
      limit: (p.limit as number) || 100,
      offset: (p.offset as number) || 0
    })
  )
  handle('pos:saleGet', (p) => {
    ownSaleOrThrow(p.id as number)
    return posSvc.getSale(p.id as number)
  })

  // ── Receipts (PRD POS-07, SYS-02) — salespersons print their own invoices ──
  handle('receipt:print', (p) => {
    ownSaleOrThrow(p.saleId as number)
    return receiptsSvc.printReceipt(p.saleId as number, {
      duplicate: Boolean(p.duplicate),
      pdf: Boolean(p.pdf)
    })
  })
  handle('receipt:printers', () => receiptsSvc.getPrintersAsync())
  handle('receipt:html', (p) => {
    ownSaleOrThrow(p.saleId as number)
    const sale = posSvc.getSale(p.saleId as number)
    return receiptsSvc.buildReceiptHtml(sale, { duplicate: Boolean(p.duplicate) })
  })

  // ── Barcode labels (feature pack) — catalogue task → admin ──
  handle(
    'labels:print',
    (p) => labelsSvc.printLabelSheet(p.productId as number, (p.copies as number) || 1, { pdf: Boolean(p.pdf) }),
    { roles: ['admin'] }
  )

  // ── Backup & restore (PRD SYS-05) — admin only ──
  handle('backup:now', () => backupSvc.backupNow(app.getPath('userData'), 'Manual backup'), { roles: ['admin'] })
  handle('backup:list', () => backupSvc.listBackups(), { roles: ['admin'] })
  handle('backup:prune', (p) => backupSvc.pruneBackups(app.getPath('userData'), (p.retention as number) ?? 30), { roles: ['admin'] })
  handle('backup:verify', (p) => backupSvc.verifyBackup(String(p.path ?? '')), { roles: ['admin'] })
  handle(
    'backup:restore',
    async (p) => {
      const path = String(p.path ?? '')
      const win = ctx.getMainWindow()
      const choice = await dialog.showMessageBox(win ?? new (await import('electron')).BrowserWindow(), {
        type: 'warning',
        buttons: ['Cancel', 'Restore & Restart'],
        defaultId: 1,
        title: 'Restore backup',
        message: 'Restore this backup?',
        detail: `The current database will be replaced with:\n${path}\n\nThe application will restart after restoring.`
      })
      if (choice.response !== 1) return { restored: false }
      backupSvc.restoreBackup(path, defaultDbPath(app.getPath('userData')))
      backupSvc.stopScheduledBackups()
      closeDatabase()
      app.relaunch()
      app.exit(0)
      return { restored: true }
    },
    { roles: ['admin'] }
  )

  // ── Dashboard & audit — owner visibility, admin only ──
  handle(
    'dashboard:summary',
    (p) =>
      dashboardSvc.getDashboardSummary(
        (p.range as string) || 'month',
        (p.from as string) || undefined,
        (p.to as string) || undefined
      ),
    { roles: ['admin'] }
  )
  handle(
    'audit:list',
    (p) =>
      listAudit({ q: (p.q as string) || undefined, limit: (p.limit as number) || 100, offset: (p.offset as number) || 0 }),
    { roles: ['admin'] }
  )

  // ── Purchasing (PRD PUR-01..PUR-05) — admin only ──
  handle(
    'purchase:poList',
    (p) =>
      purchasingSvc.listPurchaseOrders({ status: (p.status as string) || undefined, q: (p.q as string) || undefined }),
    { roles: ['admin'] }
  )
  handle('purchase:poGet', (p) => purchasingSvc.getPurchaseOrder(p.id as number), { roles: ['admin'] })
  handle('purchase:poSave', (p) => purchasingSvc.savePurchaseOrder(p.input as never), { roles: ['admin'] })
  handle('purchase:poApprove', (p) => purchasingSvc.approvePurchaseOrder(p.id as number), { roles: ['admin'] })
  handle('purchase:poCancel', (p) => purchasingSvc.cancelPurchaseOrder(p.id as number), { roles: ['admin'] })
  handle('purchase:receive', (p) => purchasingSvc.receiveGoods(p.input as never), { roles: ['admin'] })
  handle(
    'purchase:grnList',
    (p) =>
      purchasingSvc.listGoodsReceipts({
        supplierId: (p.supplierId as number) || undefined,
        unpaidOnly: Boolean(p.unpaidOnly),
        q: (p.q as string) || undefined
      }),
    { roles: ['admin'] }
  )
  handle('purchase:paySupplier', (p) => purchasingSvc.paySupplier(p.input as never), { roles: ['admin'] })
  handle('purchase:return', (p) => purchasingSvc.createPurchaseReturn(p.input as never), { roles: ['admin'] })
  handle(
    'purchase:returnList',
    (p) =>
      purchasingSvc.listPurchaseReturns({ supplierId: (p.supplierId as number) || undefined }),
    { roles: ['admin'] }
  )

  // ── Suppliers (PRD §4.2) — admin only ──
  handle('supplier:listFull', (p) => purchasingSvc.listSuppliersFull((p.q as string) || ''), { roles: ['admin'] })
  handle('supplier:save', (p) => purchasingSvc.saveSupplier(p.input as never), { roles: ['admin'] })
  handle('supplier:ledger', (p) => purchasingSvc.getSupplierLedger(p.id as number), { roles: ['admin'] })
  handle('supplier:statement', (p) => purchasingSvc.supplierStatement(p.id as number), { roles: ['admin'] })

  // ── Customers (PRD CRM-01..CRM-03) — salespersons may read the list (needed
  // to pick a customer for a credit sale); every credit action is admin only ──
  handle('customers:list', (p) => customersSvc.listCustomers((p.q as string) || ''))
  handle('customers:save', (p) => customersSvc.saveCustomer(p.input as never), { roles: ['admin'] })
  handle('customers:ledger', (p) => customersSvc.getCustomerLedger(p.id as number), { roles: ['admin'] })
  handle('customers:collect', (p) => customersSvc.recordCollection(p.input as never), { roles: ['admin'] })
  handle('customers:statement', (p) => customersSvc.customerStatement(p.id as number), { roles: ['admin'] })

  // ── Sale returns (PRD POS-10) — refunds move cash: admin only ──
  handle('returns:getReturnable', (p) => returnsSvc.getReturnableLines(p.saleId as number), { roles: ['admin'] })
  handle('returns:create', (p) => returnsSvc.createSaleReturn(p.input as never), { roles: ['admin'] })
  handle(
    'returns:list',
    (p) =>
      returnsSvc.listSaleReturns({
        saleId: (p.saleId as number) || undefined,
        q: (p.q as string) || undefined
      }),
    { roles: ['admin'] }
  )

  // ── Cash shifts (PRD ACC-01..ACC-04) — admin only ──
  handle('shift:active', () => shiftsSvc.getActiveShift(), { roles: ['admin'] })
  handle(
    'shift:open',
    (p) =>
      shiftsSvc.openShift(
        Number(p.openingCash ?? 0),
        (p.note as string) ?? null,
        (p.employeeId as number) ?? null
      ),
    { roles: ['admin'] }
  )
  handle(
    'shift:close',
    (p) => shiftsSvc.closeShift(p.shiftId as number, Number(p.countedCash ?? 0), (p.explanation as string) ?? null),
    { roles: ['admin'] }
  )
  handle('shift:cashMove', (p) => shiftsSvc.cashMove(p.input as never), { roles: ['admin'] })
  handle('shift:list', () => shiftsSvc.listShifts(), { roles: ['admin'] })
  handle('shift:get', (p) => shiftsSvc.getShift(p.id as number), { roles: ['admin'] })

  // ── Employees, attendance & payroll (PRD HR-01..HR-05) — admin only ──
  handle(
    'employees:list',
    (p) =>
      employeesSvc.listEmployees((p.q as string) || '', p.includeInactive !== false),
    { roles: ['admin'] }
  )
  handle('employees:save', (p) => employeesSvc.saveEmployee(p.input as never), { roles: ['admin'] })
  handle('employees:offboard', (p) => employeesSvc.offboardEmployee(p.id as number, (p.reason as string) || ''), { roles: ['admin'] })
  handle(
    'attendance:list',
    (p) =>
      employeesSvc.listAttendance({
        from: (p.from as string) || undefined,
        to: (p.to as string) || undefined,
        employeeId: (p.employeeId as number) || undefined
      }),
    { roles: ['admin'] }
  )
  handle('attendance:save', (p) => employeesSvc.saveAttendance(p.input as never), { roles: ['admin'] })
  handle('payroll:periods', () => employeesSvc.listPayrollPeriods(), { roles: ['admin'] })
  handle('payroll:open', (p) => employeesSvc.openPayrollPeriod((p.label as string) || '', (p.note as string) ?? null), { roles: ['admin'] })
  handle('payroll:get', (p) => employeesSvc.getPayrollPeriod(p.id as number), { roles: ['admin'] })
  handle('payroll:updateSlip', (p) => employeesSvc.updatePayslip(p.payslipId as number, p.fields as never), { roles: ['admin'] })
  handle('payroll:approve', (p) => employeesSvc.approvePayrollPeriod(p.id as number), { roles: ['admin'] })
  handle(
    'payroll:pay',
    (p) =>
      employeesSvc.payPayrollPeriod(p.id as number, (p.method as 'cash' | 'card' | 'bank' | 'wallet') || 'cash'),
    { roles: ['admin'] }
  )
  handle('payroll:payslipText', (p) => employeesSvc.payslipText(p.payslipId as number), { roles: ['admin'] })

  // ── Expenses (PRD FIN-01) — admin only ──
  handle(
    'expenses:list',
    (p) =>
      financeSvc.listExpenses({
        from: (p.from as string) || undefined,
        to: (p.to as string) || undefined,
        category: (p.category as string) || undefined,
        status: (p.status as string) || undefined
      }),
    { roles: ['admin'] }
  )
  handle('expenses:save', (p) => financeSvc.saveExpense(p.input as never), { roles: ['admin'] })
  handle(
    'expenses:pay',
    (p) => financeSvc.payExpense(p.id as number, (p.method as 'cash' | 'card' | 'bank' | 'wallet') || 'cash'),
    { roles: ['admin'] }
  )

  // ── Finance: P&L, cash flow, trial balance, journal (FIN-02..FIN-06) ──
  handle(
    'finance:pl',
    (p) => financeSvc.getProfitAndLoss((p.from as string) || '', (p.to as string) || ''),
    { roles: ['admin'] }
  )
  handle(
    'finance:cashflow',
    (p) => financeSvc.getCashFlow((p.from as string) || '', (p.to as string) || ''),
    { roles: ['admin'] }
  )
  handle(
    'finance:trialBalance',
    (p) => financeSvc.getTrialBalance((p.asOf as string) || new Date().toISOString().slice(0, 10)),
    { roles: ['admin'] }
  )
  handle(
    'finance:journal',
    (p) =>
      ledgerSvc.listJournal({
        q: (p.q as string) || undefined,
        from: (p.from as string) || undefined,
        to: (p.to as string) || undefined,
        limit: (p.limit as number) || 60,
        offset: (p.offset as number) || 0
      }),
    { roles: ['admin'] }
  )

  // ── Reports (PRD REP-01..REP-03) — admin only ──
  handle('reports:list', () => reportsSvc.listReports(), { roles: ['admin'] })
  handle(
    'reports:run',
    (p) =>
      reportsSvc.runReport((p.id as string) || '', {
        from: (p.from as string) || undefined,
        to: (p.to as string) || undefined,
        q: (p.q as string) || undefined,
        limit: (p.limit as number) || undefined
      }),
    { roles: ['admin'] }
  )
  handle(
    'reports:exportCsv',
    async (p) => {
      const id = String(p.id ?? '')
      const csv = reportsSvc.reportToCsv(id, {
        from: (p.from as string) || undefined,
        to: (p.to as string) || undefined,
        q: (p.q as string) || undefined
      })
      const defaultName = `${id}-${new Date().toISOString().slice(0, 10)}.csv`
      const win = ctx.getMainWindow()
      let target: string | null = null
      if (win) {
        const choice = await dialog.showSaveDialog(win, {
          title: 'Export report as CSV',
          defaultPath: defaultName,
          filters: [{ name: 'CSV file', extensions: ['csv'] }]
        })
        if (choice.canceled || !choice.filePath) return { saved: false }
        target = choice.filePath
      } else {
        const dir = join(app.getPath('userData'), 'exports')
        mkdirSync(dir, { recursive: true })
        target = join(dir, defaultName)
      }
      writeFileSync(target, csv, 'utf8')
      return { saved: true, path: target }
    },
    { roles: ['admin'] }
  )
}
