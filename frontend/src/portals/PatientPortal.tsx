import React, { useEffect, useState } from 'react';
import {
  Calendar,
  CreditCard,
  Download,
  FileText,
  FlaskConical,
  FolderLock,
  HeartPulse,
  Pill,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Upload,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { AppShell, type NavItem } from '../components/AppShell';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  Input,
  LoadingState,
  StatCard,
  fmtCurrency,
  fmtDate,
  statusTone,
} from '../components/ui';
import { useAuth } from '../context/AuthContext';
import { apiRequest, downloadAuthorizedFile } from '../services/api';
import { loadEncryptedSnapshot, saveEncryptedSnapshot, type EncryptedVaultMeta } from '../services/offlineSync';

export function PatientPortal() {
  const { user, hospital } = useAuth();
  const [tab, setTab] = useState('overview');
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [offlineMode, setOfflineMode] = useState(false);
  const [vaultMeta, setVaultMeta] = useState<EncryptedVaultMeta | null>(null);
  const [msg, setMsg] = useState<{ tone: 'success' | 'error' | 'info' | 'warning'; text: string } | null>(null);

  const [uploadTitle, setUploadTitle] = useState('');
  const [uploadContent, setUploadContent] = useState('');
  const [consentForm, setConsentForm] = useState({ granteeId: '', purpose: 'Second opinion consultation', scope: 'labs,prescriptions' });

  const load = async () => {
    setLoading(true);
    try {
      const res = await apiRequest('/api/patient/dashboard');
      setData(res);
      setOfflineMode(false);
      if (hospital && user) {
        const meta = await saveEncryptedSnapshot(hospital.id, user.id, res, res.syncVersion || 1);
        setVaultMeta(meta);
      }
    } catch (e: any) {
      if (hospital && user) {
        const cached = await loadEncryptedSnapshot(hospital.id, user.id);
        if (cached) {
          setData(cached.data);
          setOfflineMode(true);
          setMsg({ tone: 'warning', text: `Offline mode: showing encrypted cached records from ${fmtDate(cached.savedAt)}.` });
        } else {
          setMsg({ tone: 'error', text: e.message });
        }
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, []);

  const navItems: NavItem[] = [
    { id: 'overview', label: 'My Health Summary', icon: <HeartPulse className="w-4 h-4" /> },
    { id: 'prescriptions', label: 'Prescriptions', icon: <Pill className="w-4 h-4" />, badge: data?.prescriptions?.length },
    { id: 'labs', label: 'Verified Lab Reports', icon: <FlaskConical className="w-4 h-4" /> },
    { id: 'visits', label: 'Visits & Discharge', icon: <Calendar className="w-4 h-4" /> },
    { id: 'billing', label: 'Bills & Insurance', icon: <CreditCard className="w-4 h-4" /> },
    { id: 'vault', label: 'Document Vault', icon: <FolderLock className="w-4 h-4" /> },
    { id: 'security', label: 'Consent & Devices', icon: <ShieldCheck className="w-4 h-4" /> },
  ];

  const syncNow = async () => {
    try {
      const res = await apiRequest('/api/patient/sync', {
        method: 'POST',
        body: { lastSyncVersion: data?.syncVersion || 0 },
      });
      await load();
      setMsg({ tone: 'success', text: `Synchronized with ${hospital?.name} (server v${res.serverVersion}, ${res.conflicts?.length || 0} conflicts).` });
    } catch (e: any) {
      setMsg({ tone: 'error', text: e.message });
    }
  };

  const uploadDoc = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/documents/upload', {
        method: 'POST',
        body: { filename: `${uploadTitle.replace(/\s+/g, '_')}.txt`, title: uploadTitle, contentText: uploadContent, category: 'patient_upload' },
      });
      setUploadTitle('');
      setUploadContent('');
      setMsg({ tone: 'success', text: 'Encrypted record uploaded to your private hospital vault.' });
      load();
    } catch (err: any) {
      setMsg({ tone: 'error', text: err.message });
    }
  };

  const grantConsent = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/patient/consents', { method: 'POST', body: consentForm });
      setConsentForm({ granteeId: '', purpose: 'Second opinion consultation', scope: 'labs,prescriptions' });
      setMsg({ tone: 'success', text: 'Consent recorded and logged in audit trail.' });
      load();
    } catch (err: any) {
      setMsg({ tone: 'error', text: err.message });
    }
  };

  const revokeConsent = async (id: string) => {
    await apiRequest(`/api/patient/consents/${id}/revoke`, { method: 'POST' });
    load();
  };

  const revokeDevice = async (id: string) => {
    await apiRequest(`/api/patient/devices/${id}/revoke`, { method: 'POST' });
    setMsg({ tone: 'info', text: 'Device session remotely revoked.' });
    load();
  };

  const p = data?.profile || {};
  const allergies = (() => { try { return JSON.parse(p.allergies_json || '[]'); } catch { return []; } })();
  const conditions = (() => { try { return JSON.parse(p.chronic_conditions_json || '[]'); } catch { return []; } })();

  return (
    <AppShell
      portalTitle="Patient Portal"
      portalSubtitle={`Patient ID: ${p.hospital_patient_id || '—'} · Verified Records`}
      navItems={navItems}
      activeTab={tab}
      onTabChange={setTab}
      onRefresh={load}
    >
      {msg && <Alert tone={msg.tone} onClose={() => setMsg(null)}>{msg.text}</Alert>}
      {loading && !data ? <LoadingState /> : (
        <>
          {tab === 'overview' && (
            <div className="space-y-6">
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <StatCard label="Prescriptions" value={data?.prescriptions?.length || 0} icon={<Pill className="w-5 h-5" />} />
                <StatCard label="Verified Reports" value={data?.labReports?.length || 0} hint="Only lab-verified" icon={<FlaskConical className="w-5 h-5" />} tone="green" />
                <StatCard label="Open Balance" value={fmtCurrency((data?.bills || []).reduce((s: number, b: any) => s + Number(b.balance_amount || 0), 0))} icon={<CreditCard className="w-5 h-5" />} tone="amber" />
                <StatCard label="Sync Version" value={`v${data?.syncVersion || 1}`} hint={offlineMode ? 'Offline cache' : 'Synced'} icon={offlineMode ? <WifiOff className="w-5 h-5" /> : <Wifi className="w-5 h-5" />} tone="indigo" />
              </div>

              <div className="grid lg:grid-cols-3 gap-5">
                <Card className="lg:col-span-2">
                  <CardHeader title="Patient Identity & Medical Profile" subtitle={`Official source: ${data?.hospital?.name}`} />
                  <div className="p-5 grid sm:grid-cols-2 gap-4 text-xs">
                    <div><span className="text-slate-400">Hospital Patient ID</span><p className="font-mono font-bold text-brand-700 mt-0.5">{p.hospital_patient_id}</p></div>
                    <div><span className="text-slate-400">Full Name / Gender</span><p className="font-semibold text-slate-900 mt-0.5">{p.full_name} · {p.gender || '—'}</p></div>
                    <div><span className="text-slate-400">Blood Group / Phone</span><p className="font-medium text-slate-800 mt-0.5">{p.blood_group || '—'} · {p.phone}</p></div>
                    <div><span className="text-slate-400">Emergency Contact</span><p className="font-medium text-slate-800 mt-0.5">{p.emergency_contact_name || '—'} ({p.emergency_contact_phone || '—'})</p></div>
                    <div className="sm:col-span-2">
                      <span className="text-slate-400">Allergies</span>
                      <div className="flex flex-wrap gap-1.5 mt-1">{allergies.length ? allergies.map((a: string) => <Badge key={a} tone="red">{a}</Badge>) : <span className="text-slate-500">None recorded</span>}</div>
                    </div>
                    <div className="sm:col-span-2">
                      <span className="text-slate-400">Chronic Conditions</span>
                      <div className="flex flex-wrap gap-1.5 mt-1">{conditions.length ? conditions.map((c: string) => <Badge key={c} tone="amber">{c}</Badge>) : <span className="text-slate-500">None recorded</span>}</div>
                    </div>
                    <div className="sm:col-span-2 p-3 rounded-xl bg-slate-50 text-slate-700">{p.medical_history_summary || 'No summary recorded yet.'}</div>
                  </div>
                </Card>

                <Card>
                  <CardHeader title="Offline & Encrypted Sync" action={<Button size="sm" variant="secondary" onClick={syncNow}><RefreshCw className="w-3.5 h-3.5" /> Sync</Button>} />
                  <div className="p-5 space-y-3 text-xs">
                    <div className="flex items-center justify-between"><span className="text-slate-500">Local Encryption</span><Badge tone={vaultMeta?.encrypted ? 'green' : 'amber'}>{vaultMeta?.encrypted ? 'AES-256-GCM' : 'Server Only'}</Badge></div>
                    <div className="flex items-center justify-between"><span className="text-slate-500">Last Synced</span><span className="font-medium">{fmtDate(vaultMeta?.lastSyncedAt || data?.syncedAt)}</span></div>
                    <p className="text-[11px] text-slate-500 leading-relaxed">{vaultMeta?.storageNotice || 'Browser storage is non-permanent; the hospital retains official medical records.'}</p>
                    <p className="text-[11px] text-slate-400">Cross-hospital records are NEVER merged automatically without explicit consent.</p>
                  </div>
                </Card>
              </div>
            </div>
          )}

          {tab === 'prescriptions' && (
            <div className="space-y-4">
              {(data?.prescriptions || []).length === 0 ? <Card><EmptyState title="No prescriptions yet" /></Card> : data.prescriptions.map((rx: any) => (
                <Card key={rx.id}>
                  <CardHeader title={`${rx.rx_number} — ${rx.diagnosis_summary || 'Prescription'}`} subtitle={`Issued by ${rx.doctor_name} (${rx.specialization}) · ${fmtDate(rx.created_at)}`} action={<Badge tone={statusTone(rx.status)}>{rx.status}</Badge>} />
                  <div className="p-5 space-y-2">
                    {(rx.items || []).map((it: any) => (
                      <div key={it.id} className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl bg-sky-50/60 border border-sky-100 text-xs">
                        <div>
                          <span className="font-semibold text-slate-900">{it.medication_name}</span> — {it.dosage} · {it.frequency} · {it.duration}
                          {it.instructions && <p className="text-slate-500 mt-0.5">{it.instructions}</p>}
                        </div>
                        <Badge tone="blue">{it.route}</Badge>
                      </div>
                    ))}
                  </div>
                </Card>
              ))}
            </div>
          )}

          {tab === 'labs' && (
            <div className="space-y-4">
              <Alert tone="info">Only laboratory-verified final reports appear here. Pending or unverified results are withheld until pathologist sign-off.</Alert>
              {(data?.labReports || []).length === 0 ? <Card><EmptyState title="No verified lab reports yet" /></Card> : data.labReports.map((lr: any) => (
                <Card key={lr.id}>
                  <CardHeader
                    title={`${lr.test_name} (${lr.order_number})`}
                    subtitle={`Ordered by ${lr.ordered_by_name} · Verified ${fmtDate(lr.verified_at)}`}
                    action={
                      <div className="flex items-center gap-2">
                        <Badge tone={statusTone(lr.reference_flag)}>{lr.reference_flag || 'normal'}</Badge>
                        {lr.report_document_id && (
                          <Button size="sm" variant="secondary" onClick={() => downloadAuthorizedFile(lr.report_document_id, `${lr.order_number}.txt`)}>
                            <Download className="w-3.5 h-3.5" /> Report
                          </Button>
                        )}
                      </div>
                    }
                  />
                  <div className="p-5 text-xs space-y-2">
                    <p className="text-slate-800 font-medium">{lr.result_summary}</p>
                    {lr.interpretation && <p className="text-slate-500">{lr.interpretation}</p>}
                  </div>
                </Card>
              ))}
            </div>
          )}

          {tab === 'visits' && (
            <div className="space-y-5">
              <Card>
                <CardHeader title="Approved Discharge Summaries" subtitle="Only doctor-signed discharge summaries are published" />
                <div className="p-5 space-y-3">
                  {(data?.dischargeSummaries || []).length === 0 ? <EmptyState title="No approved discharge summaries" /> : data.dischargeSummaries.map((ds: any) => (
                    <div key={ds.id} className="p-4 rounded-xl border border-slate-200 bg-slate-50/50 text-xs space-y-1.5">
                      <div className="flex items-center justify-between"><span className="font-semibold text-slate-900">{ds.diagnosis_at_discharge}</span><Badge tone="green">Signed by {ds.doctor_name}</Badge></div>
                      <p className="text-slate-700 whitespace-pre-wrap">{ds.summary_text}</p>
                      <p className="text-slate-500"><strong>Follow-up:</strong> {ds.follow_up_instructions}</p>
                    </div>
                  ))}
                </div>
              </Card>
              <Card>
                <CardHeader title="OPD Appointments & IPD Admissions" />
                <div className="p-5 grid md:grid-cols-2 gap-4 text-xs">
                  {(data?.appointments || []).map((a: any) => (
                    <div key={a.id} className="p-3.5 rounded-xl border border-slate-200">
                      <div className="flex justify-between"><span className="font-semibold">{a.doctor_name}</span><Badge tone={statusTone(a.status)}>{a.status}</Badge></div>
                      <p className="text-slate-500 mt-1">{a.appointment_date} at {a.slot_time} · Token {a.token_number}</p>
                    </div>
                  ))}
                  {(data?.admissions || []).map((adm: any) => (
                    <div key={adm.id} className="p-3.5 rounded-xl border border-sky-200 bg-sky-50/40">
                      <div className="flex justify-between"><span className="font-semibold">{adm.admission_number}</span><Badge tone={statusTone(adm.status)}>{adm.status}</Badge></div>
                      <p className="text-slate-600 mt-1">{adm.ward_name} · Bed {adm.bed_number} · {adm.doctor_name}</p>
                    </div>
                  ))}
                </div>
              </Card>
            </div>
          )}

          {tab === 'billing' && (
            <div className="grid lg:grid-cols-2 gap-5">
              <Card>
                <CardHeader title="My Hospital Bills" />
                <div className="p-5 space-y-3">
                  {(data?.bills || []).length === 0 ? <EmptyState title="No bills found" /> : data.bills.map((b: any) => (
                    <div key={b.id} className="p-4 rounded-xl border border-slate-200 text-xs flex justify-between items-center">
                      <div>
                        <p className="font-semibold text-slate-900">{b.bill_number}</p>
                        <p className="text-slate-500">Total {fmtCurrency(b.total_amount)} · Paid {fmtCurrency(b.paid_amount)}</p>
                      </div>
                      <div className="text-right space-y-1">
                        <Badge tone={statusTone(b.status)}>{b.status}</Badge>
                        <p className="text-[11px] text-slate-600">Due: {fmtCurrency(b.balance_amount)}</p>
                      </div>
                    </div>
                  ))}
                </div>
              </Card>
              <Card>
                <CardHeader title="Insurance Policies & Claims" />
                <div className="p-5 space-y-3 text-xs">
                  {(data?.insurancePolicies || []).map((pol: any) => (
                    <div key={pol.id} className="p-4 rounded-xl border border-sky-200 bg-sky-50/40">
                      <p className="font-semibold text-slate-900">{pol.insurer_name}</p>
                      <p className="text-slate-600">Policy {pol.policy_number} · Sum Insured {fmtCurrency(pol.sum_insured)}</p>
                    </div>
                  ))}
                  {(data?.claims || []).map((cl: any) => (
                    <div key={cl.id} className="p-3.5 rounded-xl border border-slate-200 flex justify-between items-center">
                      <div><p className="font-semibold">{cl.claim_number}</p><p className="text-slate-500">Claimed {fmtCurrency(cl.claimed_amount)}</p></div>
                      <Badge tone={statusTone(cl.status)}>{cl.status}</Badge>
                    </div>
                  ))}
                </div>
              </Card>
            </div>
          )}

          {tab === 'vault' && (
            <div className="grid lg:grid-cols-3 gap-5">
              <Card className="lg:col-span-2">
                <CardHeader title="Encrypted Document Vault" subtitle={`Private namespace scoped to ${data?.hospital?.name}`} />
                <div className="divide-y divide-slate-100">
                  {(data?.documents || []).map((doc: any) => (
                    <div key={doc.id} className="px-5 py-3.5 flex items-center justify-between gap-3 text-xs">
                      <div className="flex items-center gap-3 min-w-0">
                        <FileText className="w-4 h-4 text-brand-600 shrink-0" />
                        <div className="min-w-0">
                          <p className="font-semibold text-slate-900 truncate">{doc.title}</p>
                          <p className="text-[11px] text-slate-500">Source: {doc.source} · {fmtDate(doc.created_at)}</p>
                        </div>
                      </div>
                      <Button size="sm" variant="secondary" onClick={() => downloadAuthorizedFile(doc.id, doc.original_filename)}>
                        <Download className="w-3.5 h-3.5" /> Download
                      </Button>
                    </div>
                  ))}
                </div>
              </Card>
              <Card>
                <CardHeader title="Upload Medical Record" />
                <form onSubmit={uploadDoc} className="p-5 space-y-3">
                  <Input label="Record Title" value={uploadTitle} onChange={(e) => setUploadTitle(e.target.value)} placeholder="Outside Prescription" required />
                  <Input label="Notes / Summary Text" value={uploadContent} onChange={(e) => setUploadContent(e.target.value)} placeholder="Encrypted text stored in vault" required />
                  <Button type="submit" className="w-full" size="sm"><Upload className="w-3.5 h-3.5" /> Encrypt & Upload</Button>
                </form>
              </Card>
            </div>
          )}

          {tab === 'security' && (
            <div className="grid lg:grid-cols-2 gap-5">
              <Card>
                <CardHeader title="Consent Management" subtitle="Explicit authorization required before sharing records" />
                <div className="p-5 space-y-4">
                  <form onSubmit={grantConsent} className="space-y-2.5 p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                    <Input label="Grantee (Doctor/Hospital ID)" value={consentForm.granteeId} onChange={(e) => setConsentForm({ ...consentForm, granteeId: e.target.value })} placeholder="e.g. DOC-EXT-201" required />
                    <Input label="Purpose" value={consentForm.purpose} onChange={(e) => setConsentForm({ ...consentForm, purpose: e.target.value })} required />
                    <Button type="submit" size="sm">Grant Explicit Consent</Button>
                  </form>
                  {(data?.consents || []).map((c: any) => (
                    <div key={c.id} className="flex items-center justify-between gap-2 p-3 rounded-xl border border-slate-200 text-xs">
                      <div><p className="font-semibold">{c.grantee_id} ({c.scope})</p><p className="text-slate-500">{c.purpose}</p></div>
                      {c.status === 'granted' ? <Button size="sm" variant="danger" onClick={() => revokeConsent(c.id)}>Revoke</Button> : <Badge tone="slate">{c.status}</Badge>}
                    </div>
                  ))}
                </div>
              </Card>

              <Card>
                <CardHeader title="Connected Devices & Remote Revoke" />
                <div className="p-5 space-y-3">
                  {(data?.devices || []).map((d: any) => (
                    <div key={d.id} className="flex items-center justify-between gap-2 p-3 rounded-xl border border-slate-200 text-xs">
                      <div className="flex items-center gap-2.5">
                        <Smartphone className="w-4 h-4 text-brand-600" />
                        <div><p className="font-semibold">{d.device_name}</p><p className="text-[11px] text-slate-400">Sync v{d.last_sync_version} · {fmtDate(d.last_seen_at)}</p></div>
                      </div>
                      {d.status === 'active' ? <Button size="sm" variant="danger" onClick={() => revokeDevice(d.id)}>Revoke</Button> : <Badge tone="red">revoked</Badge>}
                    </div>
                  ))}
                </div>
              </Card>
            </div>
          )}
        </>
      )}
    </AppShell>
  );
}
