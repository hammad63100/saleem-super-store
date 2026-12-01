// ─── Store settings (PRD SYS-01, SYS-02) ────────────────────────────────────
import { getDb } from '../db/connection'
import type { StoreSettings } from '../../shared/types'

export const DEFAULT_SETTINGS: StoreSettings = {
  storeName: 'Saleem Super Store',
  storeAddress: 'Main Bazaar Road, Pakistan',
  storePhone: '',
  currency: 'PKR',
  receiptFooter: 'Thank you for shopping with us!',
  invoicePrefix: 'SSS',
  receiptPaper: 'thermal80',
  printerName: '',
  idleLockMinutes: 15,
  autoBackupEnabled: true,
  autoBackupIntervalHours: 24,
  backupRetention: 30,
  backupDir: '',
  expiryWarningDays: 30,
  lowStockAlertsEnabled: true,
  allowBelowCostSale: false,
  blockNegativeStock: true,
  creditDueDays: 30,
  cashDiffTolerance: 50,
  blindCashCount: false
}

export function getSettings(): StoreSettings {
  const rows = getDb().prepare('SELECT key, value FROM settings').all() as { key: string; value: string }[]
  const map = new Map(rows.map((r) => [r.key, r.value]))
  const merged: Record<string, unknown> = { ...DEFAULT_SETTINGS }
  for (const [k, v] of map) {
    if (k in DEFAULT_SETTINGS) {
      const def = (DEFAULT_SETTINGS as unknown as Record<string, unknown>)[k]
      if (typeof def === 'boolean') merged[k] = v === 'true' || v === '1'
      else if (typeof def === 'number') merged[k] = Number(v)
      else merged[k] = v
    }
  }
  return merged as unknown as StoreSettings
}

export function saveSettings(partial: Partial<StoreSettings>): StoreSettings {
  const current = getSettings()
  const next = { ...current, ...partial }
  const stmt = getDb().prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  )
  const apply = getDb().transaction(() => {
    for (const [k, v] of Object.entries(next)) {
      if (!(k in DEFAULT_SETTINGS)) continue
      stmt.run(k, String(v))
    }
  })
  apply()
  return getSettings()
}

export function nextInvoiceNo(): string {
  // Must be called inside the surrounding checkout transaction.
  const db = getDb()
  const prefix = getSettings().invoicePrefix || 'SSS'
  const row = db.prepare("SELECT value FROM counters WHERE name = 'invoice'").get() as
    | { value: number }
    | undefined
  const next = (row?.value ?? 0) + 1
  if (row) {
    db.prepare("UPDATE counters SET value = ? WHERE name = 'invoice'").run(next)
  } else {
    db.prepare("INSERT INTO counters (name, value) VALUES ('invoice', ?)").run(next)
  }
  return `${prefix}-${String(next).padStart(6, '0')}`
}
