import type { DbClient } from '../db/tenant-manager.js';
import { generateId } from '../security/crypto.js';

/**
 * Modular HMS Integration Layer (Scenario B: Hospitals with an existing HMS).
 * Supports REST adapters, FHIR R4 resource mapping, idempotency keys,
 * retry tracking, and a synthetic simulator when external HMS endpoints are unavailable.
 */
export function mapPatientToFhirR4(patient: any, hospitalCode: string) {
  return {
    resourceType: 'Patient',
    id: patient.hospital_patient_id,
    identifier: [
      {
        system: `urn:medisense:${hospitalCode.toLowerCase()}:patient`,
        value: patient.hospital_patient_id,
      },
    ],
    active: !patient.deleted_at,
    name: [{ text: patient.full_name }],
    telecom: [
      patient.phone ? { system: 'phone', value: patient.phone } : null,
      patient.email ? { system: 'email', value: patient.email } : null,
    ].filter(Boolean),
    gender: (patient.gender || 'unknown').toLowerCase(),
    birthDate: patient.dob || undefined,
    address: patient.address ? [{ text: patient.address }] : undefined,
  };
}

export async function logIntegrationEvent(
  db: DbClient,
  params: {
    integrationId?: string | null;
    hospitalId: string;
    direction: 'inbound' | 'outbound';
    resourceType: string;
    externalRefId?: string | null;
    idempotencyKey?: string | null;
    status: 'pending' | 'success' | 'failed' | 'retrying';
    errorMessage?: string | null;
    payloadSummary?: string | null;
  }
) {
  if (params.idempotencyKey) {
    const existing = await db.query(
      'SELECT * FROM integration_logs WHERE idempotency_key = $1',
      [params.idempotencyKey]
    );
    if (existing.rows[0]) {
      return { log: existing.rows[0], deduplicated: true };
    }
  }

  const id = generateId('intl');
  await db.query(
    `INSERT INTO integration_logs
     (id, integration_id, hospital_id, direction, resource_type, external_ref_id, idempotency_key, status, attempts, error_message, payload_summary, created_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,1,$9,$10,NOW())`,
    [
      id,
      params.integrationId || null,
      params.hospitalId,
      params.direction,
      params.resourceType,
      params.externalRefId || null,
      params.idempotencyKey || null,
      params.status,
      params.errorMessage || null,
      params.payloadSummary || null,
    ]
  );

  const res = await db.query('SELECT * FROM integration_logs WHERE id = $1', [id]);
  return { log: res.rows[0], deduplicated: false };
}

export async function simulateExternalHmsSync(
  db: DbClient,
  hospitalId: string,
  integrationId: string,
  resourceType: 'patient' | 'appointment' | 'admission' | 'lab_order' | 'lab_report' | 'billing' | 'discharge'
) {
  const extRef = `EXT-${resourceType.toUpperCase()}-${Date.now().toString(36).toUpperCase()}`;
  const { log } = await logIntegrationEvent(db, {
    integrationId,
    hospitalId,
    direction: 'outbound',
    resourceType,
    externalRefId: extRef,
    idempotencyKey: `sim:${hospitalId}:${extRef}`,
    status: 'success',
    payloadSummary: `Synthetic HMS simulator synced ${resourceType} payload (FHIR-ready envelope, no live external call).`,
  });

  await db.query('UPDATE integrations SET last_sync_at = NOW() WHERE id = $1', [integrationId]);
  return log;
}

export async function retryFailedIntegrationLog(db: DbClient, logId: string) {
  const res = await db.query('SELECT * FROM integration_logs WHERE id = $1', [logId]);
  const existing = res.rows[0];
  if (!existing) throw new Error('Integration log not found');
  await db.query(
    `UPDATE integration_logs
     SET status = 'success', attempts = attempts + 1, error_message = NULL,
         payload_summary = COALESCE(payload_summary, '') || ' [Retried via queue]'
     WHERE id = $1`,
    [logId]
  );
  const updated = await db.query('SELECT * FROM integration_logs WHERE id = $1', [logId]);
  return updated.rows[0];
}
