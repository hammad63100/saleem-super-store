// ─── SQLite connection + helpers (better-sqlite3, main process only) ───────
import Database from 'better-sqlite3'
import { mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { runMigrations } from './migrations'

export type DB = Database.Database

let db: DB | null = null

export function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100
}

export function nowIso(): string {
  return new Date().toISOString()
}

export function initDatabase(dbPath: string): DB {
  if (db) return db
  mkdirSync(dirname(dbPath), { recursive: true })
  db = new Database(dbPath)
  runMigrations(db)
  return db
}

export function getDb(): DB {
  if (!db) throw new Error('Database not initialised. Call initDatabase() first.')
  return db
}

export function closeDatabase(): void {
  if (db) {
    // Idempotent: safe to call after restoreBackup already closed the handle.
    if (db.open) db.close()
    db = null
  }
}

export function defaultDbPath(userDataDir: string): string {
  return join(userDataDir, 'saleem-super-store.db')
}

/** Run fn inside a single SQLite transaction; rolls back on error. */
export function inTransaction<T>(fn: () => T): T {
  const database = getDb()
  const tx = database.transaction(fn) as () => T
  return tx()
}
