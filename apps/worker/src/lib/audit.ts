import { newId, nowIso } from './ids';

export type ActorType = 'OWNER' | 'AGENT' | 'SYSTEM' | 'WEBHOOK';

export interface AuditEntry {
  actorType: ActorType;
  actorId: string;
  action: string;
  resourceType: string;
  resourceId?: string;
  metadata?: Record<string, unknown>;
}

export async function recordAudit(db: D1Database, entry: AuditEntry): Promise<void> {
  await db
    .prepare(
      `INSERT INTO audit_logs (id, actor_type, actor_id, action, resource_type, resource_id, metadata_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      newId('aud'),
      entry.actorType,
      entry.actorId,
      entry.action,
      entry.resourceType,
      entry.resourceId ?? null,
      JSON.stringify(entry.metadata ?? {}),
      nowIso()
    )
    .run();
}

export async function isGlobalPaused(db: D1Database): Promise<boolean> {
  const row = await db
    .prepare(`SELECT value_json FROM system_settings WHERE key = 'system.global_pause'`)
    .first<{ value_json: string }>();
  if (!row) return false;
  try {
    return JSON.parse(row.value_json) === true;
  } catch {
    return false;
  }
}
