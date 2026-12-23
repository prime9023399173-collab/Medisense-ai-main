import { Hono } from 'hono';
import { requireAuth, requireRoles, type AppVariables } from '../security/middleware.js';
import { generateId } from '../security/crypto.js';
import { createWorkflow } from '../services/workflow.service.js';
import { recordAudit } from '../services/audit.service.js';
import { publishDomainEvent } from '../services/sync-bus.service.js';

export const billingRoutes = new Hono<{ Variables: AppVariables }>();
billingRoutes.use('*', requireAuth, requireRoles('billing', 'admin'));

billingRoutes.get('/dashboard', async (c) => {
  const db = c.get('db');
  const [bills, payments, admissions, patients] = await Promise.all([
    db.query(
      `SELECT b.*, p.full_name AS patient_name, p.hospital_patient_id, adm.admission_number, adm.status AS admission_status
       FROM bills b
       JOIN patients p ON p.id = b.patient_id
       LEFT JOIN admissions adm ON adm.id = b.admission_id
       ORDER BY b.updated_at DESC`
    ),
    db.query(
      `SELECT pay.*, b.bill_number, p.full_name AS patient_name
       FROM payments pay
       JOIN bills b ON b.id = pay.bill_id
       JOIN patients p ON p.id = b.patient_id
       ORDER BY pay.paid_at DESC LIMIT 30`
    ),
    db.query(
      `SELECT adm.id, adm.admission_number, adm.status, adm.patient_id, adm.admitted_at,
              p.full_name AS patient_name, p.hospital_patient_id, w.name AS ward_name, w.daily_rate
       FROM admissions adm
       JOIN patients p ON p.id = adm.patient_id
       LEFT JOIN wards w ON w.id = adm.ward_id
       WHERE adm.status IN ('admitted', 'discharge_initiated', 'doctor_approved', 'billing_cleared')
       ORDER BY adm.updated_at DESC`
    ),
    db.query('SELECT id, hospital_patient_id, full_name FROM patients WHERE deleted_at IS NULL ORDER BY full_name ASC'),
  ]);

  const totals = bills.rows.reduce(
    (acc: any, b: any) => {
      acc.billed += Number(b.total_amount || 0);
      acc.collected += Number(b.paid_amount || 0);
      acc.pending += Number(b.balance_amount || 0);
      return acc;
    },
    { billed: 0, collected: 0, pending: 0 }
  );

  return c.json({ totals, bills: bills.rows, payments: payments.rows, admissions: admissions.rows, patients: patients.rows });
});

// Create bill or auto-collect IPD/lab charges for an admission
billingRoutes.post('/bills', async (c) => {
  const db = c.get('db');
  const auth = c.get('auth');
  const hospital = c.get('hospital');
  const body = await c.req.json().catch(() => ({}));
  if (!body.patientId) return c.json({ error: 'patientId is required' }, 400);

  let items = Array.isArray(body.items) ? body.items : [];
  if (body.autoCollectAdmissionCharges && body.admissionId) {
    const admRes = await db.query(
      `SELECT adm.*, w.name AS ward_name, w.daily_rate FROM admissions adm LEFT JOIN wards w ON w.id = adm.ward_id WHERE adm.id = $1`,
      [body.admissionId]
    );
    const adm = admRes.rows[0];
    if (adm) {
      const days = Math.max(1, Math.ceil((Date.now() - new Date(adm.admitted_at).getTime()) / 86_400_000));
      const rate = Number(adm.daily_rate || 2500);
      items.push({ description: `${adm.ward_name || 'Ward'} Stay (${days} day${days > 1 ? 's' : ''})`, qty: days, rate, amount: days * rate });
      const labs = await db.query('SELECT test_name, charge_amount FROM lab_requests WHERE admission_id = $1', [body.admissionId]);
      for (const l of labs.rows) {
        const amt = Number(l.charge_amount || 500);
        items.push({ description: `Lab: ${l.test_name}`, qty: 1, rate: amt, amount: amt });
      }
    }
  }
  if (items.length === 0) items = [{ description: 'Hospital Consultation / Service', qty: 1, rate: 700, amount: 700 }];

  const subtotal = items.reduce((s: number, it: any) => s + Number(it.amount ?? Number(it.qty || 1) * Number(it.rate || 0)), 0);
  const discount = Number(body.discount || 0);
  const tax = Number(body.tax || 0);
  const total = Math.max(0, subtotal - discount + tax);

  const id = generateId('bill');
  const billNumber = `${hospital.code}-INV-${Date.now().toString(36).toUpperCase()}`;

  await db.query(
    `INSERT INTO bills (id, hospital_id, bill_number, patient_id, opd_visit_id, admission_id, bill_type, items_json, subtotal, discount, tax, total_amount, paid_amount, insurance_covered, balance_amount, status, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,0,0,$12,'pending',$13)`,
    [id, auth.hospitalId, billNumber, body.patientId, body.opdVisitId || null, body.admissionId || null, body.billType || 'opd', JSON.stringify(items), subtotal, discount, tax, total, auth.userId]
  );

  const created = await db.query('SELECT * FROM bills WHERE id = $1', [id]);
  return c.json({ bill: created.rows[0] }, 201);
});

