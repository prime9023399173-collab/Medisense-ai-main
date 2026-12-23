import React from 'react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { LoadingState } from './components/ui';
import { LoginPage } from './portals/LoginPage';
import { AdminPortal } from './portals/AdminPortal';
import { PatientPortal } from './portals/PatientPortal';
import { DoctorPortal } from './portals/DoctorPortal';
import { ReceptionPortal } from './portals/ReceptionPortal';
import { LabPortal } from './portals/LabPortal';
import { NursingPortal } from './portals/NursingPortal';
import { BillingPortal } from './portals/BillingPortal';
import { InsurancePortal } from './portals/InsurancePortal';

function PortalRouter() {
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <LoadingState label="Verifying secure MediSense session..." />
      </div>
    );
  }

  if (!user) return <LoginPage />;

  switch (user.role) {
    case 'admin':
      return <AdminPortal />;
    case 'patient':
      return <PatientPortal />;
    case 'doctor':
      return <DoctorPortal />;
    case 'reception':
      return <ReceptionPortal />;
    case 'laboratory':
      return <LabPortal />;
    case 'nursing':
      return <NursingPortal />;
    case 'billing':
      return <BillingPortal />;
    case 'insurance':
      return <InsurancePortal />;
    default:
      return <LoginPage />;
  }
}

export default function App() {
  return (
    <AuthProvider>
      <PortalRouter />
    </AuthProvider>
  );
}
