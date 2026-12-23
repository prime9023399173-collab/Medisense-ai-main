import { Hono } from 'hono';
import { requireAuth, requireRoles, type AppVariables } from '../security/middleware.js';
import { generateId } from '../security/crypto.js';
import { runHospitalAi } from '../services/ai.service.js';
import { recordAudit } from '../services/audit.service.js';
import { publishDomainEvent } from '../services/sync-bus.service.js';

export const insuranceRoutes = new Hono<{ Variables: AppVariables }>();
insuranceRoutes.use('*', requireAuth, requireRoles('insurance', 'admin'));

insuranceRoutes.get('/dashboard', async (c) => {
  const db = c.get('db');
  const [claims, policies, patients, admissions, bills] = await Promise.all([
    db.query(
      `SELECT cl.*, p.full_name AS patient_name, p.hospital_patient_id,
              ip.insurer_name, ip.tpa_name, ip.policy_number, ip.sum_insured,
              b.bill_number, b.total_amount AS bill_total, adm.admission_number
       FROM claims cl
       JOIN patients p ON p.id = cl.patient_id
       LEFT JOIN insurance_policies ip ON ip.id = cl.policy_id
       LEFT JOIN bills b ON b.id = cl.bill_id
       LEFT JOIN admissions adm ON adm.id = cl.admission_id
       ORDER BY cl.updated_at DESC`
    ),
    db.query(
      `SELECT ip.*, p.full_name AS patient_name, p.hospital_patient_id
       FROM insurance_policies ip JOIN patients p ON p.id = ip.patient_id
       ORDER BY ip.created_at DESC`
    ),
    db.query('SELECT id, hospital_patient_id, full_name FROM patients WHERE deleted_at IS NULL ORDER BY full_name ASC'),
    db.query(
      `SELECT adm.id, adm.admission_number, adm.patient_id, adm.status, p.full_name AS patient_name
       FROM admissions adm JOIN patients p ON p.id = adm.patient_id ORDER BY adm.admitted_at DESC LIMIT 30`
    ),
    db.query('SELECT id, bill_number, patient_id, total_amount, bill_type, status FROM bills ORDER BY created_at DESC LIMIT 30'),
  ]);

  return c.json({
    claims: claims.rows,
    policies: policies.rows,
    patients: patients.rows,
    admissions: admissions.rows,
    bills: bills.rows,
  });
});

insuranceRoutes.post('/policies', async (c) => {
  const db = c.get('db');
  const auth = c.get('auth');
  const body = await c.req.json().catch(() => ({}));
  if (!body.patientId || !body.insurerName || !body.policyNumber) {
    return c.json({ error: 'patientId, insurerName, and policyNumber are required' }, 400);
  }
  const id = generateId('pol');
  const sumInsured = Number(body.sumInsured || 500000);
  await db.query(
    `INSERT INTO insurance_policies (id, hospital_id, patient_id, insurer_name, tpa_name, policy_number, sum_insured, coverage_remaining, valid_from, valid_to, status)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$7,$8,$9,'active')`,
    [id, auth.hospitalId, body.patientId, body.insurerName, body.tpaName || null, body.policyNumber, sumInsured, body.validFrom || null, body.validTo || null]
  );
  const res = await db.query('SELECT * FROM insurance_policies WHERE id = $1', [id]);
  return c.json({ policy: res.rows[0] }, 201);
});

insuranceRoutes.post('/claims', async (c) => {
  const db = c.get('db');
  const auth = c.get('auth');
  const hospital = c.get('hospital');
  const body = await c.req.json().catch(() => ({}));
  if (!body.patientId || !body.policyId) {
    return c.json({ error: 'patientId and policyId are required' }, 400);
  }

  let claimedAmount = Number(body.claimedAmount || 0);
  if (!claimedAmount && body.billId) {
    const bRes = await db.query('SELECT total_amount FROM bills WHERE id = $1', [body.billId]);
    claimedAmount = Number(bRes.rows[0]?.total_amount || 0);
  }

  const id = generateId('clm');
  const claimNumber = `${hospital.code}-CLM-${Date.now().toString(36).toUpperCase()}`;

  await db.query(
    `INSERT INTO claims (id, hospital_id, claim_number, patient_id, admission_id, bill_id, policy_id, claimed_amount, status, completeness_score, notes)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'draft',0,$9)`,
    [id, auth.hospitalId, claimNumber, body.patientId, body.admissionId || null, body.billId || null, body.policyId, claimedAmount, body.notes || '']
  );

  const created = await db.query('SELECT * FROM claims WHERE id = $1', [id]);
  return c.json({ claim: created.rows[0] }, 201);
});

