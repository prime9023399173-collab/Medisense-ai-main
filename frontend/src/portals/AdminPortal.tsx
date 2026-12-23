import React, { useEffect, useState } from 'react';
import {
  Activity,
  BedDouble,
  Building2,
  CreditCard,
  Database,
  Download,
  FileSearch,
  LayoutDashboard,
  Link2,
  Plus,
  ShieldCheck,
  Sparkles,
  Users,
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
  Modal,
  Select,
  StatCard,
  fmtCurrency,
  fmtDate,
  statusTone,
} from '../components/ui';
import { apiRequest } from '../services/api';

export function AdminPortal() {
  const [tab, setTab] = useState('overview');
  const [data, setData] = useState<any>(null);
  const [integrations, setIntegrations] = useState<any>({ integrations: [], logs: [] });
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState<{ tone: 'success' | 'error' | 'info'; text: string } | null>(null);
  const [aiBrief, setAiBrief] = useState<string | null>(null);
  const [aiLoading, setAiLoading] = useState(false);

  const [staffModal, setStaffModal] = useState(false);
  const [staffForm, setStaffForm] = useState({ fullName: '', email: '', role: 'doctor', password: 'Welcome@123', specialization: 'Internal Medicine', designation: 'Staff' });

  const [hospModal, setHospModal] = useState(false);
  const [hospForm, setHospForm] = useState({ code: '', name: '', city: '', adminName: '', adminEmail: '', adminPassword: 'Admin@123', hmsMode: 'standalone' });

  const load = async () => {
    setLoading(true);
    try {
      const [ov, ints] = await Promise.all([
        apiRequest('/api/admin/overview'),
        apiRequest('/api/integrations'),
      ]);
      setData(ov);
      setIntegrations(ints);
    } catch (e: any) {
      setMsg({ tone: 'error', text: e.message });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, []);

  const navItems: NavItem[] = [
    { id: 'overview', label: 'Hospital Overview', icon: <LayoutDashboard className="w-4 h-4" /> },
    { id: 'staff', label: 'Staff & Doctors', icon: <Users className="w-4 h-4" /> },
    { id: 'beds', label: 'Wards & Beds', icon: <BedDouble className="w-4 h-4" /> },
    { id: 'workflows', label: 'Workflows & Ops', icon: <Activity className="w-4 h-4" />, badge: data?.metrics?.open_workflows },
    { id: 'audit', label: 'Audit Logs', icon: <FileSearch className="w-4 h-4" /> },
    { id: 'integrations', label: 'HMS Integrations', icon: <Link2 className="w-4 h-4" /> },
    { id: 'hospitals', label: 'Tenant Registry', icon: <Building2 className="w-4 h-4" /> },
  ];

  const runAiBrief = async () => {
    setAiLoading(true);
    try {
      const res = await apiRequest('/api/ai/admin-summary', { method: 'POST' });
      setAiBrief(`${res.result.briefing} (${res.mode === 'live_openrouter' ? 'OpenRouter Live' : 'Synthetic Demo Mode'})`);
    } catch (e: any) {
      setMsg({ tone: 'error', text: e.message });
    } finally {
      setAiLoading(false);
    }
  };

  const triggerBackup = async () => {
    try {
      const res = await apiRequest('/api/admin/backup', { method: 'POST' });
      setMsg({ tone: 'success', text: `Hospital backup saved: ${res.backup.filename} (${Math.round(res.backup.sizeBytes / 1024)} KB, SHA-256 verified).` });
      load();
    } catch (e: any) {
      setMsg({ tone: 'error', text: e.message });
    }
  };

  const addStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/admin/staff', { method: 'POST', body: staffForm });
      setStaffModal(false);
      setMsg({ tone: 'success', text: `Created ${staffForm.role} account for ${staffForm.fullName}.` });
      load();
    } catch (err: any) {
      setMsg({ tone: 'error', text: err.message });
    }
  };

  const onboardHospital = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiRequest('/api/admin/hospitals/onboard', { method: 'POST', body: hospForm });
      setHospModal(false);
      setMsg({ tone: 'success', text: `Provisioned isolated DB ${res.hospital.dbName} and vault ${res.hospital.storageNamespace}!` });
      load();
    } catch (err: any) {
      setMsg({ tone: 'error', text: err.message });
    }
  };

  const updateBedStatus = async (bedId: string, status: string) => {
    try {
      await apiRequest(`/api/admin/beds/${bedId}`, { method: 'PATCH', body: { status } });
      load();
    } catch (err: any) {
      setMsg({ tone: 'error', text: err.message });
    }
  };

  const simulateHms = async (intId: string, resourceType: string) => {
    try {
      await apiRequest(`/api/integrations/${intId}/simulate-sync`, { method: 'POST', body: { resourceType } });
      setMsg({ tone: 'success', text: `Synthetic HMS sync completed for ${resourceType}.` });
      load();
    } catch (err: any) {
      setMsg({ tone: 'error', text: err.message });
    }
  };

  const m = data?.metrics || {};

  return (
    <AppShell
      portalTitle="Administration"
      portalSubtitle="Operations, Staff, Tenant Isolation, Audit & Integrations"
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
                <StatCard label="Registered Patients" value={m.total_patients ?? 0} hint="Hospital-specific IDs" icon={<Users className="w-5 h-5" />} />
                <StatCard label="Active IPD / Beds" value={`${m.active_ipd ?? 0} / ${m.total_beds ?? 0}`} hint={`${m.occupied_beds ?? 0} occupied`} icon={<BedDouble className="w-5 h-5" />} tone="indigo" />
                <StatCard label="Billed / Collected" value={fmtCurrency(m.total_billed)} hint={`${fmtCurrency(m.total_collected)} collected`} icon={<CreditCard className="w-5 h-5" />} tone="green" />
                <StatCard label="Open Workflows" value={m.open_workflows ?? 0} hint={`${m.total_claims ?? 0} insurance claims`} icon={<Activity className="w-5 h-5" />} tone="amber" />
              </div>

              <div className="grid lg:grid-cols-3 gap-5">
                <Card className="lg:col-span-2">
                  <CardHeader
                    title="AI Operational Briefing"
                    subtitle="Aggregated metrics only — zero PHI sent to external AI"
                    action={
                      <Button size="sm" onClick={runAiBrief} loading={aiLoading}>
                        <Sparkles className="w-3.5 h-3.5" /> Generate Briefing
                      </Button>
                    }
                  />
                  <div className="p-5">
                    {aiBrief ? (
                      <div className="p-4 rounded-xl bg-sky-50/70 border border-sky-100 text-sm text-slate-800 leading-relaxed">{aiBrief}</div>
                    ) : (
                      <p className="text-xs text-slate-500">Click "Generate Briefing" to produce a hospital-scoped operational summary via the Central AI Engine (runs safely in synthetic demo mode if no OpenRouter key is set).</p>
                    )}
                    <div className="mt-4 pt-4 border-t border-slate-100 flex flex-wrap gap-2">
                      <Badge tone="green"><ShieldCheck className="w-3 h-3 mr-1" /> Least-Privilege Active</Badge>
                      <Badge tone="blue"><Database className="w-3 h-3 mr-1" /> DB: {data?.hospital?.dbName}</Badge>
                      <Badge tone="slate">Vault: {data?.hospital?.storageNamespace}</Badge>
                    </div>
                  </div>
                </Card>

                <Card>
                  <CardHeader title="Database & Backup" subtitle="Separate PostgreSQL DB per hospital" />
                  <div className="p-5 space-y-3">
                    <p className="text-xs text-slate-600">
                      Applied migrations: <strong>{data?.appliedMigrations?.length || 0}</strong> ({data?.appliedMigrations?.map((x: any) => x.version).join(', ') || 'none'})
                    </p>
                    <p className="text-xs text-slate-500">
                      Admins manage governance, billing, and operations without unrestricted access to confidential clinical notes.
                    </p>
                    <Button variant="secondary" size="sm" className="w-full" onClick={triggerBackup}>
                      <Download className="w-3.5 h-3.5" /> Export Hospital Backup
                    </Button>
                  </div>
                </Card>
              </div>
            </div>
          )}

          {tab === 'staff' && (
            <Card>
              <CardHeader
                title="Doctors, Staff & Departments"
                subtitle={`${data?.doctors?.length || 0} doctors · ${data?.staff?.length || 0} staff · ${data?.departments?.length || 0} departments`}
                action={<Button size="sm" onClick={() => setStaffModal(true)}><Plus className="w-3.5 h-3.5" /> Add Staff / Doctor</Button>}
              />
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 text-slate-500 text-left">
                    <tr><th className="px-5 py-3">Name</th><th className="px-4 py-3">Code</th><th className="px-4 py-3">Role / Specialty</th><th className="px-4 py-3">Department</th><th className="px-4 py-3">Status</th></tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(data?.doctors || []).map((d: any) => (
                      <tr key={d.id} className="hover:bg-slate-50/70">
                        <td className="px-5 py-3 font-medium text-slate-900">{d.full_name}<div className="text-[11px] text-slate-400">{d.email}</div></td>
                        <td className="px-4 py-3 font-mono text-[11px]">{d.doctor_code}</td>
                        <td className="px-4 py-3"><Badge tone="blue">Doctor</Badge> <span className="ml-1 text-slate-600">{d.specialization}</span></td>
                        <td className="px-4 py-3">{d.department_name || '—'}</td>
                        <td className="px-4 py-3"><Badge tone={statusTone(d.user_status)}>{d.user_status}</Badge></td>
                      </tr>
                    ))}
                    {(data?.staff || []).map((s: any) => (
                      <tr key={s.id} className="hover:bg-slate-50/70">
                        <td className="px-5 py-3 font-medium text-slate-900">{s.full_name}<div className="text-[11px] text-slate-400">{s.email}</div></td>
                        <td className="px-4 py-3 font-mono text-[11px]">{s.employee_code}</td>
                        <td className="px-4 py-3 capitalize"><Badge tone="slate">{s.role}</Badge> <span className="ml-1 text-slate-600">{s.designation}</span></td>
                        <td className="px-4 py-3">{s.department_name || '—'}</td>
                        <td className="px-4 py-3"><Badge tone={statusTone(s.user_status)}>{s.user_status}</Badge></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}

          {tab === 'beds' && (
            <Card>
              <CardHeader title="Ward & Bed Management" subtitle="Live availability across inpatient wards" />
              <div className="p-5 grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {(data?.beds || []).map((b: any) => (
                  <div key={b.id} className="p-4 rounded-xl border border-slate-200 bg-slate-50/50 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-sm text-slate-900">{b.bed_number}</span>
                      <Badge tone={statusTone(b.status)}>{b.status}</Badge>
                    </div>
                    <p className="text-xs text-slate-500">{b.ward_name} · {fmtCurrency(b.daily_rate)}/day</p>
                    <Select value={b.status} onChange={(e) => updateBedStatus(b.id, e.target.value)} className="text-xs py-1.5">
                      <option value="available">Available</option>
                      <option value="occupied">Occupied</option>
                      <option value="cleaning">Cleaning</option>
                      <option value="maintenance">Maintenance</option>
                    </Select>
                  </div>
                ))}
              </div>
            </Card>
          )}

          {tab === 'workflows' && (
            <Card>
              <CardHeader title="Central Workflow Engine" subtitle="Cross-department request tracking inside this hospital" />
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 text-slate-500 text-left">
                    <tr><th className="px-5 py-3">Request ID</th><th className="px-4 py-3">Type</th><th className="px-4 py-3">Assigned Role</th><th className="px-4 py-3">Summary</th><th className="px-4 py-3">Status</th><th className="px-4 py-3">Updated</th></tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(data?.workflows || []).map((w: any) => (
                      <tr key={w.id}>
                        <td className="px-5 py-3 font-mono text-[11px]">{w.request_id}</td>
                        <td className="px-4 py-3 capitalize">{w.workflow_type}</td>
                        <td className="px-4 py-3 capitalize"><Badge tone="blue">{w.assigned_role}</Badge></td>
                        <td className="px-4 py-3 text-slate-700">{w.summary}</td>
                        <td className="px-4 py-3"><Badge tone={statusTone(w.status)}>{w.status}</Badge></td>
                        <td className="px-4 py-3 text-slate-400">{fmtDate(w.updated_at)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}

          {tab === 'audit' && (
            <Card>
              <CardHeader title="Tamper-Evident Audit Logs" subtitle="SHA-256 hash-chained hospital activity trail" />
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 text-slate-500 text-left">
                    <tr><th className="px-5 py-3">Timestamp</th><th className="px-4 py-3">Actor Role</th><th className="px-4 py-3">Action</th><th className="px-4 py-3">Resource</th><th className="px-4 py-3">Outcome</th><th className="px-4 py-3">Chain Hash</th></tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(data?.auditLogs || []).map((a: any) => (
                      <tr key={a.id}>
                        <td className="px-5 py-2.5 text-slate-500">{fmtDate(a.created_at)}</td>
                        <td className="px-4 py-2.5 capitalize">{a.actor_role || 'system'}</td>
                        <td className="px-4 py-2.5 font-mono text-[11px] text-slate-800">{a.action}</td>
                        <td className="px-4 py-2.5 text-slate-500">{a.resource_type}</td>
                        <td className="px-4 py-2.5"><Badge tone={a.outcome === 'success' ? 'green' : 'red'}>{a.outcome}</Badge></td>
                        <td className="px-4 py-2.5 font-mono text-[10px] text-slate-400">{(a.entry_hash || '').slice(0, 12)}…</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}

          {tab === 'integrations' && (
            <div className="space-y-5">
              <Card>
                <CardHeader title="Existing HMS Integration Layer" subtitle="REST & FHIR R4 ready adapters (synthetic simulator active when no external HMS is connected)" />
                <div className="p-5 space-y-3">
                  {(integrations.integrations || []).length === 0 ? <EmptyState title="No integrations configured" /> : integrations.integrations.map((int: any) => (
                    <div key={int.id} className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-xl border border-slate-200 bg-slate-50/50">
                      <div>
                        <p className="text-sm font-semibold text-slate-900">{int.system_name}</p>
                        <p className="text-xs text-slate-500">Type: {int.integration_type.toUpperCase()} · Last Sync: {fmtDate(int.last_sync_at)}</p>
                      </div>
                      <div className="flex gap-2">
                        <Button size="sm" variant="secondary" onClick={() => simulateHms(int.id, 'patient')}>Simulate Patient Sync</Button>
                        <Button size="sm" variant="secondary" onClick={() => simulateHms(int.id, 'discharge')}>Simulate Discharge Sync</Button>
                      </div>
                    </div>
                  ))}
                </div>
              </Card>
              <Card>
                <CardHeader title="Integration Sync Logs" />
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 text-slate-500 text-left">
                      <tr><th className="px-5 py-3">Time</th><th className="px-4 py-3">Direction</th><th className="px-4 py-3">Resource</th><th className="px-4 py-3">Ref</th><th className="px-4 py-3">Status</th><th className="px-4 py-3">Summary</th></tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {(integrations.logs || []).length === 0 ? (
                        <tr><td colSpan={6} className="px-5 py-6 text-center text-slate-400">No sync events yet. Run a simulator sync above.</td></tr>
                      ) : integrations.logs.map((l: any) => (
                        <tr key={l.id}>
                          <td className="px-5 py-2.5 text-slate-500">{fmtDate(l.created_at)}</td>
                          <td className="px-4 py-2.5 capitalize">{l.direction}</td>
                          <td className="px-4 py-2.5">{l.resource_type}</td>
                          <td className="px-4 py-2.5 font-mono text-[11px]">{l.external_ref_id}</td>
                          <td className="px-4 py-2.5"><Badge tone={statusTone(l.status)}>{l.status}</Badge></td>
                          <td className="px-4 py-2.5 text-slate-600">{l.payload_summary}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Card>
            </div>
          )}

          {tab === 'hospitals' && (
            <Card>
              <CardHeader
                title="Central Hospital Tenant Registry"
                subtitle="Every hospital receives a separate PostgreSQL database and encrypted document namespace"
                action={<Button size="sm" onClick={() => setHospModal(true)}><Plus className="w-3.5 h-3.5" /> Onboard New Hospital</Button>}
              />
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 text-slate-500 text-left">
                    <tr><th className="px-5 py-3">Hospital</th><th className="px-4 py-3">Code</th><th className="px-4 py-3">Dedicated DB</th><th className="px-4 py-3">Storage Vault</th><th className="px-4 py-3">HMS Mode</th><th className="px-4 py-3">Status</th></tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(data?.registeredHospitals || []).map((h: any) => (
                      <tr key={h.id}>
                        <td className="px-5 py-3 font-medium text-slate-900">{h.name}<div className="text-[11px] text-slate-400">{h.city}, {h.state}</div></td>
                        <td className="px-4 py-3 font-mono font-bold text-brand-700">{h.code}</td>
                        <td className="px-4 py-3 font-mono text-[11px]">{h.db_name}</td>
                        <td className="px-4 py-3 font-mono text-[11px]">{h.storage_namespace}</td>
                        <td className="px-4 py-3 capitalize">{h.hms_mode}</td>
                        <td className="px-4 py-3"><Badge tone={statusTone(h.status)}>{h.status}</Badge></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}
        </>
      )}

      <Modal open={staffModal} title="Add Hospital Staff or Doctor" onClose={() => setStaffModal(false)}>
        <form onSubmit={addStaff} className="space-y-3">
          <Input label="Full Name" value={staffForm.fullName} onChange={(e) => setStaffForm({ ...staffForm, fullName: e.target.value })} required />
          <Input label="Email" type="email" value={staffForm.email} onChange={(e) => setStaffForm({ ...staffForm, email: e.target.value })} required />
          <Select label="Role" value={staffForm.role} onChange={(e) => setStaffForm({ ...staffForm, role: e.target.value })}>
            <option value="doctor">Doctor</option>
            <option value="reception">Reception</option>
            <option value="laboratory">Laboratory</option>
            <option value="nursing">Nursing</option>
            <option value="billing">Billing</option>
            <option value="insurance">Insurance / TPA</option>
            <option value="admin">Admin</option>
          </Select>
          {staffForm.role === 'doctor' ? (
            <Input label="Specialization" value={staffForm.specialization} onChange={(e) => setStaffForm({ ...staffForm, specialization: e.target.value })} />
          ) : (
            <Input label="Designation" value={staffForm.designation} onChange={(e) => setStaffForm({ ...staffForm, designation: e.target.value })} />
          )}
          <Input label="Initial Password" type="password" value={staffForm.password} onChange={(e) => setStaffForm({ ...staffForm, password: e.target.value })} required />
          <Button type="submit" className="w-full">Create Account</Button>
        </form>
      </Modal>

      <Modal open={hospModal} title="Onboard Independent Hospital Tenant" onClose={() => setHospModal(false)}>
        <form onSubmit={onboardHospital} className="space-y-3">
          <Alert tone="info">Automatically provisions a dedicated PostgreSQL database, isolated storage namespace, RBAC schema, and hospital admin.</Alert>
          <div className="grid grid-cols-2 gap-3">
            <Input label="Hospital Code" value={hospForm.code} onChange={(e) => setHospForm({ ...hospForm, code: e.target.value })} placeholder="MEDC" required />
            <Input label="City" value={hospForm.city} onChange={(e) => setHospForm({ ...hospForm, city: e.target.value })} required />
          </div>
          <Input label="Hospital Name" value={hospForm.name} onChange={(e) => setHospForm({ ...hospForm, name: e.target.value })} required />
          <Select label="HMS Mode" value={hospForm.hmsMode} onChange={(e) => setHospForm({ ...hospForm, hmsMode: e.target.value })}>
            <option value="standalone">Standalone HMS (Scenario A)</option>
            <option value="integrated">Integrated with Existing HMS (Scenario B)</option>
          </Select>
          <Input label="Admin Name" value={hospForm.adminName} onChange={(e) => setHospForm({ ...hospForm, adminName: e.target.value })} required />
          <Input label="Admin Email" type="email" value={hospForm.adminEmail} onChange={(e) => setHospForm({ ...hospForm, adminEmail: e.target.value })} required />
          <Input label="Admin Password" type="password" value={hospForm.adminPassword} onChange={(e) => setHospForm({ ...hospForm, adminPassword: e.target.value })} required />
          <Button type="submit" className="w-full">Provision Hospital Database</Button>
        </form>
      </Modal>
    </AppShell>
  );
}
