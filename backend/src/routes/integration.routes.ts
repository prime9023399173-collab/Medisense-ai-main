import { Hono } from 'hono';
import { requireAuth, requireRoles, type AppVariables } from '../security/middleware.js';
import { generateId } from '../security/crypto.js';
import { mapPatientToFhirR4, retryFailedIntegrationLog, simulateExternalHmsSync } from '../services/hms-integration.service.js';

export const integrationRoutes = new Hono<{ Variables: AppVariables }>();
integrationRoutes.use('*', requireAuth, requireRoles('admin'));

integrationRoutes.get('/', async (c) => {
  const db = c.get('db');
  const [integrations, logs] = await Promise.all([
    db.query('SELECT * FROM integrations ORDER BY created_at DESC'),
    db.query('SELECT * FROM integration_logs ORDER BY created_at DESC LIMIT 40'),
  ]);
  return c.json({ integrations: integrations.rows, logs: logs.rows });
});

integrationRoutes.post('/', async (c) => {
  const db = c.get('db');
  const auth = c.get('auth');
  const body = await c.req.json().catch(() => ({}));
  if (!body.systemName) return c.json({ error: 'systemName is required' }, 400);
  const id = generateId('int');
  await db.query(
    `INSERT INTO integrations (id, hospital_id, system_name, integration_type, base_url, auth_mode, status, config_json)
     VALUES ($1,$2,$3,$4,$5,$6,'active',$7)`,
    [id, auth.hospitalId, body.systemName, body.integrationType || 'rest', body.baseUrl || '', body.authMode || 'api_key', JSON.stringify(body.config || {})]
  );
  const res = await db.query('SELECT * FROM integrations WHERE id = $1', [id]);
  return c.json({ integration: res.rows[0] }, 201);
});

integrationRoutes.post('/:id/simulate-sync', async (c) => {
  const db = c.get('db');
  const auth = c.get('auth');
  const body = await c.req.json().catch(() => ({}));
  const log = await simulateExternalHmsSync(db, auth.hospitalId, c.req.param('id'), body.resourceType || 'patient');
  return c.json({ log, note: 'Synthetic HMS simulator executed (no live third-party HMS connected).' });
});

integrationRoutes.post('/logs/:logId/retry', async (c) => {
  const db = c.get('db');
  const log = await retryFailedIntegrationLog(db, c.req.param('logId'));
  return c.json({ log });
});

// FHIR R4 Patient resource mapping export (standards-ready)
integrationRoutes.get('/fhir/Patient/:id', async (c) => {
  const db = c.get('db');
  const hospital = c.get('hospital');
  const res = await db.query('SELECT * FROM patients WHERE id = $1 AND deleted_at IS NULL', [c.req.param('id')]);
  if (!res.rows[0]) return c.json({ error: 'Patient not found' }, 404);
  return c.json(mapPatientToFhirR4(res.rows[0], hospital.code));
});
