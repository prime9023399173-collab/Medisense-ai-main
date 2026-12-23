import type { DbClient } from '../db/tenant-manager.js';
import { generateId } from '../security/crypto.js';
import { createNotification } from './notification.service.js';
import { recordAudit } from './audit.service.js';
import { publishDomainEvent } from './sync-bus.service.js';

export const WORKFLOW_STATUSES = [
  'pending',
  'accepted',
  'in_progress',
  'completed',
  'rejected',
  'cancelled',
  'requires_review',
] as const;

export type WorkflowStatus = (typeof WORKFLOW_STATUSES)[number];

export interface CreateWorkflowInput {
  hospitalId: string;
  workflowType:
    | 'registration'
    | 'prescription'
    | 'laboratory'
    | 'nursing'
    | 'discharge'
    | 'billing'
    | 'insurance'
    | 'referral';
  patientId?: string | null;
  visitOrAdmissionId?: string | null;
  requestedBy?: string | null;
  actorRole?: string | null;
  assignedRole: string;
  assignedUserId?: string | null;
  summary: string;
  payload?: Record<string, unknown>;
  relatedDocuments?: string[];
  idempotencyKey?: string | null;
  notifyTitle?: string;
  notifyMessage?: string;
  severity?: 'info' | 'success' | 'warning' | 'critical';
  initialStatus?: WorkflowStatus;
}

/**
 * Central Workflow Engine with idempotency prevention, event history,
 * persistent notifications, audit logs, and retry tracking.
 */
export async function createWorkflow(db: DbClient, input: CreateWorkflowInput) {
  // Idempotency check: prevent duplicate workflow creation on retries
  if (input.idempotencyKey) {
    const existing = await db.query(
      'SELECT * FROM workflows WHERE idempotency_key = $1',
      [input.idempotencyKey]
    );
    if (existing.rows[0]) {
      return { workflow: existing.rows[0], deduplicated: true };
    }
  }

  const id = generateId('wf');
  const requestId = `REQ-${Date.now().toString(36).toUpperCase()}-${Math.floor(Math.random() * 900 + 100)}`;
  const status: WorkflowStatus = input.initialStatus || 'pending';
  const now = new Date().toISOString();

  await db.query(
    `INSERT INTO workflows
     (id, request_id, hospital_id, workflow_type, patient_id, visit_or_admission_id, requested_by, assigned_role, assigned_user_id, status, summary, payload_json, related_documents_json, idempotency_key, retry_count, created_at, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,0,$15,$15)`,
    [
      id,
      requestId,
      input.hospitalId,
      input.workflowType,
      input.patientId || null,
      input.visitOrAdmissionId || null,
      input.requestedBy || null,
      input.assignedRole,
      input.assignedUserId || null,
      status,
      input.summary,
      JSON.stringify(input.payload || {}),
      JSON.stringify(input.relatedDocuments || []),
      input.idempotencyKey || null,
      now,
    ]
  );

  await db.query(
    `INSERT INTO workflow_events (id, workflow_id, from_status, to_status, actor_user_id, actor_role, note, created_at)
     VALUES ($1,$2,NULL,$3,$4,$5,$6,$7)`,
    [generateId('wfe'), id, status, input.requestedBy || null, input.actorRole || null, input.summary, now]
  );

  await createNotification(db, {
    hospitalId: input.hospitalId,
    recipientUserId: input.assignedUserId || null,
    recipientRole: input.assignedRole,
    patientId: input.patientId || null,
    title: input.notifyTitle || `New ${input.workflowType} workflow`,
    message: input.notifyMessage || input.summary,
    category: input.workflowType,
    severity: input.severity || 'info',
    relatedEntityType: 'workflow',
    relatedEntityId: id,
  });

  await recordAudit(db, {
    hospitalId: input.hospitalId,
    actorUserId: input.requestedBy || null,
    actorRole: input.actorRole || null,
    action: `workflow.created.${input.workflowType}`,
    resourceType: 'workflow',
    resourceId: id,
    metadata: { requestId, assignedRole: input.assignedRole, status },
  });

  await publishDomainEvent(db, {
    hospitalId: input.hospitalId,
    entityType: 'workflow',
    entityId: id,
    action: `created:${input.workflowType}`,
    patientId: input.patientId || null,
    admissionId: input.visitOrAdmissionId || null,
    actorUserId: input.requestedBy || null,
    actorRole: input.actorRole || null,
    targetRoles: Array.from(new Set([input.assignedRole, 'admin', ...(input.actorRole ? [input.actorRole] : [])])),
    summary: input.summary,
    idempotencyKey: input.idempotencyKey ? `evt:${input.idempotencyKey}` : null,
  });

  const created = await db.query('SELECT * FROM workflows WHERE id = $1', [id]);
  return { workflow: created.rows[0], deduplicated: false };
}

