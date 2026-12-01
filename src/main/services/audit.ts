// ─── Audit trail (PRD SYS-04): append-only action log ─────────────────────
import { getDb } from '../db/connection'
import type { AuditEntry } from '../../shared/types'

/** Actor tag set by the auth service on login/logout; '' → 'system'. */
let currentActor = ''

export function setAuditActor(username: string): void {
  currentActor = username
}

export function logAudit(entry: {
  action: string
  entity: string
  entityId?: string | number | null
  oldValue?: unknown
  newValue?: unknown
  reason?: string | null
}): void {
  getDb()
    .prepare(
      `INSERT INTO audit_logs (action, entity, entity_id, old_value, new_value, reason, actor)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      entry.action,
      entry.entity,
      entry.entityId === undefined || entry.entityId === null ? null : String(entry.entityId),
      entry.oldValue === undefined || entry.oldValue === null ? null : JSON.stringify(entry.oldValue),
      entry.newValue === undefined || entry.newValue === null ? null : JSON.stringify(entry.newValue),
      entry.reason ?? null,
      currentActor || 'system'
    )
}

export interface AuditFilter {
  q?: string
  limit?: number
  offset?: number
}

export function listAudit(filter: AuditFilter): { entries: AuditEntry[]; total: number } {
  const limit = Math.min(filter.limit ?? 100, 500)
  const offset = filter.offset ?? 0
  const where: string[] = []
  const params: unknown[] = []
  if (filter.q) {
    where.push('(action LIKE ? OR entity LIKE ? OR reason LIKE ? OR entity_id LIKE ?)')
    const like = `%${filter.q}%`
    params.push(like, like, like, like)
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : ''
  const total = (
    getDb().prepare(`SELECT COUNT(*) AS c FROM audit_logs ${whereSql}`).get(...params) as { c: number }
  ).c
  const entries = getDb()
    .prepare(`SELECT * FROM audit_logs ${whereSql} ORDER BY id DESC LIMIT ? OFFSET ?`)
    .all(...params, limit, offset) as AuditEntry[]
  return { entries, total }
}
