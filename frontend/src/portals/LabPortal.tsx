import React, { useEffect, useState } from 'react';
import { CheckCircle2, FlaskConical, Microscope, TestTubes } from 'lucide-react';
import { AppShell, type NavItem } from '../components/AppShell';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardHeader,
  Input,
  LoadingState,
  Modal,
  Select,
  StatCard,
  Textarea,
  fmtDate,
  statusTone,
} from '../components/ui';
import { apiRequest } from '../services/api';

export function LabPortal() {
  const [tab, setTab] = useState('queue');
  const [requests, setRequests] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState<{ tone: 'success' | 'error' | 'info'; text: string } | null>(null);
  const [entryModal, setEntryModal] = useState<any>(null);
  const [resultForm, setResultForm] = useState({ resultSummary: '', interpretation: '', referenceFlag: 'normal' });

  const load = async () => {
    setLoading(true);
    try {
      const res = await apiRequest('/api/lab/dashboard');
      setRequests(res.requests || []);
    } catch (e: any) {
      setMsg({ tone: 'error', text: e.message });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, []);

  const collectSample = async (id: string) => {
    const res = await apiRequest(`/api/lab/requests/${id}/collect-sample`, { method: 'POST', body: { sampleType: 'Whole Blood / Serum' } });
    setMsg({ tone: 'success', text: `Sample collected. Barcode generated: ${res.barcode}` });
    load();
  };

  const startProcessing = async (id: string) => {
    await apiRequest(`/api/lab/requests/${id}/start-processing`, { method: 'POST' });
    setMsg({ tone: 'info', text: 'Specimen moved to processing.' });
    load();
  };

  const saveResult = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiRequest(`/api/lab/requests/${entryModal.id}/enter-result`, { method: 'POST', body: resultForm });
    setEntryModal(null);
    setMsg({ tone: 'info', text: 'Result saved as UNVERIFIED (hidden from patient until reviewer approval).' });
    load();
  };

  const verifyReport = async (id: string, approve: boolean) => {
    await apiRequest(`/api/lab/requests/${id}/verify`, { method: 'POST', body: { approve } });
    setMsg({ tone: approve ? 'success' : 'info', text: approve ? 'Report verified & published to Doctor and Patient portals.' : 'Report rejected for repeat review.' });
    load();
  };

  const pending = requests.filter((r) => r.status !== 'verified' && r.status !== 'rejected');
  const verified = requests.filter((r) => r.status === 'verified');

  const navItems: NavItem[] = [
    { id: 'queue', label: 'Active Worklist', icon: <FlaskConical className="w-4 h-4" />, badge: pending.length },
    { id: 'history', label: 'Verified History', icon: <CheckCircle2 className="w-4 h-4" /> },
  ];

  const rows = tab === 'queue' ? pending : verified;

  return (
    <AppShell portalTitle="Laboratory Portal" portalSubtitle="Sample Tracking, Result Entry & Report Verification" navItems={navItems} activeTab={tab} onTabChange={setTab} onRefresh={load}>
      {msg && <Alert tone={msg.tone} onClose={() => setMsg(null)}>{msg.text}</Alert>}
      {loading && !requests.length ? <LoadingState /> : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <StatCard label="Incoming Orders" value={requests.filter((r) => r.status === 'requested').length} icon={<FlaskConical className="w-5 h-5" />} tone="amber" />
            <StatCard label="In Processing" value={requests.filter((r) => ['sample_collected', 'processing'].includes(r.status)).length} icon={<TestTubes className="w-5 h-5" />} />
            <StatCard label="Awaiting Verify" value={requests.filter((r) => r.status === 'result_entered').length} icon={<Microscope className="w-5 h-5" />} tone="indigo" />
            <StatCard label="Verified Reports" value={verified.length} icon={<CheckCircle2 className="w-5 h-5" />} tone="green" />
          </div>

          <Alert tone="info">Workflow Rule: Unverified results remain strictly internal and never appear as final reports to patients until approved by laboratory reviewer.</Alert>

          <Card>
            <CardHeader title={tab === 'queue' ? 'Incoming & In-Progress Investigations' : 'Verified Final Laboratory Reports'} />
            <div className="divide-y divide-slate-100">
              {rows.length === 0 ? <p className="p-8 text-center text-xs text-slate-400">No items in this view.</p> : rows.map((lr) => (
                <div key={lr.id} className="p-5 flex flex-wrap items-center justify-between gap-4 text-xs">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-bold text-sm text-slate-900">{lr.test_name}</span>
                      <Badge tone={lr.priority === 'stat' ? 'red' : lr.priority === 'urgent' ? 'amber' : 'slate'}>{lr.priority.toUpperCase()}</Badge>
                      <Badge tone={statusTone(lr.status)}>{lr.status}</Badge>
                    </div>
                    <p className="text-slate-600">{lr.patient_name} ({lr.hospital_patient_id}) · Ordered by {lr.doctor_name} · {lr.order_number}</p>
                    {lr.sample_barcode && <p className="text-[11px] font-mono text-brand-700">Sample Barcode: {lr.sample_barcode}</p>}
                    {lr.result_summary && <p className="text-slate-700 bg-slate-50 px-2.5 py-1.5 rounded-lg border border-slate-100 mt-1"><strong>Result:</strong> {lr.result_summary} ({lr.verification_status})</p>}
                    <p className="text-[10px] text-slate-400">Created {fmtDate(lr.created_at)}</p>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    {lr.status === 'requested' && <Button size="sm" onClick={() => collectSample(lr.id)}>Collect Sample</Button>}
                    {lr.status === 'sample_collected' && <Button size="sm" variant="secondary" onClick={() => startProcessing(lr.id)}>Start Processing</Button>}
                    {['sample_collected', 'processing'].includes(lr.status) && (
                      <Button size="sm" onClick={() => { setEntryModal(lr); setResultForm({ resultSummary: '', interpretation: '', referenceFlag: 'normal' }); }}>
                        Enter Result
                      </Button>
                    )}
                    {lr.status === 'result_entered' && (
                      <>
                        <Button size="sm" variant="success" onClick={() => verifyReport(lr.id, true)}>Verify & Publish</Button>
                        <Button size="sm" variant="danger" onClick={() => verifyReport(lr.id, false)}>Reject</Button>
                      </>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </Card>
        </>
      )}

      <Modal open={Boolean(entryModal)} title={`Enter Result: ${entryModal?.test_name || ''}`} onClose={() => setEntryModal(null)}>
        <form onSubmit={saveResult} className="space-y-3">
          <Textarea label="Result Summary" rows={3} value={resultForm.resultSummary} onChange={(e) => setResultForm({ ...resultForm, resultSummary: e.target.value })} placeholder="e.g., High-Sensitivity Troponin I: 12 ng/L (Normal < 14)" required />
          <Input label="Interpretation" value={resultForm.interpretation} onChange={(e) => setResultForm({ ...resultForm, interpretation: e.target.value })} />
          <Select label="Reference Flag" value={resultForm.referenceFlag} onChange={(e) => setResultForm({ ...resultForm, referenceFlag: e.target.value })}>
            <option value="normal">Normal</option>
            <option value="abnormal">Abnormal</option>
            <option value="critical">Critical (Alert Doctor)</option>
          </Select>
          <Button type="submit" className="w-full">Save Unverified Result</Button>
        </form>
      </Modal>
    </AppShell>
  );
}
