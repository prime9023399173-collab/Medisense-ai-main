import React, { useState } from 'react';
import { Activity, Building2, Lock, ShieldCheck, Smartphone } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { apiRequest } from '../services/api';
import { Alert, Badge, Button, Card, Input } from '../components/ui';

const DEMO_ACCOUNTS = [
  { role: 'Admin', email: 'admin@sunrise.demo', hospital: 'SUN', desc: 'Sunrise Hospital' },
  { role: 'Doctor', email: 'doctor@sunrise.demo', hospital: 'SUN', desc: 'Dr. Ananya Kulkarni' },
  { role: 'Reception', email: 'reception@sunrise.demo', hospital: 'SUN', desc: 'Front Desk & Queue' },
  { role: 'Laboratory', email: 'lab@sunrise.demo', hospital: 'SUN', desc: 'Samples & Reports' },
  { role: 'Nursing', email: 'nursing@sunrise.demo', hospital: 'SUN', desc: 'Ward, Vitals & MAR' },
  { role: 'Billing', email: 'billing@sunrise.demo', hospital: 'SUN', desc: 'Bills & Discharge' },
  { role: 'Insurance', email: 'insurance@sunrise.demo', hospital: 'SUN', desc: 'Claims & AI Check' },
  { role: 'Patient', email: 'patient@sunrise.demo', hospital: 'SUN', desc: 'Aarav Sharma' },
  { role: 'Apex Doctor', email: 'doctor@apex.demo', hospital: 'APX', desc: 'Isolated Hospital B' },
];

