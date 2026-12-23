import React, { useEffect, useState } from 'react';
import {
  Activity,
  BedDouble,
  ClipboardCheck,
  FilePlus2,
  FlaskConical,
  Pill,
  Search,
  Sparkles,
  Stethoscope,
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
  Textarea,
  fmtDate,
  statusTone,
} from '../components/ui';
import { apiRequest } from '../services/api';

export function DoctorPortal() {
  const [tab, setTab] = useState('dashboard');
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState<{ tone: 'success' | 'error' | 'info' | 'warning'; text: string } | null>(null);
  const [selectedChart, setSelectedChart] = useState<any>(null);
  const [searchQ, setSearchQ] = useState('');
  const [aiSearchRes, setAiSearchRes] = useState<any>(null);

  const [rxForm, setRxForm] = useState({ patientId: '', diagnosisSummary: '', medicationName: 'Paracetamol', dosage: '650 mg', frequency: 'TDS', duration: '5 days', instructions: 'After meals' });
  const [labForm, setLabForm] = useState({ patientId: '', testCode: 'CBC', testName: 'Complete Blood Count', priority: 'routine', clinicalNotes: '' });
  const [noteForm, setNoteForm] = useState({ patientId: '', subjective: '', assessment: '', plan: '', diagnosisTitle: '', icdCode: '' });
  const [instForm, setInstForm] = useState({ patientId: '', instruction: '', priority: 'normal' });
  const [reviewDs, setReviewDs] = useState<any>(null);
  const [dailyHistory, setDailyHistory] = useState<any>(null);

  const load = async () => {
    setLoading(true);
    try {
      const res = await apiRequest('/api/doctor/dashboard');
      setData(res);
      if (!rxForm.patientId && res.patients?.[0]) {
        const pid = res.patients[0].id;
        setRxForm((f) => ({ ...f, patientId: pid }));
        setLabForm((f) => ({ ...f, patientId: pid }));
        setNoteForm((f) => ({ ...f, patientId: pid }));
        setInstForm((f) => ({ ...f, patientId: pid }));
      }
    } catch (e: any) {
      setMsg({ tone: 'error', text: e.message });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, []);

  const openChart = async (patientId: string) => {
    try {
      const res = await apiRequest(`/api/doctor/patients/${patientId}`);
      setSelectedChart(res);
    } catch (e: any) {
      setMsg({ tone: 'error', text: e.message });
    }
  };

  const runAiSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiRequest('/api/ai/search', { method: 'POST', body: { query: searchQ } });
      setAiSearchRes(res);
    } catch (e: any) {
      setMsg({ tone: 'error', text: e.message });
    }
  };

  const submitRx = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiRequest('/api/doctor/prescriptions', {
        method: 'POST',
        body: {
          patientId: rxForm.patientId,
          diagnosisSummary: rxForm.diagnosisSummary,
          items: [{ medicationName: rxForm.medicationName, dosage: rxForm.dosage, frequency: rxForm.frequency, duration: rxForm.duration, instructions: rxForm.instructions }],
        },
      });
      setMsg({ tone: 'success', text: `Prescription ${res.prescription.rx_number} saved & patient notified.` });
      load();
    } catch (err: any) {
      setMsg({ tone: 'error', text: err.message });
    }
  };

  const submitLab = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiRequest('/api/doctor/lab-requests', { method: 'POST', body: labForm });
      setMsg({ tone: 'success', text: `Lab request ${res.labRequest.order_number} routed to Laboratory Portal.` });
      load();
    } catch (err: any) {
      setMsg({ tone: 'error', text: err.message });
    }
  };

  const submitNote = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/doctor/notes', { method: 'POST', body: noteForm });
      setMsg({ tone: 'success', text: 'Clinical note & diagnosis recorded.' });
      setNoteForm((f) => ({ ...f, subjective: '', assessment: '', plan: '', diagnosisTitle: '', icdCode: '' }));
      load();
    } catch (err: any) {
      setMsg({ tone: 'error', text: err.message });
    }
  };

  const sendInstruction = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/doctor/instructions', { method: 'POST', body: instForm });
      setMsg({ tone: 'success', text: 'Instruction sent to Nursing Portal.' });
      setInstForm((f) => ({ ...f, instruction: '' }));
      load();
    } catch (err: any) {
      setMsg({ tone: 'error', text: err.message });
    }
  };

  const openDailyHistory = async (recordId: string) => {
    try {
      const res = await apiRequest(`/api/doctor/daily-records/${recordId}/history`);
      setDailyHistory(res);
    } catch (e: any) {
      setMsg({ tone: 'error', text: e.message });
    }
  };

  const initiateDischarge = async (admissionId: string) => {
    try {
      const res = await apiRequest(`/api/doctor/admissions/${admissionId}/initiate-discharge`, { method: 'POST' });
      setReviewDs(res.dischargeSummary);
      setMsg({ tone: 'info', text: `AI draft prepared (${res.aiMode}). Review, edit, and click Approve & Sign to finalize.` });
      load();
    } catch (err: any) {
      setMsg({ tone: 'error', text: err.message });
    }
  };

  const approveDischarge = async () => {
    if (!reviewDs) return;
    try {
      await apiRequest(`/api/doctor/discharge-summaries/${reviewDs.id}/approve`, {
        method: 'POST',
        body: {
          summaryText: reviewDs.summary_text,
          diagnosisAtDischarge: reviewDs.diagnosis_at_discharge,
          followUpInstructions: reviewDs.follow_up_instructions,
        },
      });
      setReviewDs(null);
      setMsg({ tone: 'success', text: 'Discharge summary signed by clinician & released to Patient, Billing, and Insurance.' });
      load();
    } catch (err: any) {
      setMsg({ tone: 'error', text: err.message });
    }
  };

  const navItems: NavItem[] = [
    { id: 'dashboard', label: 'Clinical Workspace', icon: <Stethoscope className="w-4 h-4" /> },
    { id: 'patients', label: 'Authorized Patients', icon: <Users className="w-4 h-4" /> },
    { id: 'orders', label: 'Notes, Rx & Lab Orders', icon: <Pill className="w-4 h-4" /> },
    { id: 'ipd', label: 'IPD & Nursing Feed', icon: <BedDouble className="w-4 h-4" />, badge: data?.admissions?.length },
    { id: 'discharge', label: 'Discharge & AI Drafts', icon: <ClipboardCheck className="w-4 h-4" /> },
  ];

  return (
    <AppShell portalTitle="Doctor Portal" portalSubtitle="Consultations, Prescriptions, Lab Orders & Clinician Sign-Off" navItems={navItems} activeTab={tab} onTabChange={setTab} onRefresh={load}>
      {msg && <Alert tone={msg.tone} onClose={() => setMsg(null)}>{msg.text}</Alert>}
      {loading && !data ? <LoadingState /> : (
        <>
          {tab === 'dashboard' && (
            <div className="space-y-6">
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <StatCard label="OPD Queue" value={data?.opdQueue?.length || 0} icon={<Users className="w-5 h-5" />} />
                <StatCard label="Active IPD" value={data?.admissions?.length || 0} icon={<BedDouble className="w-5 h-5" />} tone="indigo" />
                <StatCard label="Lab Orders" value={data?.labOrders?.length || 0} icon={<FlaskConical className="w-5 h-5" />} tone="amber" />
                <StatCard label="Prescriptions" value={data?.prescriptions?.length || 0} icon={<Pill className="w-5 h-5" />} tone="green" />
              </div>

              <Card>
                <CardHeader title="Hospital-Isolated Intelligent Search" subtitle="Searches ONLY inside your authenticated hospital database" />
                <div className="p-5 space-y-3">
                  <form onSubmit={runAiSearch} className="flex gap-2">
                    <Input className="flex-1" placeholder="Search patient name, hospital ID, workflow, or claim..." value={searchQ} onChange={(e) => setSearchQ(e.target.value)} />
                    <Button type="submit"><Search className="w-4 h-4" /> Search</Button>
                  </form>
                  {aiSearchRes && (
                    <div className="p-3.5 rounded-xl bg-sky-50 border border-sky-100 text-xs">
                      <p className="font-medium text-brand-900">{aiSearchRes.summary}</p>
                      <div className="flex flex-wrap gap-2 mt-2">
                        {(aiSearchRes.results?.patients || []).map((p: any) => (
                          <button key={p.id} onClick={() => openChart(p.id)} className="px-2.5 py-1 rounded-lg bg-white border border-sky-200 hover:border-brand-400">
                            {p.full_name} ({p.hospital_patient_id})
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </Card>

              <div className="grid lg:grid-cols-2 gap-5">
                <Card>
                  <CardHeader title="Recent Verified & Pending Lab Orders" />
                  <div className="divide-y divide-slate-100">
                    {(data?.labOrders || []).slice(0, 6).map((lr: any) => (
                      <div key={lr.id} className="px-5 py-3 flex justify-between items-center text-xs">
                        <div><p className="font-semibold text-slate-900">{lr.test_name} — {lr.patient_name}</p><p className="text-slate-400">{lr.order_number} · {lr.priority.toUpperCase()}</p></div>
                        <Badge tone={statusTone(lr.status)}>{lr.status}</Badge>
                      </div>
                    ))}
                  </div>
                </Card>
                <Card>
                  <CardHeader title="Live Nursing Updates" />
                  <div className="divide-y divide-slate-100">
                    {(data?.nursingUpdates || []).slice(0, 6).map((n: any) => (
                      <div key={n.id} className="px-5 py-3 text-xs">
                        <div className="flex justify-between"><span className="font-semibold text-slate-900">{n.patient_name}</span><Badge tone={n.is_escalated ? 'red' : 'blue'}>{n.is_escalated ? 'Escalated' : n.note_type}</Badge></div>
                        <p className="text-slate-600 mt-1">{n.content}</p>
                        <p className="text-[10px] text-slate-400 mt-1">{n.nurse_name} · {fmtDate(n.recorded_at)}</p>
                      </div>
                    ))}
                  </div>
                </Card>
              </div>
            </div>
          )}

          {tab === 'patients' && (
            <Card>
              <CardHeader title="Authorized Patient Directory" />
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 text-slate-500 text-left">
                    <tr><th className="px-5 py-3">Patient ID</th><th className="px-4 py-3">Name</th><th className="px-4 py-3">Blood</th><th className="px-4 py-3">Phone</th><th className="px-4 py-3">Action</th></tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(data?.patients || []).map((p: any) => (
                      <tr key={p.id} className="hover:bg-slate-50/70">
                        <td className="px-5 py-3 font-mono text-brand-700 font-semibold">{p.hospital_patient_id}</td>
                        <td className="px-4 py-3 font-medium text-slate-900">{p.full_name}</td>
                        <td className="px-4 py-3">{p.blood_group || '—'}</td>
                        <td className="px-4 py-3">{p.phone}</td>
                        <td className="px-4 py-3"><Button size="sm" variant="secondary" onClick={() => openChart(p.id)}>Open Chart</Button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}

          {tab === 'orders' && (
            <div className="grid lg:grid-cols-3 gap-5">
              <Card>
                <CardHeader title="Digital Prescription" subtitle="Saves to DB & notifies patient" />
                <form onSubmit={submitRx} className="p-5 space-y-3">
                  <Select label="Patient" value={rxForm.patientId} onChange={(e) => setRxForm({ ...rxForm, patientId: e.target.value })}>
                    {(data?.patients || []).map((p: any) => <option key={p.id} value={p.id}>{p.full_name} ({p.hospital_patient_id})</option>)}
                  </Select>
                  <Input label="Diagnosis Summary" value={rxForm.diagnosisSummary} onChange={(e) => setRxForm({ ...rxForm, diagnosisSummary: e.target.value })} required />
                  <Input label="Medication" value={rxForm.medicationName} onChange={(e) => setRxForm({ ...rxForm, medicationName: e.target.value })} required />
                  <div className="grid grid-cols-3 gap-2">
                    <Input label="Dosage" value={rxForm.dosage} onChange={(e) => setRxForm({ ...rxForm, dosage: e.target.value })} required />
                    <Input label="Freq" value={rxForm.frequency} onChange={(e) => setRxForm({ ...rxForm, frequency: e.target.value })} required />
                    <Input label="Duration" value={rxForm.duration} onChange={(e) => setRxForm({ ...rxForm, duration: e.target.value })} required />
                  </div>
                  <Button type="submit" className="w-full" size="sm"><Pill className="w-3.5 h-3.5" /> Issue Prescription</Button>
                </form>
              </Card>

              <Card>
                <CardHeader title="Laboratory Request" subtitle="Routes directly to Lab Portal" />
                <form onSubmit={submitLab} className="p-5 space-y-3">
                  <Select label="Patient" value={labForm.patientId} onChange={(e) => setLabForm({ ...labForm, patientId: e.target.value })}>
                    {(data?.patients || []).map((p: any) => <option key={p.id} value={p.id}>{p.full_name} ({p.hospital_patient_id})</option>)}
                  </Select>
                  <div className="grid grid-cols-2 gap-2">
                    <Input label="Test Code" value={labForm.testCode} onChange={(e) => setLabForm({ ...labForm, testCode: e.target.value })} required />
                    <Select label="Priority" value={labForm.priority} onChange={(e) => setLabForm({ ...labForm, priority: e.target.value })}>
                      <option value="routine">Routine</option><option value="urgent">Urgent</option><option value="stat">STAT</option>
                    </Select>
                  </div>
                  <Input label="Test Name" value={labForm.testName} onChange={(e) => setLabForm({ ...labForm, testName: e.target.value })} required />
                  <Input label="Clinical Notes" value={labForm.clinicalNotes} onChange={(e) => setLabForm({ ...labForm, clinicalNotes: e.target.value })} />
                  <Button type="submit" className="w-full" size="sm"><FlaskConical className="w-3.5 h-3.5" /> Order Investigation</Button>
                </form>
              </Card>

              <Card>
                <CardHeader title="Clinical Note & Diagnosis" />
                <form onSubmit={submitNote} className="p-5 space-y-3">
                  <Select label="Patient" value={noteForm.patientId} onChange={(e) => setNoteForm({ ...noteForm, patientId: e.target.value })}>
                    {(data?.patients || []).map((p: any) => <option key={p.id} value={p.id}>{p.full_name} ({p.hospital_patient_id})</option>)}
                  </Select>
                  <Textarea label="SOAP Subjective / Assessment" rows={2} value={noteForm.assessment} onChange={(e) => setNoteForm({ ...noteForm, assessment: e.target.value })} required />
                  <Input label="Diagnosis (optional)" value={noteForm.diagnosisTitle} onChange={(e) => setNoteForm({ ...noteForm, diagnosisTitle: e.target.value })} />
                  <Input label="Plan" value={noteForm.plan} onChange={(e) => setNoteForm({ ...noteForm, plan: e.target.value })} required />
                  <Button type="submit" className="w-full" size="sm"><FilePlus2 className="w-3.5 h-3.5" /> Save Clinical Note</Button>
                </form>
              </Card>
            </div>
          )}

          {tab === 'ipd' && (
            <div className="space-y-5">
              <div className="grid lg:grid-cols-2 gap-5">
                <Card>
                  <CardHeader title="Active IPD Admissions" />
                <div className="p-5 space-y-3">
                  {(data?.admissions || []).map((adm: any) => (
                    <div key={adm.id} className="p-4 rounded-xl border border-slate-200 text-xs flex flex-wrap justify-between gap-2 items-center">
                      <div>
                        <p className="font-semibold text-slate-900">{adm.patient_name} ({adm.admission_number})</p>
                        <p className="text-slate-500">{adm.ward_name} · Bed {adm.bed_number} · {adm.admission_reason}</p>
                      </div>
                      <div className="flex gap-2">
                        <Badge tone={statusTone(adm.status)}>{adm.status}</Badge>
                        {adm.status === 'admitted' && (
                          <Button size="sm" onClick={() => initiateDischarge(adm.id)}>
                            <Sparkles className="w-3 h-3" /> Initiate Discharge
                          </Button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
                </Card>
                <Card>
                  <CardHeader title="Send Doctor Instruction to Nursing" />
                <form onSubmit={sendInstruction} className="p-5 space-y-3">
                  <Select label="Patient" value={instForm.patientId} onChange={(e) => setInstForm({ ...instForm, patientId: e.target.value })}>
                    {(data?.patients || []).map((p: any) => <option key={p.id} value={p.id}>{p.full_name}</option>)}
                  </Select>
                  <Select label="Priority" value={instForm.priority} onChange={(e) => setInstForm({ ...instForm, priority: e.target.value })}>
                    <option value="normal">Normal</option><option value="urgent">Urgent</option>
                  </Select>
                  <Textarea label="Instruction" rows={3} value={instForm.instruction} onChange={(e) => setInstForm({ ...instForm, instruction: e.target.value })} placeholder="e.g., Monitor BP every 30 mins and notify if > 150/90" required />
                  <Button type="submit" size="sm" className="w-full"><Activity className="w-3.5 h-3.5" /> Dispatch to Nursing</Button>
                </form>
                </Card>
              </div>

              <Card>
                <CardHeader title="Latest Patient Daily Nursing Records" subtitle="Read-only review; issue instructions in the panel above" />
                <div className="divide-y divide-slate-100">
                  {(data?.dailyRecords || []).slice(0, 20).map((record: any) => (
                    <div key={record.id} className="p-4 text-xs">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <p className="font-semibold text-slate-900">{record.patient_name} · {record.record_number}</p>
                          <p className="text-slate-500">{record.ward_name} · Bed {record.bed_number} · v{record.version} · {fmtDate(record.observed_at)}</p>
                        </div>
                        <Badge tone={statusTone(record.status)}>{record.status}</Badge>
                      </div>
                      <div className="mt-2 grid md:grid-cols-2 gap-2 text-slate-700">
                        <p><strong>Condition:</strong> {record.general_condition}</p>
                        <p><strong>Progress:</strong> {record.patient_progress || '—'}</p>
                        <p><strong>Assessment:</strong> {record.nursing_assessment || '—'}</p>
                        <p><strong>Alerts:</strong> {record.alerts_concerns || '—'}</p>
                      </div>
                      <Button size="sm" variant="secondary" className="mt-3" onClick={() => openDailyHistory(record.id)}>View Timeline & Correction History</Button>
                    </div>
                  ))}
                  {(data?.dailyRecords || []).length === 0 && <p className="p-5 text-xs text-slate-400">No nursing daily records yet.</p>}
                </div>
              </Card>

              {dailyHistory && (
                <Card>
                  <CardHeader
                    title={`Daily Record Timeline · ${dailyHistory.record?.record_number || ''}`}
                    action={<Button size="sm" variant="ghost" onClick={() => setDailyHistory(null)}>Close</Button>}
                  />
                  <div className="divide-y divide-slate-100 max-h-[380px] overflow-y-auto">
                    {(dailyHistory.history || []).map((v: any) => (
                      <div key={v.id} className="p-4 text-xs">
                        <div className="flex justify-between gap-2">
                          <span className="font-semibold text-slate-900">Version {v.version} · {v.change_type}</span>
                          <span className="text-slate-400">{fmtDate(v.created_at)}</span>
                        </div>
                        <p className="text-slate-600 mt-1">{v.changed_by_name} ({v.changed_by_role})</p>
                        {v.correction_reason && <p className="mt-1 text-amber-700">Correction reason: {v.correction_reason}</p>}
                      </div>
                    ))}
                  </div>
                </Card>
              )}
            </div>
          )}

          {tab === 'discharge' && (
            <Card>
              <CardHeader title="Discharge Summaries (AI Draft → Clinician Approval)" subtitle="AI can draft only; only an authorized doctor can approve and sign." />
              <div className="p-5 space-y-3">
                {(data?.discharges || []).length === 0 ? <EmptyState title="No discharge summaries drafted yet" subtitle="Go to IPD tab and click 'Initiate Discharge' on an active admission." /> : data.discharges.map((ds: any) => (
                  <div key={ds.id} className="p-4 rounded-xl border border-slate-200 flex flex-wrap justify-between items-center gap-3 text-xs">
                    <div>
                      <p className="font-semibold text-slate-900">{ds.patient_name} ({ds.admission_number})</p>
                      <p className="text-slate-500">{ds.diagnosis_at_discharge} · {ds.ai_drafted ? 'AI-Assisted Draft' : 'Manual'}</p>
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge tone={statusTone(ds.status)}>{ds.status}</Badge>
                      {ds.status !== 'approved' && <Button size="sm" onClick={() => setReviewDs(ds)}>Review & Sign</Button>}
                    </div>
                  </div>
                ))}
              </div>
            </Card>
          )}
        </>
      )}

      {/* Patient Chart Modal */}
      <Modal open={Boolean(selectedChart)} title={`Chart: ${selectedChart?.patient?.full_name || ''} (${selectedChart?.patient?.hospital_patient_id || ''})`} onClose={() => setSelectedChart(null)}>
        {selectedChart && (
          <div className="space-y-4 text-xs">
            <div className="p-3 rounded-xl bg-sky-50 border border-sky-100">
              <p><strong>Allergies:</strong> {selectedChart.patient.allergies_json}</p>
              <p><strong>Conditions:</strong> {selectedChart.patient.chronic_conditions_json}</p>
            </div>
            <div>
              <h4 className="font-semibold mb-1">Clinical Notes ({selectedChart.clinicalNotes.length})</h4>
              {selectedChart.clinicalNotes.map((n: any) => <div key={n.id} className="p-2.5 rounded-lg border mb-1.5">{n.assessment} — <em>{n.plan}</em></div>)}
            </div>
            <div>
              <h4 className="font-semibold mb-1">Verified Lab Reports</h4>
              {selectedChart.labOrders.map((l: any) => <div key={l.id} className="flex justify-between p-2 rounded-lg border mb-1"><span>{l.test_name}: {l.result_summary || 'Awaiting verification'}</span><Badge tone={statusTone(l.status)}>{l.status}</Badge></div>)}
            </div>
          </div>
        )}
      </Modal>

      {/* Clinician Review & Sign Discharge Modal */}
      <Modal open={Boolean(reviewDs)} title="Clinician Discharge Review & Approval" onClose={() => setReviewDs(null)}>
        {reviewDs && (
          <div className="space-y-3">
            <Alert tone="warning">AI cannot independently approve discharge or generate a doctor signature. Review and edit before signing.</Alert>
            <Input label="Diagnosis at Discharge" value={reviewDs.diagnosis_at_discharge || ''} onChange={(e) => setReviewDs({ ...reviewDs, diagnosis_at_discharge: e.target.value })} />
            <Textarea label="Discharge Summary Text" rows={6} value={reviewDs.summary_text || ''} onChange={(e) => setReviewDs({ ...reviewDs, summary_text: e.target.value })} />
            <Input label="Follow-Up Instructions" value={reviewDs.follow_up_instructions || ''} onChange={(e) => setReviewDs({ ...reviewDs, follow_up_instructions: e.target.value })} />
            <Button variant="success" className="w-full" onClick={approveDischarge}>Approve & Electronically Sign Discharge</Button>
          </div>
        )}
      </Modal>
    </AppShell>
  );
}
