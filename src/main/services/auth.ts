// ─── Authentication & roles (PRD SYS-03 + feature pack) ─────────────────────
// Salted scrypt password hashes per user; session token held in the main
// process only. Two roles: 'admin' (full system) and 'salesperson' (POS +
// own invoice history only). Idle lock enforced by the main process.
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'
import { getDb } from '../db/connection'
import { logAudit, setAuditActor } from './audit'
import type { AdminAccountInfo, AppUser, SessionUser, UserInput, UserRole } from '../../shared/types'

interface UserRow {
  id: number
  username: string
  display_name: string
  role: UserRole
  password_hash: string
  salt: string
  is_active: number
  last_login_at: string | null
}

let sessionToken: string | null = null
let sessionUser: SessionUser | null = null
let lastActivity = Date.now()

function hashPassword(password: string, salt: string): string {
  return scryptSync(password, salt, 64).toString('hex')
}

function mapUser(row: UserRow): AppUser {
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    role: row.role,
    isActive: row.is_active,
    lastLoginAt: row.last_login_at,
    createdAt: ''
  }
}

/** First-run setup is needed until an active admin user exists. */
export function getAccountStatus(): AdminAccountInfo {
  const row = getDb()
    .prepare("SELECT username, last_login_at FROM users WHERE role = 'admin' AND is_active = 1 ORDER BY id LIMIT 1")
    .get() as { username: string; last_login_at: string | null } | undefined
  if (!row) return { username: '', hasAccount: false, lastLoginAt: null }
  return { username: row.username, hasAccount: true, lastLoginAt: row.last_login_at }
}

/** Create the first admin account (first-run setup screen). */
export function createAdmin(username: string, password: string): void {
  if (!username || username.trim().length < 3) throw new Error('Username must be at least 3 characters.')
  if (!password || password.length < 6) throw new Error('Password must be at least 6 characters.')
  const db = getDb()
  if (db.prepare("SELECT 1 FROM users WHERE role = 'admin'").get()) {
    throw new Error('An admin account already exists.')
  }
  const salt = randomBytes(16).toString('hex')
  db.prepare(
    "INSERT INTO users (username, display_name, role, password_hash, salt) VALUES (?, ?, 'admin', ?, ?)"
  ).run(username.trim(), username.trim(), hashPassword(password, salt), salt)
  logAudit({ action: 'admin.created', entity: 'users', newValue: { username: username.trim(), role: 'admin' } })
}

export function login(username: string, password: string): { token: string; username: string; displayName: string; role: UserRole } {
  const row = getDb()
    .prepare('SELECT * FROM users WHERE username = ?')
    .get(String(username ?? '').trim()) as UserRow | undefined
  if (!row) throw new Error('Invalid username or password.')
  const hash = hashPassword(String(password ?? ''), row.salt)
  const expected = Buffer.from(row.password_hash, 'hex')
  const actual = Buffer.from(hash, 'hex')
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
    throw new Error('Invalid username or password.')
  }
  if (!row.is_active) throw new Error('This account has been deactivated. Ask the store owner to reactivate it.')
  getDb()
    .prepare("UPDATE users SET last_login_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?")
    .run(row.id)
  sessionToken = randomBytes(32).toString('hex')
  sessionUser = { id: row.id, username: row.username, displayName: row.display_name, role: row.role }
  lastActivity = Date.now()
  setAuditActor(row.username)
  logAudit({ action: 'user.login', entity: 'users', entityId: row.id, newValue: { username: row.username, role: row.role } })
  return { token: sessionToken, username: row.username, displayName: row.display_name, role: row.role }
}

export function logout(): void {
  if (sessionToken) logAudit({ action: 'user.logout', entity: 'users', entityId: sessionUser?.id ?? null })
  sessionToken = null
  sessionUser = null
  setAuditActor('')
}

export function isAuthenticated(): boolean {
  return sessionToken !== null
}

/** Signed-in user (id, username, display name, role) or null. */
export function currentUser(): SessionUser | null {
  return sessionUser
}

export function touchActivity(): void {
  lastActivity = Date.now()
}

export function idleSeconds(_idleLockMinutes: number): number {
  if (!sessionToken) return 0
  return Math.floor((Date.now() - lastActivity) / 1000)
}

export function shouldLock(idleLockMinutes: number): boolean {
  if (!sessionToken) return false
  const limitMs = Math.max(idleLockMinutes, 0) * 60_000
  if (limitMs === 0) return false
  return Date.now() - lastActivity > limitMs
}