export function LoginPage() {
  const { login, loginWithToken } = useAuth();
  const [mode, setMode] = useState<'password' | 'otp'>('password');
  const [email, setEmail] = useState('admin@sunrise.demo');
  const [password, setPassword] = useState('Demo@123');
  const [phone, setPhone] = useState('+919811100001');
  const [otp, setOtp] = useState('');
  const [demoOtpHint, setDemoOtpHint] = useState<string | null>(null);
  const [otpSent, setOtpSent] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handlePasswordLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      await login(email, password);
    } catch (err: any) {
      setError(err?.message || 'Sign in failed');
    } finally {
      setLoading(false);
    }
  };

  const requestOtp = async () => {
    setError(null);
    setLoading(true);
    try {
      const res = await apiRequest('/api/auth/otp/request', {
        method: 'POST',
        auth: false,
        body: { phone },
      });
      setOtpSent(true);
      setDemoOtpHint(res.demoOtp || null);
      if (res.demoOtp) setOtp(res.demoOtp);
    } catch (err: any) {
      setError(err?.message || 'OTP request failed');
    } finally {
      setLoading(false);
    }
  };

  const verifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await apiRequest('/api/auth/otp/verify', {
        method: 'POST',
        auth: false,
        body: { phone, otp, deviceName: 'Mobile Web PWA' },
      });
      loginWithToken({ token: res.token, user: res.user, hospital: res.hospital });
    } catch (err: any) {
      setError(err?.message || 'OTP verification failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col lg:flex-row bg-gradient-to-br from-sky-50 via-white to-blue-50/70">
      {/* Left branding panel */}
      <div className="lg:w-[46%] p-8 lg:p-14 flex flex-col justify-between med-gradient text-white">
        <div>
          <div className="inline-flex items-center gap-2.5 bg-white/15 backdrop-blur px-3.5 py-2 rounded-xl border border-white/20">
            <Activity className="w-5 h-5" />
            <span className="font-bold tracking-tight">MediSense AI</span>
          </div>
          <h1 className="text-3xl lg:text-4xl font-bold leading-tight mt-8 tracking-tight">
            One Unified Platform.<br />Isolated Database Per Hospital.
          </h1>
          <p className="text-sky-100 text-sm lg:text-base mt-4 max-w-md leading-relaxed">
            Commercial multi-hospital HMS and medical intelligence connecting Patients, Doctors, Reception, Laboratory, Nursing, Administration, Billing, and Insurance / TPA.
          </p>

          <div className="mt-8 space-y-3 max-w-md">
            {[
              { icon: <ShieldCheck className="w-4 h-4" />, text: 'Strict DB-per-hospital tenant isolation & encrypted storage vaults' },
              { icon: <Building2 className="w-4 h-4" />, text: 'Standalone HMS mode & FHIR/REST existing HMS integration' },
              { icon: <Lock className="w-4 h-4" />, text: 'Human-reviewed AI safety guardrails & tamper-evident audit logs' },
            ].map((f, i) => (
              <div key={i} className="flex items-center gap-3 text-xs text-sky-50 bg-white/10 rounded-xl px-3.5 py-2.5 border border-white/10">
                {f.icon}
                <span>{f.text}</span>
              </div>
            ))}
          </div>
        </div>
        <p className="text-[11px] text-sky-100/80 mt-10">
          Synthetic DEMO DATA enabled · Never use real patient information in development mode.
        </p>
      </div>

      {/* Right common login panel */}
      <div className="flex-1 flex items-center justify-center p-6 lg:p-12">
        <div className="w-full max-w-lg space-y-5">
          <Card className="p-6 lg:p-8">
            <div className="flex items-center justify-between gap-3 mb-5">
              <div>
                <h2 className="text-xl font-bold text-slate-900">Sign in to MediSense</h2>
                <p className="text-xs text-slate-500 mt-0.5">Automatic server-side hospital routing & role redirect</p>
              </div>
              <Badge tone="blue">Unified Login</Badge>
            </div>

            <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-xl mb-5">
              <button
                type="button"
                onClick={() => { setMode('password'); setError(null); }}
                className={`py-2 text-xs font-medium rounded-lg transition flex items-center justify-center gap-1.5 ${mode === 'password' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-500'}`}
              >
                <Lock className="w-3.5 h-3.5" /> Email & Password
              </button>
              <button
                type="button"
                onClick={() => { setMode('otp'); setError(null); }}
                className={`py-2 text-xs font-medium rounded-lg transition flex items-center justify-center gap-1.5 ${mode === 'otp' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-500'}`}
              >
                <Smartphone className="w-3.5 h-3.5" /> Mobile OTP
              </button>
            </div>

            {error && <div className="mb-4"><Alert tone="error">{error}</Alert></div>}

            {mode === 'password' ? (
              <form onSubmit={handlePasswordLogin} className="space-y-4">
                <Input label="Work or Patient Email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required placeholder="name@hospital.demo" />
                <Input label="Password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} required placeholder="••••••••" />
                <Button type="submit" className="w-full py-2.5" loading={loading}>
                  Sign In & Redirect to Portal
                </Button>
              </form>
            ) : (
              <form onSubmit={verifyOtp} className="space-y-4">
                <Input label="Registered Mobile Number" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+919811100001" required />
                {!otpSent ? (
                  <Button type="button" onClick={requestOtp} className="w-full py-2.5" loading={loading}>
                    Send Verification OTP
                  </Button>
                ) : (
                  <>
                    {demoOtpHint && (
                      <Alert tone="info">
                        DEMO MODE: SMS gateway not connected. Generated OTP: <strong>{demoOtpHint}</strong>
                      </Alert>
                    )}
                    <Input label="6-Digit OTP" value={otp} onChange={(e) => setOtp(e.target.value)} placeholder="123456" required />
                    <Button type="submit" className="w-full py-2.5" loading={loading}>
                      Verify & Sign In
                    </Button>
                  </>
                )}
              </form>
            )}
          </Card>

          <Card className="p-4">
            <div className="flex items-center justify-between mb-2.5">
              <span className="text-xs font-semibold text-slate-700">Quick-Fill Demo Accounts (Password: <code className="text-brand-700">Demo@123</code>)</span>
              <Badge tone="indigo">DEMO DATA</Badge>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {DEMO_ACCOUNTS.map((acc) => (
                <button
                  key={acc.email}
                  type="button"
                  onClick={() => {
                    setMode('password');
                    setEmail(acc.email);
                    setPassword('Demo@123');
                  }}
                  className="text-left p-2 rounded-xl border border-slate-200 hover:border-brand-300 hover:bg-sky-50/50 transition"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold text-slate-900">{acc.role}</span>
                    <span className="text-[9px] font-bold text-brand-700 bg-sky-100 px-1.5 rounded">{acc.hospital}</span>
                  </div>
                  <p className="text-[10px] text-slate-500 truncate mt-0.5">{acc.desc}</p>
                </button>
              ))}
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}
