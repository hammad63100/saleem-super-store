// ─── Preload bridge (PRD 8.1): contextIsolation on, validated channel list ──
// The renderer gets exactly one function: invoke(channel, payload).
// Only whitelisted channels pass through to the main process.
import { contextBridge, ipcRenderer } from 'electron'

const CHANNELS: string[] = [
  'auth:status',
  'auth:createAdmin',
  'auth:login',
  'auth:logout',
  'auth:me',
  'auth:changePassword',
  'app:lock',
  'users:list',
  'users:create',
  'users:resetPassword',
  'users:setActive',
  'settings:get',
  'settings:save',
  'products:list',
  'products:get',
  'products:byBarcode',
  'products:search',
  'products:save',
  'products:archive',
  'products:restore',
  'products:importPreview',
  'products:importApply',
  'products:exportCsv',
  'products:baseUnits',
  'ref:categories',
  'ref:saveCategory',
  'ref:deleteCategory',
  'ref:suppliers',
  'ref:saveSupplier',
  'ref:taxCategories',
  'ref:saveTaxCategory',
  'inventory:movements',
  'inventory:adjust',
  'inventory:writeOff',
  'inventory:quarantineDestroy',
  'inventory:alerts',
  'inventory:valuation',
  'inventory:batches',
  'inventory:stockTotals',
  'inventory:counts',
  'inventory:countOpen',
  'inventory:countGet',
  'inventory:countSetQty',
  'inventory:countApprove',
  'inventory:countCancel',
  'pos:hold',
  'pos:heldList',
  'pos:heldResume',
  'pos:heldCancel',
  'pos:checkout',
  'pos:salesList',
  'pos:saleGet',
  'receipt:print',
  'receipt:printers',
  'receipt:html',
  'labels:print',
  'backup:now',
  'backup:list',
  'backup:prune',
  'backup:verify',
  'backup:restore',
  'dashboard:summary',
  'audit:list',
  // Phase 2 — Operations
  'purchase:poList',
  'purchase:poGet',
  'purchase:poSave',
  'purchase:poApprove',
  'purchase:poCancel',
  'purchase:receive',
  'purchase:grnList',
  'purchase:paySupplier',
  'purchase:return',
  'purchase:returnList',
  'supplier:listFull',
  'supplier:save',
  'supplier:ledger',
  'supplier:statement',
  'customers:list',
  'customers:save',
  'customers:ledger',
  'customers:collect',
  'customers:statement',
  'returns:getReturnable',
  'returns:create',
  'returns:list',
  'shift:active',
  'shift:open',
  'shift:close',
  'shift:cashMove',
  'shift:list',
  'shift:get',
  // Phase 3 — Management
  'employees:list',
  'employees:save',
  'employees:offboard',
  'attendance:list',
  'attendance:save',
  'payroll:periods',
  'payroll:open',
  'payroll:get',
  'payroll:updateSlip',
  'payroll:approve',
  'payroll:pay',
  'payroll:payslipText',
  'expenses:list',
  'expenses:save',
  'expenses:pay',
  'finance:pl',
  'finance:cashflow',
  'finance:trialBalance',
  'finance:journal',
  'reports:list',
  'reports:run',
  'reports:exportCsv'
]

export interface IpcEnvelope<T> {
  ok: boolean
  data?: T
  error?: { message: string; code?: string }
}

async function invoke<T>(channel: string, payload?: Record<string, unknown>): Promise<T> {
  if (!CHANNELS.includes(channel)) {
    throw new Error(`Blocked IPC channel: ${channel}`)
  }
  const envelope = (await ipcRenderer.invoke(channel, payload ?? {})) as IpcEnvelope<T>
  if (!envelope.ok) {
    const err = new Error(envelope.error?.message ?? 'Unknown error') as Error & { code?: string }
    err.code = envelope.error?.code
    throw err
  }
  return envelope.data as T
}

const api = {
  invoke,
  onLocked: (callback: () => void): (() => void) => {
    const listener = (): void => callback()
    ipcRenderer.on('app:locked', listener)
    return () => ipcRenderer.removeListener('app:locked', listener)
  }
}

export type SssApi = typeof api

contextBridge.exposeInMainWorld('sss', api)
