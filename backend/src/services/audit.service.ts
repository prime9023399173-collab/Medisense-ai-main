import type { DbClient } from '../db/tenant-manager.js';
import { generateId, sha256Hex } from '../security/crypto.js';

export interface AuditEntryInput {
  hospitalId: string;
  actorUserId?: string | null;
  actorRole?: string | null;
  action: string;
  resourceType: string;
  resourceId?: string | null;
  outcome?: 'success' | 'failure' | 'denied';
  ipAddress?: string | null;
  metadata?: Record<string, unknown>;
}

/**
 * Scrub potentially sensitive keys before persisting audit metadata.
 * Never logs complete patient records, passwords, OTPs, tokens, or API keys.
 */
function sanitizeMetadata(input?: Record<string, unknown>): Record<string, unknown> {
  if (!input) return {};
  const blocked = /password|token|secret|otp|apikey|api_key|authorization|hash/i;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(input)) {
    if (blocked.test(k)) {
      out[k] = '[REDACTED]';
    } else if (typeof v === 'string' && v.length > 300) {
      out[k] = `${v.slice(0, 300)}...`;
    } else {
      out[k] = v;
    }
  }
  return out;
}

export async function recordAudit(db: DbClient, entry: AuditEntryInput): Promise<void> {
  try {
    const prevRes = await db.query<{ entry_hash: string | null }>(
      'SELECT entry_hash FROM audit_logs ORDER BY created_at DESC LIMIT 1'
    );
    const prevHash = prevRes.rows[0]?.entry_hash || 'GENESIS';
    const id = generateId('aud');
    const createdAt = new Date().toISOString();
    const safeMeta = JSON.stringify(sanitizeMetadata(entry.metadata));
    const payloadStr = [
      id,
      entry.hospitalId,
      entry.actorUserId || '',
      entry.actorRole || '',
      entry.action,
      entry.resourceType,
      entry.resourceId || '',
      entry.outcome || 'success',
      safeMeta,
      prevHash,
      createdAt,
    ].join('|');
    const entryHash = sha256Hex(payloadStr);

    await db.query(
      `INSERT INTO audit_logs
       (id, hospital_id, actor_user_id, actor_role, action, resource_type, resource_id, outcome, ip_address, metadata_json, prev_hash, entry_hash, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
      [
        id,
        entry.hospitalId,
        entry.actorUserId || null,
        entry.actorRole || null,
        entry.action,
        entry.resourceType,
        entry.resourceId || null,
        entry.outcome || 'success',
        entry.ipAddress || null,
        safeMeta,
        prevHash,
        entryHash,
        createdAt,
      ]
    );
  } catch (err) {
    console.error('[AUDIT_ERROR]', err instanceof Error ? err.message : err);
  }
}
