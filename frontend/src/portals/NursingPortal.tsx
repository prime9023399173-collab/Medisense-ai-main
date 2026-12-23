import React, { useEffect, useState } from 'react';
import { Activity, BedDouble, CheckSquare, ClipboardList, HeartPulse, History, Pill } from 'lucide-react';
import { AppShell, type NavItem } from '../components/AppShell';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardHeader,
  Input,
  LoadingState,
  Select,
  StatCard,
  Textarea,
  fmtDate,
  statusTone,
} from '../components/ui';
import { apiRequest } from '../services/api';

export function NursingPortal() {
  const [tab, setTab] = useState('ward');
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState<{ tone: 'success' | 'error' | 'info' | 'warning'; text: string } | null>(null);

  const [vitalsForm, setVitalsForm] = useState({ patientId: '', admissionId: '', temperatureC: '36.8', heartRate: '76', bpSystolic: '120', bpDiastolic: '80', spo2: '98', notes: '' });
  const [noteForm, setNoteForm] = useState({ patientId: '', admissionId: '', noteType: 'observation', content: '', isEscalated: false });
  const [marForm, setMarForm] = useState({ patientId: '', admissionId: '', medicationName: 'Paracetamol', dosage: '650 mg', route: 'oral', status: 'given', notes: '' });
  const [dailyForm, setDailyForm] = useState({
    id: '',
    baseVersion: 1,
    patientId: '',
    admissionId: '',
    observedAt: new Date().toISOString().slice(0, 16),
    vitals: { temperatureC: '36.8', heartRate: '76', bp: '120/80', spo2: '98' },
    generalCondition: 'Stable',
    nursingAssessment: '',
    intakeOutput: { intakeMl: '', outputMl: '' },
    medicationSummary: '',
    doctorInstructionsSummary: '',
    proceduresCare: '',
    investigationUpdates: '',
    patientProgress: '',
    alertsConcerns: '',
    correctionReason: '',
  });
  const [dailyHistory, setDailyHistory] = useState<any>(null);

  const load = async () => {
    setLoading(true);
    try {
      const res = await apiRequest('/api/nursing/dashboard');
      setData(res);
      const first = res.admissions?.[0];
      if (first && !vitalsForm.patientId) {
        setVitalsForm((f) => ({ ...f, patientId: first.patient_id, admissionId: first.id }));
        setNoteForm((f) => ({ ...f, patientId: first.patient_id, admissionId: first.id }));
        setMarForm((f) => ({ ...f, patientId: first.patient_id, admissionId: first.id }));
        setDailyForm((f) => ({ ...f, patientId: first.patient_id, admissionId: first.id }));
      }
    } catch (e: any) {
      setMsg({ tone: 'error', text: e.message });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, []);

  const logVitals = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await apiRequest('/api/nursing/vitals', {
      method: 'POST',
      body: {
        ...vitalsForm,
        temperatureC: Number(vitalsForm.temperatureC),
        heartRate: Number(vitalsForm.heartRate),
        bpSystolic: Number(vitalsForm.bpSystolic),
        bpDiastolic: Number(vitalsForm.bpDiastolic),
        spo2: Number(vitalsForm.spo2),
      },
    });
    setMsg({ tone: res.critical ? 'warning' : 'success', text: res.critical ? 'Vitals recorded — CRITICAL alert sent to doctors!' : 'Vitals logged and synced to Doctor Portal.' });
    load();
  };

  const addNote = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiRequest('/api/nursing/notes', { method: 'POST', body: noteForm });
    setNoteForm((f) => ({ ...f, content: '', isEscalated: false }));
    setMsg({ tone: 'success', text: 'Nursing update saved & visible to attending doctor.' });
    load();
  };

  const addMar = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiRequest('/api/nursing/mar', { method: 'POST', body: marForm });
    setMsg({ tone: 'success', text: 'Medication administration recorded.' });
    load();
  };

  const updateInstruction = async (id: string, status: string) => {
    await apiRequest(`/api/nursing/instructions/${id}/status`, { method: 'POST', body: { status } });
    load();
  };

  const toggleChecklist = async (adm: any, key: string) => {
    const parsed = (() => { try { return JSON.parse(adm.discharge_checklist_json || '{}'); } catch { return {}; } })();
    const updated = { ...parsed, [key]: !parsed[key] };
    await apiRequest(`/api/nursing/admissions/${adm.id}/checklist`, { method: 'PATCH', body: { checklist: updated } });
    load();
  };

  const resetDailyForm = (admissionId = dailyForm.admissionId) => {
    const adm = (data?.admissions || []).find((a: any) => a.id === admissionId);
    setDailyForm((f) => ({
      ...f,
      id: '',
      baseVersion: 1,
      patientId: adm?.patient_id || f.patientId,
      admissionId: adm?.id || f.admissionId,
      observedAt: new Date().toISOString().slice(0, 16),
      vitals: { temperatureC: '36.8', heartRate: '76', bp: '120/80', spo2: '98' },
      generalCondition: 'Stable',
      nursingAssessment: '',
      intakeOutput: { intakeMl: '', outputMl: '' },
      medicationSummary: '',
      doctorInstructionsSummary: '',
      proceduresCare: '',
      investigationUpdates: '',
      patientProgress: '',
      alertsConcerns: '',
      correctionReason: '',
    }));
  };

  const saveDailyRecord = async (finalize = false) => {
    if (!dailyForm.patientId || !dailyForm.admissionId) {
      setMsg({ tone: 'error', text: 'Patient ID and Admission ID are required.' });
      return;
    }
    if (dailyForm.id && (['finalized', 'amended'].includes(dailyHistory?.record?.status)) && !dailyForm.correctionReason.trim()) {
      setMsg({ tone: 'error', text: 'Correction reason is required for an amended clinical record.' });
      return;
    }
    const body = {
      patientId: dailyForm.patientId,
      admissionId: dailyForm.admissionId,
      observedAt: new Date(dailyForm.observedAt).toISOString(),
      vitals: dailyForm.vitals,
      generalCondition: dailyForm.generalCondition,
      nursingAssessment: dailyForm.nursingAssessment,
      intakeOutput: dailyForm.intakeOutput,
      medicationSummary: dailyForm.medicationSummary,
      doctorInstructionsSummary: dailyForm.doctorInstructionsSummary,
      proceduresCare: dailyForm.proceduresCare,
      investigationUpdates: dailyForm.investigationUpdates,
      patientProgress: dailyForm.patientProgress,
      alertsConcerns: dailyForm.alertsConcerns,
      correctionReason: dailyForm.correctionReason,
      baseVersion: dailyForm.baseVersion,
      finalize,
    };
    try {
      const res = dailyForm.id
        ? await apiRequest(`/api/nursing/daily-records/${dailyForm.id}`, { method: 'PUT', body })
        : await apiRequest('/api/nursing/daily-records', { method: 'POST', body });
      setMsg({ tone: 'success', text: finalize ? 'Daily record submitted and finalised.' : 'Daily record draft saved.' });
      if (res.dailyRecord) {
        setDailyForm((f) => ({ ...f, id: res.dailyRecord.id, baseVersion: res.dailyRecord.version }));
      }
      load();
    } catch (e: any) {
      setMsg({ tone: e.status === 409 ? 'warning' : 'error', text: e.message });
    }
  };

  const editDailyRecord = (record: any) => {
    let vitals = {};
    let intakeOutput = {};
    try { vitals = JSON.parse(record.vitals_json || '{}'); } catch {}
    try { intakeOutput = JSON.parse(record.intake_output_json || '{}'); } catch {}
    setDailyForm({
      id: record.id,
      baseVersion: record.version,
      patientId: record.patient_id,
      admissionId: record.admission_id,
      observedAt: new Date(record.observed_at).toISOString().slice(0, 16),
      vitals: vitals as any,
      generalCondition: record.general_condition,
      nursingAssessment: record.nursing_assessment,
      intakeOutput: intakeOutput as any,
      medicationSummary: record.medication_summary,
      doctorInstructionsSummary: record.doctor_instructions_summary,
      proceduresCare: record.procedures_care,
      investigationUpdates: record.investigation_updates,
      patientProgress: record.patient_progress,
      alertsConcerns: record.alerts_concerns,
      correctionReason: '',
    });
  };

  const viewDailyHistory = async (recordId: string) => {
    try {
      const res = await apiRequest(`/api/nursing/daily-records/${recordId}/history`);
      setDailyHistory(res);
    } catch (e: any) {
      setMsg({ tone: 'error', text: e.message });
    }
  };

  const navItems: NavItem[] = [
    { id: 'ward', label: 'Assigned Patients & Beds', icon: <BedDouble className="w-4 h-4" /> },
    { id: 'daily', label: 'Patient Daily Record', icon: <ClipboardList className="w-4 h-4" /> },
    { id: 'vitals', label: 'Vitals & Notes', icon: <HeartPulse className="w-4 h-4" /> },
    { id: 'mar', label: 'Instructions & MAR', icon: <Pill className="w-4 h-4" /> },
    { id: 'checklist', label: 'Discharge Checklist', icon: <CheckSquare className="w-4 h-4" /> },
  ];

  const handleAdmSelect = (admId: string, setter: any) => {
    const adm = (data?.admissions || []).find((a: any) => a.id === admId);
    if (adm) setter((f: any) => ({ ...f, admissionId: adm.id, patientId: adm.patient_id }));
  };

  return (
    <AppShell portalTitle="Nursing Portal" portalSubtitle="Ward Monitoring, Vitals, MAR, Instructions & Discharge Readiness" navItems={navItems} activeTab={tab} onTabChange={setTab} onRefresh={load}>
      {msg && <Alert tone={msg.tone} onClose={() => setMsg(null)}>{msg.text}</Alert>}
      {loading && !data ? <LoadingState /> : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <StatCard label="Assigned IPD" value={data?.admissions?.length || 0} icon={<BedDouble className="w-5 h-5" />} />
            <StatCard label="Pending Instructions" value={(data?.instructions || []).filter((i: any) => i.status === 'pending').length} icon={<ClipboardList className="w-5 h-5" />} tone="amber" />
            <StatCard label="Vitals Logged" value={data?.vitals?.length || 0} icon={<HeartPulse className="w-5 h-5" />} tone="indigo" />
            <StatCard label="MAR Entries" value={data?.mar?.length || 0} icon={<Pill className="w-5 h-5" />} tone="green" />
          </div>

          {tab === 'ward' && (
            <div className="grid md:grid-cols-2 gap-4">
              {(data?.admissions || []).map((adm: any) => (
                <Card key={adm.id} className="p-5 space-y-2 text-xs">
                  <div className="flex justify-between items-start">
                    <div>
                      <p className="font-bold text-sm text-slate-900">{adm.patient_name}</p>
                      <p className="text-slate-500">{adm.hospital_patient_id} · {adm.admission_number}</p>
                    </div>
                    <Badge tone={statusTone(adm.status)}>{adm.status}</Badge>
                  </div>
                  <p className="text-slate-700"><strong>Ward / Bed:</strong> {adm.ward_name} · {adm.bed_number}</p>
                  <p className="text-slate-600"><strong>Attending:</strong> {adm.doctor_name} · <strong>Allergies:</strong> {adm.allergies_json}</p>
                </Card>
              ))}
            </div>
          )}

          {tab === 'vitals' && (
            <div className="grid lg:grid-cols-2 gap-5">
              <Card>
                <CardHeader title="Record Patient Vitals" />
                <form onSubmit={logVitals} className="p-5 space-y-3">
                  <Select label="Inpatient" value={vitalsForm.admissionId} onChange={(e) => handleAdmSelect(e.target.value, setVitalsForm)}>
                    {(data?.admissions || []).map((a: any) => <option key={a.id} value={a.id}>{a.patient_name} ({a.bed_number})</option>)}
                  </Select>
                  <div className="grid grid-cols-3 gap-2">
                    <Input label="Temp (°C)" value={vitalsForm.temperatureC} onChange={(e) => setVitalsForm({ ...vitalsForm, temperatureC: e.target.value })} />
                    <Input label="HR (bpm)" value={vitalsForm.heartRate} onChange={(e) => setVitalsForm({ ...vitalsForm, heartRate: e.target.value })} />
                    <Input label="SpO2 (%)" value={vitalsForm.spo2} onChange={(e) => setVitalsForm({ ...vitalsForm, spo2: e.target.value })} />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <Input label="BP Systolic" value={vitalsForm.bpSystolic} onChange={(e) => setVitalsForm({ ...vitalsForm, bpSystolic: e.target.value })} />
                    <Input label="BP Diastolic" value={vitalsForm.bpDiastolic} onChange={(e) => setVitalsForm({ ...vitalsForm, bpDiastolic: e.target.value })} />
                  </div>
                  <Input label="Notes" value={vitalsForm.notes} onChange={(e) => setVitalsForm({ ...vitalsForm, notes: e.target.value })} />
                  <Button type="submit" className="w-full" size="sm"><Activity className="w-3.5 h-3.5" /> Save Vitals</Button>
                </form>
              </Card>

              <Card>
                <CardHeader title="Post Nursing Note / Escalation" subtitle="Automatically visible to assigned doctors" />
                <form onSubmit={addNote} className="p-5 space-y-3">
                  <Select label="Inpatient" value={noteForm.admissionId} onChange={(e) => handleAdmSelect(e.target.value, setNoteForm)}>
                    {(data?.admissions || []).map((a: any) => <option key={a.id} value={a.id}>{a.patient_name} ({a.bed_number})</option>)}
                  </Select>
                  <Textarea label="Observation" rows={3} value={noteForm.content} onChange={(e) => setNoteForm({ ...noteForm, content: e.target.value })} required />
                  <label className="flex items-center gap-2 text-xs text-slate-700">
                    <input type="checkbox" checked={noteForm.isEscalated} onChange={(e) => setNoteForm({ ...noteForm, isEscalated: e.target.checked })} />
                    Escalate urgently to attending doctor
                  </label>
                  <Button type="submit" className="w-full" size="sm">Publish Nursing Note</Button>
                </form>
              </Card>
            </div>
          )}

          {tab === 'mar' && (
            <div className="grid lg:grid-cols-2 gap-5">
              <Card>
                <CardHeader title="Doctor Instructions" />
                <div className="divide-y divide-slate-100">
                  {(data?.instructions || []).map((ins: any) => (
                    <div key={ins.id} className="p-4 text-xs flex justify-between items-start gap-3">
                      <div>
                        <p className="font-semibold text-slate-900">{ins.patient_name} — <span className="text-slate-500">{ins.doctor_name}</span></p>
                        <p className="text-slate-700 mt-1">{ins.instruction}</p>
                        <p className="text-[10px] text-slate-400 mt-1">{fmtDate(ins.created_at)}</p>
                      </div>
                      <div className="flex flex-col gap-1 items-end">
                        <Badge tone={statusTone(ins.status)}>{ins.status}</Badge>
                        {ins.status === 'pending' && <Button size="sm" variant="secondary" onClick={() => updateInstruction(ins.id, 'acknowledged')}>Ack</Button>}
                        {ins.status === 'acknowledged' && <Button size="sm" variant="success" onClick={() => updateInstruction(ins.id, 'completed')}>Done</Button>}
                      </div>
                    </div>
                  ))}
                </div>
              </Card>

              <Card>
                <CardHeader title="Medication Administration Record (MAR)" />
                <form onSubmit={addMar} className="p-5 space-y-3">
                  <Select label="Inpatient" value={marForm.admissionId} onChange={(e) => handleAdmSelect(e.target.value, setMarForm)}>
                    {(data?.admissions || []).map((a: any) => <option key={a.id} value={a.id}>{a.patient_name} ({a.bed_number})</option>)}
                  </Select>
                  <div className="grid grid-cols-2 gap-2">
                    <Input label="Medication" value={marForm.medicationName} onChange={(e) => setMarForm({ ...marForm, medicationName: e.target.value })} required />
                    <Input label="Dosage" value={marForm.dosage} onChange={(e) => setMarForm({ ...marForm, dosage: e.target.value })} required />
                  </div>
                  <Select label="Status" value={marForm.status} onChange={(e) => setMarForm({ ...marForm, status: e.target.value })}>
                    <option value="given">Given</option><option value="held">Held</option><option value="refused">Refused</option><option value="missed">Missed</option>
                  </Select>
                  <Button type="submit" className="w-full" size="sm">Log MAR Entry</Button>
                </form>
              </Card>
            </div>
          )}

          {tab === 'daily' && (
            <div className="grid xl:grid-cols-[1.15fr_.85fr] gap-5">
              <Card>
                <CardHeader
                  title={dailyForm.id ? 'Edit Daily Record' : 'Add Daily Record'}
                  subtitle="Save Draft or Submit/Finalise; finalized clinical corrections require a reason"
                  action={dailyForm.id ? <Button size="sm" variant="secondary" onClick={() => resetDailyForm()}>Add New</Button> : undefined}
                />
                <div className="p-5 space-y-3">
                  <div className="grid md:grid-cols-2 gap-3">
                    <Select label="Inpatient" value={dailyForm.admissionId} onChange={(e) => handleAdmSelect(e.target.value, setDailyForm)}>
                      {(data?.admissions || []).map((a: any) => <option key={a.id} value={a.id}>{a.patient_name} ({a.admission_number})</option>)}
                    </Select>
                    <Input label="Observation Date & Time" type="datetime-local" value={dailyForm.observedAt} onChange={(e) => setDailyForm({ ...dailyForm, observedAt: e.target.value })} />
                  </div>
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
                    <Input label="Temperature °C" value={dailyForm.vitals.temperatureC || ''} onChange={(e) => setDailyForm({ ...dailyForm, vitals: { ...dailyForm.vitals, temperatureC: e.target.value } })} />
                    <Input label="Heart Rate" value={dailyForm.vitals.heartRate || ''} onChange={(e) => setDailyForm({ ...dailyForm, vitals: { ...dailyForm.vitals, heartRate: e.target.value } })} />
                    <Input label="BP" value={dailyForm.vitals.bp || ''} onChange={(e) => setDailyForm({ ...dailyForm, vitals: { ...dailyForm.vitals, bp: e.target.value } })} />
                    <Input label="SpO2 %" value={dailyForm.vitals.spo2 || ''} onChange={(e) => setDailyForm({ ...dailyForm, vitals: { ...dailyForm.vitals, spo2: e.target.value } })} />
                  </div>
                  <Select label="General Patient Condition" value={dailyForm.generalCondition} onChange={(e) => setDailyForm({ ...dailyForm, generalCondition: e.target.value })}>
                    <option>Stable</option><option>Improving</option><option>Unstable</option><option>Critical</option><option>Deteriorating</option>
                  </Select>
                  <Textarea label="Nursing Assessment & Notes" rows={3} value={dailyForm.nursingAssessment} onChange={(e) => setDailyForm({ ...dailyForm, nursingAssessment: e.target.value })} />
                  <div className="grid md:grid-cols-2 gap-2">
                    <Input label="Intake (mL)" value={dailyForm.intakeOutput.intakeMl || ''} onChange={(e) => setDailyForm({ ...dailyForm, intakeOutput: { ...dailyForm.intakeOutput, intakeMl: e.target.value } })} />
                    <Input label="Output (mL)" value={dailyForm.intakeOutput.outputMl || ''} onChange={(e) => setDailyForm({ ...dailyForm, intakeOutput: { ...dailyForm.intakeOutput, outputMl: e.target.value } })} />
                  </div>
                  <Textarea label="Medication Administration Records" rows={2} value={dailyForm.medicationSummary} onChange={(e) => setDailyForm({ ...dailyForm, medicationSummary: e.target.value })} />
                  <Textarea label="Doctor Instructions & Status" rows={2} value={dailyForm.doctorInstructionsSummary} onChange={(e) => setDailyForm({ ...dailyForm, doctorInstructionsSummary: e.target.value })} />
                  <Textarea label="Procedures & Nursing Care Updates" rows={2} value={dailyForm.proceduresCare} onChange={(e) => setDailyForm({ ...dailyForm, proceduresCare: e.target.value })} />
                  <Textarea label="Investigation / Sample Collection Updates" rows={2} value={dailyForm.investigationUpdates} onChange={(e) => setDailyForm({ ...dailyForm, investigationUpdates: e.target.value })} />
                  <Textarea label="Patient Progress" rows={2} value={dailyForm.patientProgress} onChange={(e) => setDailyForm({ ...dailyForm, patientProgress: e.target.value })} />
                  <Textarea label="Relevant Alerts & Concerns" rows={2} value={dailyForm.alertsConcerns} onChange={(e) => setDailyForm({ ...dailyForm, alertsConcerns: e.target.value })} />
                  {dailyForm.id && (
                    <Textarea label="Correction Reason (required for finalized/amended records)" rows={2} value={dailyForm.correctionReason} onChange={(e) => setDailyForm({ ...dailyForm, correctionReason: e.target.value })} />
                  )}
                  <div className="flex flex-wrap gap-2">
                    <Button type="button" variant="secondary" onClick={() => saveDailyRecord(false)}>Save Draft</Button>
                    <Button type="button" variant="success" onClick={() => saveDailyRecord(true)}>Submit/Finalise Record</Button>
                  </div>
                </div>
              </Card>

              <div className="space-y-5">
                <Card>
                  <CardHeader title="View Previous Records" subtitle="Daily Timeline & Correction History" />
                  <div className="divide-y divide-slate-100 max-h-[520px] overflow-y-auto">
                    {(data?.dailyRecords || []).map((record: any) => (
                      <div key={record.id} className="p-4 text-xs">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <p className="font-semibold text-slate-900">{record.patient_name} · {record.record_number}</p>
                            <p className="text-slate-500">{fmtDate(record.observed_at)} · v{record.version}</p>
                          </div>
                          <Badge tone={statusTone(record.status)}>{record.status}</Badge>
                        </div>
                        <p className="mt-2 text-slate-700">{record.patient_progress || record.nursing_assessment || 'No progress summary'}</p>
                        <div className="mt-3 flex gap-2">
                          <Button size="sm" variant="secondary" onClick={() => editDailyRecord(record)}>Edit Daily Record</Button>
                          <Button size="sm" variant="ghost" onClick={() => viewDailyHistory(record.id)}><History className="w-3 h-3" /> Correction History</Button>
                        </div>
                      </div>
                    ))}
                    {(data?.dailyRecords || []).length === 0 && <p className="p-5 text-xs text-slate-400">No daily records yet.</p>}
                  </div>
                </Card>
                {dailyHistory && (
                  <Card>
                    <CardHeader title="Daily Timeline" subtitle={`Correction history · ${dailyHistory.record?.record_number || ''}`} />
                    <div className="divide-y divide-slate-100 max-h-[360px] overflow-y-auto">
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
            </div>
          )}

          {tab === 'checklist' && (
            <div className="grid md:grid-cols-2 gap-4">
              {(data?.admissions || []).map((adm: any) => {
                const ck = (() => { try { return JSON.parse(adm.discharge_checklist_json || '{}'); } catch { return {}; } })();
                return (
                  <Card key={adm.id} className="p-5 space-y-2.5 text-xs">
                    <div className="flex justify-between"><span className="font-bold text-slate-900">{adm.patient_name} ({adm.bed_number})</span><Badge tone={statusTone(adm.status)}>{adm.status}</Badge></div>
                    {[
                      ['vitalsStable', 'Vitals stable for discharge'],
                      ['medsReconciled', 'Discharge medications reconciled'],
                      ['ivsRemoved', 'IV lines / cannulas removed'],
                      ['patientCounselled', 'Patient / family counselled'],
                    ].map(([k, label]) => (
                      <label key={k} className="flex items-center gap-2.5 p-2 rounded-lg hover:bg-slate-50 cursor-pointer">
                        <input type="checkbox" checked={Boolean(ck[k])} onChange={() => toggleChecklist(adm, k)} />
                        <span className={ck[k] ? 'text-emerald-700 font-medium' : 'text-slate-600'}>{label}</span>
                      </label>
                    ))}
                  </Card>
                );
              })}
            </div>
          )}
        </>
      )}
    </AppShell>
  );
}