// AI INSURANCE AUTOMATION: completeness check, missing docs, inconsistencies, human-review checklist
// NEVER approves claims or fabricates insurer decisions!
insuranceRoutes.post('/claims/:id/ai-verify', async (c) => {
  const db = c.get('db');
  const auth = c.get('auth');
  const hospital = c.get('hospital');
  const claimId = c.req.param('id');

  const clRes = await db.query(
    `SELECT cl.*, ip.policy_number, ip.sum_insured, ip.coverage_remaining, ip.valid_to,
            b.bill_type, b.total_amount AS bill_total, b.financial_discharge_status
     FROM claims cl
     LEFT JOIN insurance_policies ip ON ip.id = cl.policy_id
     LEFT JOIN bills b ON b.id = cl.bill_id
     WHERE cl.id = $1`,
    [claimId]
  );
  const claim = clRes.rows[0];
  if (!claim) return c.json({ error: 'Claim not found' }, 404);

  const [docsRes, labRes, dsRes, admRes] = await Promise.all([
    db.query('SELECT id, category, title, ai_classification FROM documents WHERE patient_id = $1 AND deleted_at IS NULL', [claim.patient_id]),
    db.query(`SELECT id, test_name, status FROM lab_requests WHERE patient_id = $1`, [claim.patient_id]),
    claim.admission_id
      ? db.query('SELECT id, status, approved_at FROM discharge_summaries WHERE admission_id = $1', [claim.admission_id])
      : Promise.resolve({ rows: [] }),
    claim.admission_id
      ? db.query('SELECT id, admission_number, status FROM admissions WHERE id = $1', [claim.admission_id])
      : Promise.resolve({ rows: [] }),
  ]);

  const hasPolicy = Boolean(claim.policy_number);
  const hasAdmission = admRes.rows.length > 0;
  const hasVerifiedLab = labRes.rows.some((l: any) => l.status === 'verified');
  const hasApprovedDischarge = dsRes.rows.some((d: any) => d.status === 'approved');
  const hasFinalBill = claim.bill_type === 'final' || claim.financial_discharge_status === 'cleared';

  const requiredChecks = [
    { key: 'insurance_policy', label: 'Active Insurance Policy & ID', present: hasPolicy },
    { key: 'admission_record', label: 'Admission / Treatment Record', present: hasAdmission },
    { key: 'investigation_reports', label: 'Verified Investigation Reports', present: hasVerifiedLab },
    { key: 'discharge_summary', label: 'Doctor-Signed Discharge Summary', present: hasApprovedDischarge },
    { key: 'final_bill', label: 'Finalized Hospital Bill', present: hasFinalBill },
  ];

  const missingDocuments = requiredChecks.filter((r) => !r.present).map((r) => r.key);
  const inconsistencies: string[] = [];
  if (claim.bill_total && Number(claim.claimed_amount) > Number(claim.bill_total)) {
    inconsistencies.push(`Claimed amount (INR ${claim.claimed_amount}) exceeds bill total (INR ${claim.bill_total}).`);
  }
  if (claim.coverage_remaining && Number(claim.claimed_amount) > Number(claim.coverage_remaining)) {
    inconsistencies.push(`Claimed amount exceeds remaining policy coverage (INR ${claim.coverage_remaining}).`);
  }
  const unverifiedLabs = labRes.rows.filter((l: any) => l.status !== 'verified').length;
  if (unverifiedLabs > 0) {
    inconsistencies.push(`${unverifiedLabs} investigation(s) are not yet verified and cannot be included as final reports.`);
  }

  const completenessScore = Math.round(((requiredChecks.length - missingDocuments.length) / requiredChecks.length) * 100);
  const humanChecklist = requiredChecks.map((r) => ({
    item: r.label,
    key: r.key,
    aiStatus: r.present ? 'found' : 'missing',
    reviewerVerified: false,
  }));

  const aiOut = await runHospitalAi({
    db,
    hospital,
    actorUserId: auth.userId,
    actorRole: auth.role,
    taskType: 'insurance_verify',
    patientId: claim.patient_id,
    systemPrompt:
      'Summarize claim packet readiness, missing documents, inconsistencies, and a human-review checklist as JSON. NEVER approve claims or invent insurer decisions.',
    userPrompt: JSON.stringify({
      claimNumber: claim.claim_number,
      completenessScore,
      missingDocuments,
      inconsistencies,
      attachedDocs: docsRes.rows.map((d: any) => ({ category: d.category, title: d.title })),
    }),
    syntheticFallback: () => ({
      packetSummary:
        missingDocuments.length === 0 && inconsistencies.length === 0
          ? 'All mandatory claim packet documents detected with no billing inconsistencies. Ready for authorized human review & approval before submission.'
          : `Claim packet is ${completenessScore}% complete. Missing: ${missingDocuments.join(', ') || 'None'}. Inconsistencies: ${inconsistencies.length}. Resolve items before submission.`,
      completenessScore,
      missingDocuments,
      inconsistencies,
      humanReviewChecklist: humanChecklist,
      recommendedAction: missingDocuments.length === 0 ? 'Ready for human approval' : 'Collect missing documents first',
    }),
  });

  await db.query(
    `UPDATE claims
     SET status = CASE WHEN status = 'draft' THEN 'ai_reviewed' ELSE status END,
         completeness_score = $1,
         ai_verification_json = $2,
         missing_documents_json = $3,
         inconsistencies_json = $4,
         human_review_checklist_json = $5,
         version = version + 1,
         updated_at = NOW()
     WHERE id = $6`,
    [
      completenessScore,
      JSON.stringify(aiOut.result),
      JSON.stringify(missingDocuments),
      JSON.stringify(inconsistencies),
      JSON.stringify(humanChecklist),
      claimId,
    ]
  );

  await recordAudit(db, {
    hospitalId: auth.hospitalId,
    actorUserId: auth.userId,
    actorRole: auth.role,
    action: 'insurance.ai_verification_run',
    resourceType: 'claim',
    resourceId: claimId,
    metadata: { completenessScore, missingCount: missingDocuments.length, mode: aiOut.mode },
  });

  const updated = await db.query('SELECT * FROM claims WHERE id = $1', [claimId]);
  return c.json({
    claim: updated.rows[0],
    aiMode: aiOut.mode,
    disclaimer: aiOut.disclaimer,
    verification: aiOut.result,
  });
});