export function changePassword(currentPassword: string, newPassword: string): void {
  if (!sessionUser) throw new Error('Not authenticated. Please sign in again.')
  const row = getDb().prepare('SELECT * FROM users WHERE id = ?').get(sessionUser.id) as UserRow
  const hash = hashPassword(currentPassword, row.salt)
  if (hash !== row.password_hash) throw new Error('Current password is incorrect.')
  if (!newPassword || newPassword.length < 6) throw new Error('New password must be at least 6 characters.')
  const salt = randomBytes(16).toString('hex')
  getDb()
    .prepare(
      "UPDATE users SET password_hash = ?, salt = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?"
    )
    .run(hashPassword(newPassword, salt), salt, sessionUser.id)
  logAudit({ action: 'user.password_changed', entity: 'users', entityId: sessionUser.id })
}

export function requireSession(token?: string | null): void {
  if (!sessionToken || !token || token !== sessionToken) {
    throw new Error('Not authenticated. Please sign in again.')
  }
}

/**
 * Role guard for privileged IPC channels. Throws a FORBIDDEN-marked error the
 * IPC layer translates for the renderer; salespersons can only reach POS,
 * own-invoice and receipt channels.
 */
export function requireRole(role: UserRole): void {
  if (!sessionUser) throw new Error('Not authenticated. Please sign in again.')
  if (sessionUser.role !== role) {
    throw new RoleError(`This action requires the ${role === 'admin' ? 'Admin' : role} account. Please sign in with an admin account.`)
  }
}

export class RoleError extends Error {
  code = 'FORBIDDEN'
}

/** Username recorded on documents (invoices, movements) — falls back to 'admin'. */
export function currentActor(): string {
  return sessionUser?.username ?? 'admin'
}

// ── User management (admin only; PRD SYS-03 multi-user extension) ──────────

export function listUsers(): AppUser[] {
  const rows = getDb()
    .prepare('SELECT id, username, display_name, role, password_hash, salt, is_active, last_login_at, created_at FROM users ORDER BY role, username')
    .all() as (UserRow & { created_at: string })[]
  return rows.map((r) => ({ ...mapUser(r), createdAt: r.created_at }))
}

export function createUser(input: UserInput): AppUser {
  const username = String(input.username ?? '').trim()
  const displayName = String(input.displayName ?? '').trim() || username
  const password = String(input.password ?? '')
  const role: UserRole = input.role === 'salesperson' ? 'salesperson' : 'admin'
  if (username.length < 3) throw new Error('Username must be at least 3 characters.')
  if (password.length < 6) throw new Error('Password must be at least 6 characters.')
  const db = getDb()
  if (db.prepare('SELECT 1 FROM users WHERE username = ?').get(username)) {
    throw new Error(`Username "${username}" is already taken.`)
  }
  const salt = randomBytes(16).toString('hex')
  const info = db
    .prepare('INSERT INTO users (username, display_name, role, password_hash, salt) VALUES (?, ?, ?, ?, ?)')
    .run(username, displayName, role, hashPassword(password, salt), salt) as { lastInsertRowid: number | bigint }
  logAudit({ action: 'user.created', entity: 'users', entityId: Number(info.lastInsertRowid), newValue: { username, displayName, role } })
  return getUser(Number(info.lastInsertRowid))
}

function getUser(id: number): AppUser {
  const row = getDb().prepare('SELECT * FROM users WHERE id = ?').get(id) as UserRow | undefined
  if (!row) throw new Error('User not found.')
  return mapUser(row)
}

export function resetUserPassword(userId: number, newPassword: string): void {
  if (!newPassword || newPassword.length < 6) throw new Error('Password must be at least 6 characters.')
  const row = getDb().prepare('SELECT * FROM users WHERE id = ?').get(userId) as UserRow | undefined
  if (!row) throw new Error('User not found.')
  const salt = randomBytes(16).toString('hex')
  getDb()
    .prepare("UPDATE users SET password_hash = ?, salt = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?")
    .run(hashPassword(newPassword, salt), salt, userId)
  logAudit({ action: 'user.password_reset', entity: 'users', entityId: userId, newValue: { username: row.username } })
}

export function setUserActive(userId: number, active: boolean): void {
  const db = getDb()
  const row = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as UserRow | undefined
  if (!row) throw new Error('User not found.')
  if (!active && row.id === sessionUser?.id) {
    throw new Error('You cannot deactivate the account you are signed in with.')
  }
  if (!active && row.role === 'admin') {
    const admins = db.prepare("SELECT COUNT(*) AS c FROM users WHERE role = 'admin' AND is_active = 1").get() as { c: number }
    if (admins.c <= 1) throw new Error('At least one active admin account must remain.')
  }
  db.prepare('UPDATE users SET is_active = ? WHERE id = ?').run(active ? 1 : 0, userId)
  logAudit({ action: active ? 'user.activated' : 'user.deactivated', entity: 'users', entityId: userId, newValue: { username: row.username } })
}
