import { Hono } from 'hono';
import { requireAuth, requireRoles, type AppVariables } from '../security/middleware.js';
import { classifyDocumentHeuristic, runHospitalAi } from '../services/ai.service.js';

export const aiRoutes = new Hono<{ Variables: AppVariables }>();
aiRoutes.use('*', requireAuth, requireRoles('doctor', 'insurance', 'admin'));

// Document classification & summary (hospital-isolated)
aiRoutes.post('/classify-document', async (c) => {
  const db = c.get('db');
  const auth = c.get('auth');
  const hospital = c.get('hospital');
  const body = await c.req.json().catch(() => ({}));
  const heuristic = classifyDocumentHeuristic(String(body.filename || ''), String(body.title || ''), body.category);

  const out = await runHospitalAi({
    db,
    hospital,
    actorUserId: auth.userId,
    actorRole: auth.role,
    taskType: 'document_classify',
    patientId: body.patientId || null,
    systemPrompt: 'Classify the healthcare document and summarize key metadata as JSON.',
    userPrompt: JSON.stringify({ filename: body.filename, title: body.title, snippet: String(body.snippet || '').slice(0, 500) }),
    syntheticFallback: () => ({
      ...heuristic,
      summary: `Document classified as ${heuristic.classification.replace(/_/g, ' ')}.`,
      extractedFields: { title: body.title || body.filename, requiredForInsurance: heuristic.requiredForClaim },
    }),
  });
  return c.json(out);
});

// Hospital-isolated intelligent search
aiRoutes.post('/search', async (c) => {
  const db = c.get('db');
  const auth = c.get('auth');
  const hospital = c.get('hospital');
  const body = await c.req.json().catch(() => ({}));
  const q = String(body.query || '').trim();
  if (!q) return c.json({ results: [] });

  const pat = `%${q.toLowerCase()}%`;
  // Admin receives operational/non-clinical search results only
  const [patients, workflows, claims] = await Promise.all([
    db.query(
      `SELECT id, hospital_patient_id, full_name, phone FROM patients
       WHERE deleted_at IS NULL AND (LOWER(full_name) LIKE $1 OR LOWER(hospital_patient_id) LIKE $1 OR LOWER(phone) LIKE $1)
       LIMIT 10`,
      [pat]
    ),
    db.query(
      `SELECT id, request_id, workflow_type, status, summary FROM workflows
       WHERE LOWER(summary) LIKE $1 OR LOWER(request_id) LIKE $1 LIMIT 10`,
      [pat]
    ),
    db.query(
      `SELECT id, claim_number, status, claimed_amount FROM claims
       WHERE LOWER(claim_number) LIKE $1 OR LOWER(notes) LIKE $1 LIMIT 10`,
      [pat]
    ),
  ]);

  // Note: strictly queries THIS hospital's own DB — cannot ever cross hospital boundaries
  const aiOut = await runHospitalAi({
    db,
    hospital,
    actorUserId: auth.userId,
    actorRole: auth.role,
    taskType: 'intelligent_search',
    systemPrompt: 'Summarize matching hospital search records in one concise sentence.',
    userPrompt: JSON.stringify({ query: q, counts: { patients: patients.rows.length, workflows: workflows.rows.length, claims: claims.rows.length } }),
    syntheticFallback: () => ({
      summary: `Found ${patients.rows.length} patient(s), ${workflows.rows.length} workflow(s), and ${claims.rows.length} claim(s) strictly inside ${hospital.name}.`,
    }),
  });

  return c.json({
    hospitalId: hospital.id,
    query: q,
    summary: aiOut.result.summary,
    mode: aiOut.mode,
    results: { patients: patients.rows, workflows: workflows.rows, claims: claims.rows },
  });
});

// Admin operational summary
aiRoutes.get('/logs', async (c) => {
  const db = c.get('db');
  const res = await db.query('SELECT * FROM ai_request_logs ORDER BY created_at DESC LIMIT 40');
  return c.json({ logs: res.rows });
});

aiRoutes.post('/admin-summary', async (c) => {
  const db = c.get('db');
  const auth = c.get('auth');
  const hospital = c.get('hospital');
  const stats = await db.query(`
    SELECT
      (SELECT COUNT(*)::int FROM patients WHERE deleted_at IS NULL) AS patients,
      (SELECT COUNT(*)::int FROM admissions WHERE status NOT IN ('discharged','cancelled')) AS active_ipd,
      (SELECT COUNT(*)::int FROM beds WHERE status = 'available') AS available_beds,
      (SELECT COUNT(*)::int FROM workflows WHERE status IN ('pending','requires_review')) AS pending_workflows,
      (SELECT COUNT(*)::int FROM claims WHERE status IN ('draft','ai_reviewed')) AS claims_needing_review
  `);
  const s = stats.rows[0];
  const out = await runHospitalAi({
    db,
    hospital,
    actorUserId: auth.userId,
    actorRole: auth.role,
    taskType: 'admin_summary',
    systemPrompt: 'Write a brief hospital operations briefing from aggregated metrics (no PHI).',
    userPrompt: JSON.stringify(s),
    syntheticFallback: () => ({
      briefing: `${hospital.name} currently manages ${s.patients} registered patients with ${s.active_ipd} active inpatient(s), ${s.available_beds} available bed(s), ${s.pending_workflows} open workflow(s), and ${s.claims_needing_review} insurance claim(s) awaiting review.`,
      metrics: s,
    }),
  });
  return c.json(out);
});