// Record payment atomically
billingRoutes.post('/bills/:id/payments', async (c) => {
  const db = c.get('db');
  const auth = c.get('auth');
  const hospital = c.get('hospital');
  const billId = c.req.param('id');
  const body = await c.req.json().catch(() => ({}));
  const amount = Number(body.amount || 0);
  if (amount <= 0) return c.json({ error: 'Payment amount must be positive' }, 400);

  const bRes = await db.query('SELECT * FROM bills WHERE id = $1', [billId]);
  const bill = bRes.rows[0];
  if (!bill) return c.json({ error: 'Bill not found' }, 404);

  const paymentId = generateId('pay');
  const receiptNumber = `${hospital.code}-RCP-${Date.now().toString(36).toUpperCase()}`;
  const newPaid = Number(bill.paid_amount) + amount;
  const newBalance = Math.max(0, Number(bill.total_amount) - newPaid - Number(bill.insurance_covered));
  const newStatus = newBalance === 0 ? 'paid' : 'partially_paid';

  await db.transaction(async (tx) => {
    await tx.query(
      `INSERT INTO payments (id, hospital_id, bill_id, receipt_number, amount, payment_mode, reference_no, received_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [paymentId, auth.hospitalId, billId, receiptNumber, amount, body.paymentMode || 'upi', body.referenceNo || '', auth.userId]
    );
    await tx.query(
      `UPDATE bills SET paid_amount = $1, balance_amount = $2, status = $3, version = version + 1, updated_at = NOW() WHERE id = $4`,
      [newPaid, newBalance, newStatus, billId]
    );
  });

  await recordAudit(db, {
    hospitalId: auth.hospitalId,
    actorUserId: auth.userId,
    actorRole: auth.role,
    action: 'billing.payment_recorded',
    resourceType: 'bill',
    resourceId: billId,
    metadata: { receiptNumber, amount, paymentMode: body.paymentMode || 'upi' },
  });

  await publishDomainEvent(db, {
    hospitalId: auth.hospitalId,
    entityType: 'payment',
    entityId: paymentId,
    action: 'recorded',
    patientId: bill.patient_id,
    admissionId: bill.admission_id,
    actorUserId: auth.userId,
    actorRole: auth.role,
    targetRoles: ['billing', 'admin', 'patient', 'insurance'],
    summary: `Payment ${receiptNumber} (INR ${amount}) recorded`,
  });

  const updated = await db.query('SELECT * FROM bills WHERE id = $1', [billId]);
  return c.json({ bill: updated.rows[0], receiptNumber });
});

// Finalize bill & grant financial discharge clearance -> triggers Insurance if policy exists
billingRoutes.post('/bills/:id/finalize', async (c) => {
  const db = c.get('db');
  const auth = c.get('auth');
  const billId = c.req.param('id');

  const bRes = await db.query('SELECT * FROM bills WHERE id = $1', [billId]);
  const bill = bRes.rows[0];
  if (!bill) return c.json({ error: 'Bill not found' }, 404);

  const policyRes = await db.query('SELECT id FROM insurance_policies WHERE patient_id = $1 AND status = $2 LIMIT 1', [bill.patient_id, 'active']);
  const hasPolicy = Boolean(policyRes.rows[0]);
  const nextStatus = Number(bill.balance_amount) === 0 ? 'settled' : hasPolicy ? 'insurance_pending' : 'pending';

  await db.transaction(async (tx) => {
    await tx.query(
      `UPDATE bills SET bill_type = 'final', status = $1, financial_discharge_status = 'cleared', finalized_at = NOW(), updated_at = NOW() WHERE id = $2`,
      [nextStatus, billId]
    );
    if (bill.admission_id) {
      await tx.query(
        `UPDATE admissions SET status = CASE WHEN status IN ('doctor_approved', 'discharge_initiated', 'admitted') THEN 'billing_cleared' ELSE status END, updated_at = NOW() WHERE id = $1`,
        [bill.admission_id]
      );
    }
  });

  if (hasPolicy) {
    await createWorkflow(db, {
      hospitalId: auth.hospitalId,
      workflowType: 'insurance',
      patientId: bill.patient_id,
      visitOrAdmissionId: bill.admission_id,
      requestedBy: auth.userId,
      actorRole: auth.role,
      assignedRole: 'insurance',
      summary: `Final bill ${bill.bill_number} ready for insurance claim packet`,
      notifyTitle: `Final Bill Ready: ${bill.bill_number}`,
      notifyMessage: `Total INR ${bill.total_amount}. Ready for AI completeness check & claim review.`,
      idempotencyKey: `wf:final-bill-ins:${billId}`,
    });
  }

  const updated = await db.query('SELECT * FROM bills WHERE id = $1', [billId]);
  return c.json({ bill: updated.rows[0], insuranceTriggered: hasPolicy });
});
