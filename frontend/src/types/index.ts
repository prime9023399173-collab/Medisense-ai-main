export type Role =
  | 'patient'
  | 'doctor'
  | 'reception'
  | 'laboratory'
  | 'nursing'
  | 'admin'
  | 'billing'
  | 'insurance';

export interface AuthUser {
  id: string;
  email: string;
  phone?: string | null;
  fullName: string;
  role: Role;
  departmentId?: string | null;
  permissions: string[];
}

export interface HospitalInfo {
  id: string;
  code: string;
  name: string;
  city?: string | null;
  state?: string | null;
  hmsMode: 'standalone' | 'integrated';
  isDemo?: boolean;
}

export interface NotificationItem {
  id: string;
  title: string;
  message: string;
  category: string;
  severity: 'info' | 'success' | 'warning' | 'critical';
  is_read: boolean;
  created_at: string;
}
