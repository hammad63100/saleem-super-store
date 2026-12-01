// ─── Backup & restore (PRD SYS-05, SYS-06) ─────────────────────────────────
// VACUUM INTO produces a consistent, compact, WAL-safe copy synchronously.
// Restore verifies integrity first; every backup/restore is audited.
import Database from 'better-sqlite3'
import { existsSync, mkdirSync, readdirSync, statSync, unlinkSync, copyFileSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { getDb } from '../db/connection'
import { logAudit } from './audit'
import type { BackupRecord } from '../../shared/types'

let scheduledTimer: NodeJS.Timeout | null = null

/** Directory where backup files live: <baseDir>/backups (baseDir = userData). */
export function backupsDir(baseDir: string): string {
  return join(baseDir, 'backups')
}

export function backupNow(baseDir: string, note?: string, type: 'manual' | 'scheduled' = 'manual'): BackupRecord {
  const dir = backupsDir(baseDir)
  mkdirSync(dir, { recursive: true })
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const filename = `sss-backup-${stamp}.db`
  const dest = join(dir, filename)
  getDb().prepare(`VACUUM INTO '${dest.replace(/'/g, "''")}'`).run()
  const size = statSync(dest).size
  const info = getDb()
    .prepare('INSERT INTO backups (type, filename, path, size_bytes, status, note) VALUES (?, ?, ?, ?, ?, ?)')
    .run(type, filename, dest, size, 'ok', note ?? null)
  logAudit({
    action: type === 'manual' ? 'backup.manual' : 'backup.scheduled',
    entity: 'backup',
    entityId: Number(info.lastInsertRowid),
    newValue: { filename, size }
  })
  return rowToBackup(
    getDb().prepare('SELECT * FROM backups WHERE id = ?').get(info.lastInsertRowid) as Parameters<typeof rowToBackup>[0]
  )
}

/** Map a raw backups row (snake_case) to the BackupRecord contract. */
function rowToBackup(r: {
  id: number
  ts: string
  type: string
  filename: string
  path: string
  size_bytes: number
  status: string
  note: string | null
}): BackupRecord {
  return {
    id: r.id,
    ts: r.ts,
    type: r.type,
    filename: r.filename,
    path: r.path,
    sizeBytes: r.size_bytes,
    status: r.status,
    note: r.note
  }
}

export function listBackups(): BackupRecord[] {
  return (
    getDb()
      .prepare('SELECT * FROM backups ORDER BY id DESC LIMIT 200')
      .all() as unknown as Parameters<typeof rowToBackup>[0][]
  ).map(rowToBackup)
}

/** Enforce retention: keep only the N newest backup files on disk. */
export function pruneBackups(baseDir: string, retention: number): number {
  if (retention <= 0) return 0
  const dir = backupsDir(baseDir)
  if (!existsSync(dir)) return 0
  const files = readdirSync(dir)
    .filter((f) => f.startsWith('sss-backup-') && f.endsWith('.db'))
    .map((f) => ({ f, mtime: statSync(join(dir, f)).mtimeMs }))
    .sort((a, b) => b.mtime - a.mtime)
  let removed = 0
  for (const file of files.slice(retention)) {
    try {
      unlinkSync(join(dir, file.f))
      removed++
    } catch {
      /* ignore */
    }
  }
  return removed
}

/** Verify a backup file is a healthy SQLite database with our schema. */
export function verifyBackup(filePath: string): { ok: boolean; error?: string } {
  try {
    const test = new Database(filePath, { readonly: true })
    try {
      const row = test.pragma('integrity_check', { simple: true })
      if (row !== 'ok') return { ok: false, error: `Integrity check failed: ${String(row)}` }
      const table = test.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='sales'").get()
      if (!table) return { ok: false, error: 'Not a Saleem Super Store database (schema missing).' }
      return { ok: true }
    } finally {
      test.close()
    }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}

/**
 * Restore a verified backup over the live database file. The connection is
 * closed; the main process must relaunch the app to reopen the database.
 */
export function restoreBackup(backupPath: string, liveDbPath: string): void {
  if (!existsSync(backupPath)) throw new Error('Backup file not found.')
  const check = verifyBackup(backupPath)
  if (!check.ok) throw new Error(`Backup rejected: ${check.error}`)
  const tmp = `${liveDbPath}.restore-tmp`
  copyFileSync(backupPath, tmp)
  logAudit({ action: 'backup.restored', entity: 'backup', newValue: { backupPath } })
  getDb().prepare('SELECT 1').get() // ensure connection works before swap
  ;(getDb() as unknown as { close(): void }).close()
  renameSync(tmp, liveDbPath)
  for (const suffix of ['-wal', '-shm']) {
    const side = liveDbPath + suffix
    if (existsSync(side)) unlinkSync(side)
  }
}

/** Scheduled backups: simple interval timer managed by the main process. */
export function startScheduledBackups(baseDir: string, intervalHours: number, retention: number): void {
  stopScheduledBackups()
  if (intervalHours <= 0) return
  const hoursMs = Math.max(intervalHours, 1) * 3_600_000
  scheduledTimer = setInterval(() => {
    try {
      backupNow(baseDir, 'Automatic backup', 'scheduled')
      pruneBackups(baseDir, retention)
    } catch (err) {
      console.error('Scheduled backup failed:', err)
    }
  }, hoursMs)
  scheduledTimer.unref()
}

export function stopScheduledBackups(): void {
  if (scheduledTimer) {
    clearInterval(scheduledTimer)
    scheduledTimer = null
  }
}