export async function transitionWorkflow(
  db: DbClient,
  params: {
    workflowId: string;
    hospitalId: string;
    toStatus: WorkflowStatus;
    actorUserId: string;
    actorRole: string;
    note?: string;
    assignToRole?: string;
  }
) {
  const res = await db.query('SELECT * FROM workflows WHERE id = $1', [params.workflowId]);
  const wf = res.rows[0];
  if (!wf) throw new Error('Workflow not found');

  const now = new Date().toISOString();
  const nextRole = params.assignToRole || wf.assigned_role;

  await db.query(
    `UPDATE workflows
     SET status = $1, assigned_role = $2, updated_at = $3
     WHERE id = $4`,
    [params.toStatus, nextRole, now, params.workflowId]
  );

  await db.query(
    `INSERT INTO workflow_events (id, workflow_id, from_status, to_status, actor_user_id, actor_role, note, created_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [generateId('wfe'), params.workflowId, wf.status, params.toStatus, params.actorUserId, params.actorRole, params.note || '', now]
  );

  await recordAudit(db, {
    hospitalId: params.hospitalId,
    actorUserId: params.actorUserId,
    actorRole: params.actorRole,
    action: 'workflow.transition',
    resourceType: 'workflow',
    resourceId: params.workflowId,
    metadata: { from: wf.status, to: params.toStatus, assignedRole: nextRole },
  });

  await publishDomainEvent(db, {
    hospitalId: params.hospitalId,
    entityType: 'workflow',
    entityId: params.workflowId,
    action: `status:${params.toStatus}`,
    patientId: wf.patient_id,
    admissionId: wf.visit_or_admission_id,
    actorUserId: params.actorUserId,
    actorRole: params.actorRole,
    targetRoles: Array.from(new Set([nextRole, params.actorRole, 'admin'])),
    summary: params.note || `Workflow ${wf.request_id} → ${params.toStatus}`,
  });

  if (wf.requested_by && wf.requested_by !== params.actorUserId) {
    await createNotification(db, {
      hospitalId: params.hospitalId,
      recipientUserId: wf.requested_by,
      patientId: wf.patient_id,
      title: `Workflow ${wf.request_id} → ${params.toStatus.replace('_', ' ')}`,
      message: params.note || `${wf.workflow_type} updated to ${params.toStatus}`,
      category: wf.workflow_type,
      severity: params.toStatus === 'rejected' ? 'warning' : params.toStatus === 'completed' ? 'success' : 'info',
      relatedEntityType: 'workflow',
      relatedEntityId: params.workflowId,
    });
  }

  const updated = await db.query('SELECT * FROM workflows WHERE id = $1', [params.workflowId]);
  return updated.rows[0];
}

export async function getWorkflowWithEvents(db: DbClient, workflowId: string) {
  const wfRes = await db.query('SELECT * FROM workflows WHERE id = $1', [workflowId]);
  if (!wfRes.rows[0]) return null;
  const evRes = await db.query(
    'SELECT * FROM workflow_events WHERE workflow_id = $1 ORDER BY created_at ASC',
    [workflowId]
  );
  return { ...wfRes.rows[0], events: evRes.rows };
}
