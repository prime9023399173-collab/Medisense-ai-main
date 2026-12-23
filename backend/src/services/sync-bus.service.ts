import type { DbClient } from '../db/tenant-manager.js';
import { generateId } from '../security/crypto.js';

export type SyncSubscriber = {
  hospitalId: string;
  userId: string;
  role: string;
  send: (event: string, data: unknown) => void;
};

// Strictly hospital-scoped in-memory SSE hub.
// Persistence ALWAYS happens first in `sync_outbox_events` / `notifications` inside the hospital's DB.
const liveSubscribers = new Set<SyncSubscriber>();

export function subscribeLiveChannel(sub: SyncSubscriber): () => void {
  liveSubscribers.add(sub);
  return () => {
    liveSubscribers.delete(sub);
  };
}

export function broadcastToHospital(
  hospitalId: string,
  eventName: string,
  payload: unknown,
  opts: { targetRoles?: string[]; targetUserId?: string | null } = {}
) {
  let deliveredCount = 0;
  for (const sub of liveSubscribers) {
    if (sub.hospitalId !== hospitalId) continue;
    const roleMatch = !opts.targetRoles || opts.targetRoles.length === 0 || opts.targetRoles.includes(sub.role);
    const userMatch = !opts.targetUserId || sub.userId === opts.targetUserId || (opts.targetRoles && opts.targetRoles.includes(sub.role));
    if (roleMatch && userMatch) {
      try {
        sub.send(eventName, payload);
        deliveredCount += 1;
      } catch {
        liveSubscribers.delete(sub);
      }
    }
  }
  return deliveredCount;
}

export interface DomainEventInput {
  hospitalId: string;
  entityType:
    | 'patient'
    | 'appointment'
    | 'opd_visit'
    | 'admission'
    | 'clinical_note'
    | 'prescription'
    | 'lab_request'
    | 'lab_result'
    | 'vitals'
    | 'nursing_note'
    | 'daily_record'
    | 'doctor_instruction'
    | 'mar'
    | 'discharge_summary'
    | 'bill'
    | 'payment'
    | 'insurance_policy'
    | 'claim'
    | 'document'
    | 'workflow'
    | 'bed'
    | 'staff'
    | 'consent';
  entityId: string;
  action: string;
  entityVersion?: number;
  patientId?: string | null;
  admissionId?: string | null;
  actorUserId?: string | null;
  actorRole?: string | null;
  targetRoles: string[];
  targetUserId?: string | null;
  summary: string;
  payload?: Record<string, unknown>;
  idempotencyKey?: string | null;
}

/**
 * Central DB-Backed Live Synchronisation Publisher.
 * 1. Deduplicates by `idempotencyKey`.
 * 2. Persists durably in the hospital's own `sync_outbox_events` table BEFORE broadcast.
 * 3. Broadcasts strictly within the same `hospitalId` to authorized `targetRoles`.
 * 4. Marks delivery status so failed/restarted nodes can recover via `processPendingOutbox`.
 */
export async function publishDomainEvent(db: DbClient, input: DomainEventInput) {
  if (input.idempotencyKey) {
    const dup = await db.query('SELECT * FROM sync_outbox_events WHERE idempotency_key = $1', [input.idempotencyKey]);
    if (dup.rows[0]) {
      return { event: dup.rows[0], deduplicated: true };
    }
  }

  const eventId = generateId('evt');
  const now = new Date().toISOString();
  const targetRolesJson = JSON.stringify(Array.from(new Set(input.targetRoles)));
  const payloadJson = JSON.stringify(input.payload || {});

  const insRes = await db.query<any>(
    `INSERT INTO sync_outbox_events
     (event_id, idempotency_key, hospital_id, entity_type, entity_id, action, entity_version, patient_id, admission_id,
      actor_user_id, actor_role, target_roles_json, summary, payload_json, delivery_status, retry_count, created_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,'pending',0,$15)
     RETURNING *`,
    [
      eventId,
      input.idempotencyKey || null,
      input.hospitalId,
      input.entityType,
      input.entityId,
      input.action,
      input.entityVersion ?? 1,
      input.patientId || null,
      input.admissionId || null,
      input.actorUserId || null,
      input.actorRole || null,
      targetRolesJson,
      input.summary,
      payloadJson,
      now,
    ]
  );

  const row = insRes.rows[0];
  try {
    broadcastToHospital(
      input.hospitalId,
      'domain_event',
      {
        seq: Number(row.seq),
        eventId: row.event_id,
        entityType: row.entity_type,
        entityId: row.entity_id,
        action: row.action,
        entityVersion: row.entity_version,
        patientId: row.patient_id,
        admissionId: row.admission_id,
        actorRole: row.actor_role,
        targetRoles: input.targetRoles,
        summary: row.summary,
        createdAt: row.created_at,
      },
      { targetRoles: input.targetRoles, targetUserId: input.targetUserId }
    );

    await db.query(
      `UPDATE sync_outbox_events SET delivery_status = 'delivered', processed_at = NOW() WHERE event_id = $1`,
      [eventId]
    );
    row.delivery_status = 'delivered';
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'Broadcast failed';
    await db.query(
      `UPDATE sync_outbox_events SET delivery_status = 'failed', retry_count = retry_count + 1, last_error = $1 WHERE event_id = $2`,
      [errMsg, eventId]
    );
    row.delivery_status = 'failed';
  }

  return { event: row, deduplicated: false };
}

