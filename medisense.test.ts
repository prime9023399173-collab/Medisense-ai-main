import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createApp } from '../src/app.js';
import { tenantManager } from '../src/db/tenant-manager.js';
import { seedIfEmpty, DEMO_PASSWORD } from '../src/db/seed.js';
import { storageService } from '../src/security/storage.js';

let tempDir: string;
let app: ReturnType<typeof createApp>;

async function api(method: string, url: string, opts: { token?: string; body?: any; headers?: Record<string, string> } = {}) {
  const headers: Record<string, string> = { ...(opts.headers || {}) };
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await app.request(url, {
    method,
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const text = await res.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = text;
  }
  return { status: res.status, json, headers: res.headers };
}

async function login(email: string, password = DEMO_PASSWORD) {
  const r = await api('POST', '/api/auth/login', { body: { email, password } });
  assert.equal(r.status, 200, `Login failed for ${email}: ${JSON.stringify(r.json)}`);
  return r.json;
}

describe('MediSense AI Multi-Hospital Platform', () => {
  before(async () => {
    process.env.NODE_ENV = 'test';
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'medisense-test-'));
    tenantManager.configureDataDir(tempDir);
    storageService.configureBaseDir(path.join(tempDir, 'storage'));
    await seedIfEmpty(true);
    app = createApp();
  });

  after(async () => {
    await tenantManager.closeAll();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('creates physically separate PostgreSQL database directories per hospital', () => {
    assert.ok(fs.existsSync(path.join(tempDir, 'registry_db')), 'Registry DB directory must exist');
    assert.ok(fs.existsSync(path.join(tempDir, 'hospitals', 'medisense_hosp_sunrise_db')), 'Sunrise DB directory must exist');
    assert.ok(fs.existsSync(path.join(tempDir, 'hospitals', 'medisense_hosp_apex_db')), 'Apex DB directory must exist');
  });

  it('handles authentication, invalid credentials, role redirects, OTP, and session revocation', async () => {
    const bad = await api('POST', '/api/auth/login', { body: { email: 'doctor@sunrise.demo', password: 'wrong' } });
    assert.equal(bad.status, 401);

    const noAuth = await api('GET', '/api/doctor/dashboard');
    assert.equal(noAuth.status, 401);

    const doc = await login('doctor@sunrise.demo');
    assert.equal(doc.redirectTo, '/portal/doctor');
    assert.equal(doc.hospital.id, 'hosp_sunrise');

    const pat = await login('patient@sunrise.demo');
    assert.equal(pat.redirectTo, '/portal/patient');

    // OTP flow in demo mode
    const otpReq = await api('POST', '/api/auth/otp/request', { body: { phone: '+919811100001' } });
    assert.equal(otpReq.status, 200);
    assert.ok(otpReq.json.demoOtp, 'Demo OTP should be returned in demo mode');
    const otpVerify = await api('POST', '/api/auth/otp/verify', { body: { phone: '+919811100001', otp: otpReq.json.demoOtp } });
    assert.equal(otpVerify.status, 200);

    // Session revocation
    const revoke = await api('POST', `/api/auth/sessions/${otpVerify.json.sessionId}/revoke`, { token: otpVerify.json.token });
    assert.equal(revoke.status, 200);
    const afterRevoke = await api('GET', '/api/auth/me', { token: otpVerify.json.token });
    assert.equal(afterRevoke.status, 401, 'Revoked session must be rejected immediately');
  });

  it('enforces STRICT cross-hospital isolation across DB, documents, workflows, headers, and AI search', async () => {
    const sunriseDoc = await login('doctor@sunrise.demo');
    const sunriseAdmin = await login('admin@sunrise.demo');
    const apexDoc = await login('doctor@apex.demo');

    // Spoofed X-Hospital-Id header must be rejected with 403
    const spoof = await api('GET', '/api/doctor/dashboard', {
      token: sunriseDoc.token,
      headers: { 'X-Hospital-Id': 'hosp_apex' },
    });
    assert.equal(spoof.status, 403, 'Spoofed hospital header must be blocked');

    // Sunrise doctor MUST NOT read Apex patient by ID manipulation
    const crossPat = await api('GET', '/api/doctor/patients/pat_apx_1', { token: sunriseDoc.token });
    assert.equal(crossPat.status, 404);

    // Sunrise doctor MUST NOT download Apex confidential document
    const crossDoc = await api('GET', '/api/documents/doc_file_apx_1/download', { token: sunriseDoc.token });
    assert.equal(crossDoc.status, 404);

    // Sunrise admin MUST NOT see Apex workflow
    const crossWf = await api('GET', '/api/workflows/wf_apx_1', { token: sunriseAdmin.token });
    assert.equal(crossWf.status, 404);

    // Sunrise AI search MUST NOT leak Apex patient "Meenakshi"
    const aiSearch = await api('POST', '/api/ai/search', { token: sunriseDoc.token, body: { query: 'Meenakshi' } });
    assert.equal(aiSearch.status, 200);
    assert.equal(aiSearch.json.results.patients.length, 0);

    // Apex doctor CAN access their own patient & document
    const ownPat = await api('GET', '/api/doctor/patients/pat_apx_1', { token: apexDoc.token });
    assert.equal(ownPat.status, 200);
    assert.equal(ownPat.json.patient.hospital_patient_id, 'APX-PT-2026-0001');
    const ownDoc = await api('GET', '/api/documents/doc_file_apx_1/download', { token: apexDoc.token });
    assert.equal(ownDoc.status, 200);
  });

  it('enforces RBAC least-privilege across roles', async () => {
    const admin = await login('admin@sunrise.demo');
    const reception = await login('reception@sunrise.demo');
    const billing = await login('billing@sunrise.demo');

    // Admin cannot access doctor's confidential clinical chart API
    assert.equal((await api('GET', '/api/doctor/patients/pat_sun_1', { token: admin.token })).status, 403);
    // Reception cannot download private clinical documents
    assert.equal((await api('GET', '/api/documents/doc_file_sun_1/download', { token: reception.token })).status, 403);
    // Billing cannot create prescriptions
    assert.equal((await api('POST', '/api/doctor/prescriptions', { token: billing.token, body: {} })).status, 403);
  });

  it('executes full interconnected hospital workflows end-to-end with idempotency', async () => {
    const rec = await login('reception@sunrise.demo');
    const doc = await login('doctor@sunrise.demo');
    const lab = await login('lab@sunrise.demo');
    const nur = await login('nursing@sunrise.demo');
    const bil = await login('billing@sunrise.demo');
    const ins = await login('insurance@sunrise.demo');
    const pat = await login('patient@sunrise.demo');

    // A. Duplicate registration prevention
    const dup = await api('POST', '/api/reception/patients', {
      token: rec.token,
      body: { fullName: 'Aarav Sharma', phone: '+919811100001' },
    });
    assert.equal(dup.status, 409);
    assert.equal(dup.json.duplicate, true);

    // B. Prescription creation with idempotency
    const rxBody = {
      patientId: 'pat_sun_1',
      admissionId: 'adm_sun_1',
      diagnosisSummary: 'Febrile illness follow-up',
      idempotencyKey: 'test-rx-idem-001',
      items: [{ medicationName: 'Azithromycin', dosage: '500 mg', frequency: 'OD', duration: '3 days', route: 'oral' }],
    };
    const rx1 = await api('POST', '/api/doctor/prescriptions', { token: doc.token, body: rxBody });
    const rx2 = await api('POST', '/api/doctor/prescriptions', { token: doc.token, body: rxBody });
    assert.equal(rx1.status, 201);
    assert.equal(rx2.json.deduplicated, true);

    // C. Lab workflow: order -> sample -> UNVERIFIED result hidden from patient -> verify -> visible to patient
    const ord = await api('POST', '/api/doctor/lab-requests', {
      token: doc.token,
      body: { patientId: 'pat_sun_1', admissionId: 'adm_sun_1', testCode: 'CRP', testName: 'C-Reactive Protein', priority: 'urgent' },
    });
    assert.equal(ord.status, 201);
    const labId = ord.json.labRequest.id;

    await api('POST', `/api/lab/requests/${labId}/collect-sample`, { token: lab.token, body: { sampleType: 'Serum' } });
    await api('POST', `/api/lab/requests/${labId}/enter-result`, {
      token: lab.token,
      body: { resultSummary: 'CRP 4.2 mg/L', referenceFlag: 'normal' },
    });

    const beforeVerify = await api('GET', '/api/patient/dashboard', { token: pat.token });
    assert.ok(!beforeVerify.json.labReports.some((r: any) => r.id === labId), 'Unverified lab report MUST NOT be visible to patient');

    const verified = await api('POST', `/api/lab/requests/${labId}/verify`, { token: lab.token, body: { approve: true } });
    assert.equal(verified.status, 200);

    const afterVerify = await api('GET', '/api/patient/dashboard', { token: pat.token });
    assert.ok(afterVerify.json.labReports.some((r: any) => r.id === labId), 'Verified lab report MUST be visible to patient');

    // D. Nursing vitals + note
    const vit = await api('POST', '/api/nursing/vitals', {
      token: nur.token,
      body: { patientId: 'pat_sun_1', admissionId: 'adm_sun_1', temperatureC: 36.9, heartRate: 74, bpSystolic: 118, bpDiastolic: 76, spo2: 99 },
    });
    assert.equal(vit.status, 201);
    const nn = await api('POST', '/api/nursing/notes', {
      token: nur.token,
      body: { patientId: 'pat_sun_1', admissionId: 'adm_sun_1', content: 'Patient stable and ready for discharge evaluation.' },
    });
    assert.equal(nn.status, 201);

    // E. Discharge: AI draft -> Doctor review/approve -> Billing finalize -> Insurance AI verify + Human approval gate
    const initDs = await api('POST', '/api/doctor/admissions/adm_sun_1/initiate-discharge', { token: doc.token });
    assert.equal(initDs.status, 200);
    assert.equal(initDs.json.dischargeSummary.status, 'pending_review', 'AI draft MUST require doctor review');

    const approveDs = await api('POST', `/api/doctor/discharge-summaries/${initDs.json.dischargeSummary.id}/approve`, {
      token: doc.token,
      body: { followUpInstructions: 'Review in OPD after 7 days.' },
    });
    assert.equal(approveDs.status, 200);
    assert.equal(approveDs.json.dischargeSummary.status, 'approved');

    // Billing finalize
    const finBill = await api('POST', '/api/billing/bills/bill_sun_1/finalize', { token: bil.token });
    assert.equal(finBill.status, 200);
    assert.equal(finBill.json.bill.financial_discharge_status, 'cleared');

    // Insurance AI verification -> MUST NOT auto-submit before human approval
    const aiVer = await api('POST', '/api/insurance/claims/clm_sun_1/ai-verify', { token: ins.token });
    assert.equal(aiVer.status, 200);
    assert.equal(aiVer.json.claim.completeness_score, 100);
    assert.equal(aiVer.json.claim.status, 'ai_reviewed');

    const blockedSubmit = await api('POST', '/api/insurance/claims/clm_sun_1/status', {
      token: ins.token,
      body: { status: 'submitted' },
    });
    assert.equal(blockedSubmit.status, 409, 'Claim submission MUST be blocked until authorized human approval');

    const humanApp = await api('POST', '/api/insurance/claims/clm_sun_1/human-approve', { token: ins.token });
    assert.equal(humanApp.status, 200);
    const submitted = await api('POST', '/api/insurance/claims/clm_sun_1/status', {
      token: ins.token,
      body: { status: 'submitted' },
    });
    assert.equal(submitted.status, 200);
    assert.equal(submitted.json.claim.status, 'submitted');
  });

  it('supports patient versioned offline sync with conflict detection & HMS FHIR R4 export', async () => {
    const pat = await login('patient@sunrise.demo');
    const admin = await login('admin@sunrise.demo');

    // Sync pull
    const sync1 = await api('POST', '/api/patient/sync', { token: pat.token, body: { lastSyncVersion: 0 } });
    assert.equal(sync1.status, 200);
    assert.ok(sync1.json.serverVersion >= 1);

    // Trigger conflict by sending stale baseVersion
    const conflict = await api('POST', '/api/patient/sync', {
      token: pat.token,
      body: {
        lastSyncVersion: 0,
        pendingUpdates: [{ entityType: 'patient_profile', baseVersion: 0, data: { address: 'Old Offline Address' } }],
      },
    });
    assert.equal(conflict.status, 200);
    assert.equal(conflict.json.conflicts.length, 1, 'Stale offline update must be flagged as conflict');

    // FHIR R4 Patient mapping export
    const fhir = await api('GET', '/api/integrations/fhir/Patient/pat_sun_1', { token: admin.token });
    assert.equal(fhir.status, 200);
    assert.equal(fhir.json.resourceType, 'Patient');
    assert.equal(fhir.json.id, 'SUN-PT-2026-0001');

    // Per-hospital backup export
    const bkp = await api('POST', '/api/admin/backup', { token: admin.token });
    assert.equal(bkp.status, 200);
    assert.ok(fs.existsSync(bkp.json.backup.filePath));
  });
});
