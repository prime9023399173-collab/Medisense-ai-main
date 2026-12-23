import fs from 'node:fs';
import path from 'node:path';
import { env } from '../config/env.js';
import { tenantManager, type DbClient } from '../db/tenant-manager.js';
import { migrateHospital } from '../db/migrator.js';
import { generateId, hashPassword, sha256Hex } from '../security/crypto.js';
import { ALL_PERMISSIONS, ROLE_PERMISSION_MAP } from '../security/rbac.js';

const BACKUP_TABLES = [
  'departments',
  'roles',
  'patients',
  'doctors',
  'staff',
  'wards',
  'beds',
  'appointments',
  'opd_visits',
  'admissions',
  'clinical_notes',
  'diagnoses',
  'prescriptions',
  'prescription_items',
  'lab_requests',
  'lab_samples',
  'lab_results',
  'reports',
  'vitals',
  'nursing_notes',
  'doctor_instructions',
  'medication_administration',
  'discharge_summaries',
  'bills',
  'payments',
  'insurance_policies',
  'claims',
  'documents',
  'consent_records',
  'workflows',
  'workflow_events',
  'notifications',
  'audit_logs',
  'integrations',
  'integration_logs',
];

/**
 * Hospital-specific logical backup export (excludes password hashes & secrets).
 */
export async function exportHospitalBackup(db: DbClient, hospitalId: string) {
  const hospital = await tenantManager.getHospitalRecord(hospitalId);
  if (!hospital) throw new Error('Hospital not found');

  const snapshot: Record<string, any[]> = {};
  for (const table of BACKUP_TABLES) {
    try {
      const res = await db.query(`SELECT * FROM ${table}`);
      snapshot[table] = res.rows;
    } catch {
      snapshot[table] = [];
    }
  }

  const backupObj = {
    format: 'medisense-hospital-backup-v1',
    hospitalId: hospital.id,
    hospitalCode: hospital.code,
    dbName: hospital.db_name,
    createdAt: new Date().toISOString(),
    tableCounts: Object.fromEntries(Object.entries(snapshot).map(([k, v]) => [k, v.length])),
    data: snapshot,
  };

  const json = JSON.stringify(backupObj, null, 2);
  const checksum = sha256Hex(json);
  const dir = path.join(env.backupDir, hospital.storage_namespace);
  fs.mkdirSync(dir, { recursive: true });
  const filename = `backup_${hospital.code}_${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
  const filePath = path.join(dir, filename);
  fs.writeFileSync(filePath, json, { mode: 0o600 });

  return { filename, filePath, checksum, sizeBytes: Buffer.byteLength(json), tableCounts: backupObj.tableCounts };
}

/**
 * Onboard a brand-new independent hospital with its OWN dedicated PostgreSQL database,
 * storage namespace, RBAC roles/permissions, and initial admin account.
 */
export async function onboardHospital(input: {
  code: string;
  name: string;
  city: string;
  state?: string;
  phone?: string;
  email?: string;
  hmsMode?: 'standalone' | 'integrated';
  adminEmail: string;
  adminName: string;
  adminPassword: string;
}) {
  const cleanCode = input.code.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 16);
  if (cleanCode.length < 2) throw new Error('Hospital code must be at least 2 alphanumeric chars');
  const id = `hosp_${cleanCode.toLowerCase()}`;
  const dbName = `medisense_${id}_db`;
  const storageNamespace = `${id}_vault`;

  const reg = await tenantManager.getRegistryDb();
  const exists = await reg.query('SELECT id FROM hospitals WHERE id = $1 OR code = $2', [id, cleanCode]);
  if (exists.rows[0]) throw new Error(`Hospital ${cleanCode} already exists`);

  await reg.query(
    `INSERT INTO hospitals (id, code, name, city, state, phone, email, hms_mode, status, db_name, storage_namespace, is_demo)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'active',$9,$10,FALSE)`,
    [id, cleanCode, input.name, input.city, input.state || '', input.phone || '', input.email || '', input.hmsMode || 'standalone', dbName, storageNamespace]
  );

  tenantManager.invalidateHospitalCache(id);
  await migrateHospital(id);

  const db = await tenantManager.getHospitalDb(id);
  await seedBaseRbac(db);

  const adminUserId = generateId('usr');
  await db.query(
    `INSERT INTO users (id, hospital_id, email, phone, password_hash, full_name, role, status)
     VALUES ($1,$2,$3,$4,$5,$6,'admin','active')`,
    [adminUserId, id, input.adminEmail.toLowerCase(), input.phone || null, hashPassword(input.adminPassword), input.adminName]
  );
  await reg.query(
    `INSERT INTO user_directory (id, email, phone, hospital_id, user_id_in_tenant, role, status)
     VALUES ($1,$2,$3,$4,$5,'admin','active')`,
    [generateId('udir'), input.adminEmail.toLowerCase(), input.phone || null, id, adminUserId]
  );

  return { hospitalId: id, code: cleanCode, dbName, storageNamespace, adminEmail: input.adminEmail.toLowerCase() };
}

export async function seedBaseRbac(db: DbClient) {
  const roleMeta: Record<string, [string, string]> = {
    patient: ['Patient', 'Self-service access to own health records and consents'],
    doctor: ['Doctor', 'Clinical consultations, prescriptions, lab orders, discharge approvals'],
    reception: ['Reception', 'Registration, OPD scheduling, queue tokens, check-in'],
    laboratory: ['Laboratory', 'Sample tracking, test processing, result verification'],
    nursing: ['Nursing', 'Ward/bed care, vitals, MAR, nursing notes, discharge checklist'],
    admin: ['Hospital Admin', 'Operations, staff, beds, audit logs, settings, integrations'],
    billing: ['Billing', 'Charges, payments, final bills, financial discharge'],
    insurance: ['Insurance / TPA', 'Claims, completeness verification, human approval, tracking'],
  };

  for (const [code, [name, description]] of Object.entries(roleMeta)) {
    await db.query(
      'INSERT INTO roles (code, name, description, is_system) VALUES ($1,$2,$3,TRUE) ON CONFLICT (code) DO NOTHING',
      [code, name, description]
    );
  }
  for (const p of ALL_PERMISSIONS) {
    await db.query(
      'INSERT INTO permissions (code, module, description) VALUES ($1,$2,$3) ON CONFLICT (code) DO NOTHING',
      [p.code, p.module, p.description]
    );
  }
  for (const [role, perms] of Object.entries(ROLE_PERMISSION_MAP)) {
    for (const perm of perms) {
      await db.query(
        'INSERT INTO role_permissions (role_code, permission_code) VALUES ($1,$2) ON CONFLICT DO NOTHING',
        [role, perm]
      );
    }
  }
}
