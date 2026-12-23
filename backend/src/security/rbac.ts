export const ROLES = [
  'patient',
  'doctor',
  'reception',
  'laboratory',
  'nursing',
  'admin',
  'billing',
  'insurance',
] as const;

export type Role = (typeof ROLES)[number];

export interface PermissionDef {
  code: string;
  module: string;
  description: string;
}

export const ALL_PERMISSIONS: PermissionDef[] = [
  // Patient self-service
  { code: 'patient:self_read', module: 'patient', description: 'View own medical records, bills, reports, and consents' },
  { code: 'patient:self_manage', module: 'patient', description: 'Manage own consents, devices, uploads, and sync' },
  // Reception (NO unrestricted confidential clinical notes access)
  { code: 'reception:register_patient', module: 'reception', description: 'Register new patients and prevent duplicates' },
  { code: 'reception:manage_appointments', module: 'reception', description: 'Manage appointments, OPD queue, tokens, check-in' },
  { code: 'reception:coordinate_admission', module: 'reception', description: 'Coordinate bed admissions' },
  // Clinical / Doctor
  { code: 'clinical:read', module: 'clinical', description: 'Read authorized patient clinical history, notes, diagnoses' },
  { code: 'clinical:write', module: 'clinical', description: 'Create clinical notes, diagnoses, treatment plans, referrals' },
  { code: 'prescription:write', module: 'clinical', description: 'Create digital prescriptions' },
  { code: 'lab:order', module: 'lab', description: 'Create laboratory investigation requests' },
  { code: 'discharge:initiate_and_approve', module: 'discharge', description: 'Initiate discharge, review AI draft, sign final discharge summary' },
  // Laboratory
  { code: 'lab:process', module: 'lab', description: 'Collect samples, track specimens, enter lab results' },
  { code: 'lab:verify', module: 'lab', description: 'Verify and approve final laboratory reports' },
  // Nursing
  { code: 'nursing:read', module: 'nursing', description: 'View assigned IPD patients, beds, instructions, prescriptions' },
  { code: 'nursing:write', module: 'nursing', description: 'Record vitals, nursing notes, MAR, discharge checklist' },
  // Billing (NO clinical record editing)
  { code: 'billing:read', module: 'billing', description: 'View billing records, charges, admission summaries' },
  { code: 'billing:write', module: 'billing', description: 'Generate bills, record payments, financial discharge clearance' },
  // Insurance / TPA
  { code: 'insurance:read', module: 'insurance', description: 'View insurance policies, claims, and claim packets' },
  { code: 'insurance:write', module: 'insurance', description: 'Create claims, run AI verification, approve/submit claims, update status' },
  // Admin (least privilege: NO automatic full clinical note read/write!)
  { code: 'admin:overview', module: 'admin', description: 'View hospital operational analytics and department overview' },
  { code: 'admin:manage_staff', module: 'admin', description: 'Manage staff, doctors, departments, and beds' },
  { code: 'admin:audit_read', module: 'admin', description: 'View hospital audit logs and security telemetry' },
  { code: 'admin:settings', module: 'admin', description: 'Manage hospital settings, integrations, and backups' },
  { code: 'admin:onboard_hospital', module: 'admin', description: 'Onboard or manage tenant hospital registry entries' },
  // Shared
  { code: 'documents:read', module: 'documents', description: 'Read authorized documents inside own hospital namespace' },
  { code: 'documents:upload', module: 'documents', description: 'Upload documents into own hospital namespace' },
  { code: 'ai:assist', module: 'ai', description: 'Use hospital-isolated AI drafting and extraction tools' },
  { code: 'workflows:read', module: 'workflows', description: 'View workflows assigned to own role' },
  { code: 'workflows:update', module: 'workflows', description: 'Update workflow statuses' },
];

export const ROLE_PERMISSION_MAP: Record<Role, string[]> = {
  patient: [
    'patient:self_read',
    'patient:self_manage',
    'documents:read',
    'documents:upload',
    'workflows:read',
  ],
  doctor: [
    'clinical:read',
    'clinical:write',
    'prescription:write',
    'lab:order',
    'discharge:initiate_and_approve',
    'documents:read',
    'documents:upload',
    'ai:assist',
    'workflows:read',
    'workflows:update',
  ],
  reception: [
    'reception:register_patient',
    'reception:manage_appointments',
    'reception:coordinate_admission',
    'documents:upload',
    'workflows:read',
    'workflows:update',
  ],
  laboratory: [
    'lab:process',
    'lab:verify',
    'documents:read',
    'documents:upload',
    'workflows:read',
    'workflows:update',
  ],
  nursing: [
    'nursing:read',
    'nursing:write',
    'documents:read',
    'workflows:read',
    'workflows:update',
  ],
  billing: [
    'billing:read',
    'billing:write',
    'documents:read',
    'documents:upload',
    'workflows:read',
    'workflows:update',
  ],
  insurance: [
    'insurance:read',
    'insurance:write',
    'billing:read',
    'documents:read',
    'documents:upload',
    'ai:assist',
    'workflows:read',
    'workflows:update',
  ],
  // Least-privilege admin: operational governance, staff, beds, audit, settings — NOT unrestricted clinical notes!
  admin: [
    'admin:overview',
    'admin:manage_staff',
    'admin:audit_read',
    'admin:settings',
    'admin:onboard_hospital',
    'billing:read',
    'insurance:read',
    'ai:assist',
    'workflows:read',
    'workflows:update',
  ],
};

export function hasPermission(role: string, permission: string): boolean {
  const list = ROLE_PERMISSION_MAP[role as Role];
  return Array.isArray(list) && list.includes(permission);
}

export function getRoleDashboardPath(role: string): string {
  const map: Record<string, string> = {
    patient: '/portal/patient',
    doctor: '/portal/doctor',
    reception: '/portal/reception',
    laboratory: '/portal/laboratory',
    nursing: '/portal/nursing',
    admin: '/portal/admin',
    billing: '/portal/billing',
    insurance: '/portal/insurance',
  };
  return map[role] || '/login';
}