/**
 * Durable catch-up query for page refreshes, reconnections, offline recovery, and service restarts.
 * Strictly filters by authenticated role (and patientId for patient portal) inside own hospital DB.
 */
export async function getSyncEventsSince(
  db: DbClient,
  opts: { role: string; userId: string; patientId?: string | null; afterSeq: number; limit?: number }
) {
  const limit = Math.min(Math.max(opts.limit || 50, 1), 200);
  const res = await db.query<any>(
    `SELECT seq, event_id, entity_type, entity_id, action, entity_version, patient_id, admission_id,
            actor_role, target_roles_json, summary, delivery_status, created_at
     FROM sync_outbox_events
     WHERE seq > $1
     ORDER BY seq ASC
     LIMIT $2`,
    [opts.afterSeq, limit]
  );

  const authorized = res.rows.filter((r) => {
    let roles: string[] = [];
    try {
      roles = JSON.parse(r.target_roles_json || '[]');
    } catch {
      roles = [];
    }
    const roleAllowed = roles.length === 0 || roles.includes(opts.role);
    if (!roleAllowed) return false;
    if (opts.role === 'patient') {
      return Boolean(opts.patientId && r.patient_id === opts.patientId);
    }
    return true;
  });

  const latestSeqRes = await db.query<{ max_seq: string | null }>('SELECT MAX(seq)::text AS max_seq FROM sync_outbox_events');
  const latestSeq = Number(latestSeqRes.rows[0]?.max_seq || opts.afterSeq);

  return {
    events: authorized.map((r) => ({
      seq: Number(r.seq),
      eventId: r.event_id,
      entityType: r.entity_type,
      entityId: r.entity_id,
      action: r.action,
      entityVersion: r.entity_version,
      patientId: r.patient_id,
      admissionId: r.admission_id,
      actorRole: r.actor_role,
      summary: r.summary,
      deliveryStatus: r.delivery_status,
      createdAt: r.created_at,
    })),
    latestSeq,
  };
}

/**
 * Re-process any pending/failed outbox events (called on startup and via manual retry).
 */
export async function processPendingOutbox(db: DbClient) {
  const res = await db.query<any>(
    `SELECT * FROM sync_outbox_events WHERE delivery_status IN ('pending', 'failed') ORDER BY seq ASC LIMIT 100`
  );
  let processed = 0;
  for (const row of res.rows) {
    let targetRoles: string[] = [];
    try {
      targetRoles = JSON.parse(row.target_roles_json || '[]');
    } catch {
      targetRoles = [];
    }
    try {
      broadcastToHospital(
        row.hospital_id,
        'domain_event',
        {
          seq: Number(row.seq),
          eventId: row.event_id,
          entityType: row.entity_type,
          entityId: row.entity_id,
          action: row.action,
          entityVersion: row.entity_version,
          patientId: row.patient_id,
          admissionId: row.admission_id,
          actorRole: row.actor_role,
          targetRoles,
          summary: row.summary,
          createdAt: row.created_at,
        },
        { targetRoles }
      );
      await db.query(
        `UPDATE sync_outbox_events SET delivery_status = 'delivered', retry_count = retry_count + 1, last_error = NULL, processed_at = NOW() WHERE event_id = $1`,
        [row.event_id]
      );
      processed += 1;
    } catch (err) {
      await db.query(
        `UPDATE sync_outbox_events SET delivery_status = 'failed', retry_count = retry_count + 1, last_error = $1 WHERE event_id = $2`,
        [err instanceof Error ? err.message : 'Retry failed', row.event_id]
      );
    }
  }
  return { processed, remaining: Math.max(0, res.rows.length - processed) };
}

export async function getOutboxHealth(db: DbClient) {
  const res = await db.query<any>(`
    SELECT
      COALESCE(MAX(seq), 0)::text AS latest_seq,
      COUNT(*) FILTER (WHERE delivery_status = 'delivered')::int AS delivered_count,
      COUNT(*) FILTER (WHERE delivery_status = 'pending')::int AS pending_count,
      COUNT(*) FILTER (WHERE delivery_status = 'failed')::int AS failed_count
    FROM sync_outbox_events
  `);
  return {
    latestSeq: Number(res.rows[0]?.latest_seq || 0),
    deliveredCount: Number(res.rows[0]?.delivered_count || 0),
    pendingCount: Number(res.rows[0]?.pending_count || 0),
    failedCount: Number(res.rows[0]?.failed_count || 0),
  };
}