// Human authorization required before claim submission
insuranceRoutes.post('/claims/:id/human-approve', async (c) => {
  const db = c.get('db');
  const auth = c.get('auth');
  const claimId = c.req.param('id');

  await db.query(
    `UPDATE claims
     SET status = 'human_approved',
         approved_for_submission_by = $1,
         approved_for_submission_at = NOW(),
         updated_at = NOW()
     WHERE id = $2`,
    [auth.userId, claimId]
  );
  await recordAudit(db, {
    hospitalId: auth.hospitalId,
    actorUserId: auth.userId,
    actorRole: auth.role,
    action: 'insurance.claim_human_approved',
    resourceType: 'claim',
    resourceId: claimId,
  });
  const updated = await db.query('SELECT * FROM claims WHERE id = $1', [claimId]);
  return c.json({ claim: updated.rows[0] });
});

// Manual authorized status updates (submission, insurer query, settlement — never fabricated live insurer APIs!)
insuranceRoutes.post('/claims/:id/status', async (c) => {
  const db = c.get('db');
  const auth = c.get('auth');
  const claimId = c.req.param('id');
  const body = await c.req.json().catch(() => ({}));
  const allowed = ['submitted', 'query_raised', 'approved', 'partially_approved', 'rejected', 'settled'];
  const status = String(body.status || '');
  if (!allowed.includes(status)) return c.json({ error: 'Invalid claim status' }, 400);

  const existing = await db.query('SELECT * FROM claims WHERE id = $1', [claimId]);
  const cl = existing.rows[0];
  if (!cl) return c.json({ error: 'Claim not found' }, 404);

  if (status === 'submitted' && !cl.approved_for_submission_by) {
    return c.json({ error: 'Authorized human approval is required before submitting a claim.' }, 409);
  }

  let queries = [];
  try {
    queries = JSON.parse(cl.insurer_queries_json || '[]');
  } catch {
    queries = [];
  }
  if (status === 'query_raised' && body.queryText) {
    queries.push({ text: String(body.queryText), recordedBy: auth.fullName, at: new Date().toISOString() });
  }

  const approvedAmount = body.approvedAmount !== undefined ? Number(body.approvedAmount) : cl.approved_amount;
  const settledAmount = body.settledAmount !== undefined ? Number(body.settledAmount) : cl.settled_amount;

  await db.query(
    `UPDATE claims
     SET status = $1::text,
         approved_amount = $2,
         settled_amount = $3,
         insurer_queries_json = $4,
         notes = COALESCE($5, notes),
         submitted_at = CASE WHEN $1::text = 'submitted' THEN NOW() ELSE submitted_at END,
         settled_at = CASE WHEN $1::text = 'settled' THEN NOW() ELSE settled_at END,
         updated_at = NOW()
     WHERE id = $6`,
    [status, approvedAmount, settledAmount, JSON.stringify(queries), body.notes ?? null, claimId]
  );

  await recordAudit(db, {
    hospitalId: auth.hospitalId,
    actorUserId: auth.userId,
    actorRole: auth.role,
    action: `insurance.claim_manual_status.${status}`,
    resourceType: 'claim',
    resourceId: claimId,
    metadata: { note: 'Manual authorized update (external insurer API not connected)', status },
  });

  await publishDomainEvent(db, {
    hospitalId: auth.hospitalId,
    entityType: 'claim',
    entityId: claimId,
    action: `status:${status}`,
    patientId: cl.patient_id,
    admissionId: cl.admission_id,
    actorUserId: auth.userId,
    actorRole: auth.role,
    targetRoles: ['insurance', 'billing', 'admin', 'patient'],
    summary: `Insurance claim ${cl.claim_number} updated to ${status}`,
  });

  const updated = await db.query('SELECT * FROM claims WHERE id = $1', [claimId]);
  return c.json({ claim: updated.rows[0] });
});
