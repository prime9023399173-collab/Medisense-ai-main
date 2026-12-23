import React, { useEffect, useState } from 'react';
import { BedDouble, CalendarPlus, ClipboardList, Search, UserPlus, Users } from 'lucide-react';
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
  statusTone,
} from '../components/ui';
import { apiRequest } from '../services/api';

export function ReceptionPortal() {
  const [tab, setTab] = useState('queue');
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState<{ tone: 'success' | 'error' | 'warning' | 'info'; text: string } | null>(null);

  const [searchQ, setSearchQ] = useState('');
  const [searchResults, setSearchResults] = useState<any[]>([]);
  const [regForm, setRegForm] = useState({ fullName: '', phone: '', email: '', dob: '', gender: 'Male', bloodGroup: 'O+', address: '' });
  const [aptForm, setAptForm] = useState({ patientId: '', doctorId: '', slotTime: '11:00', reason: 'General checkup' });
  const [admForm, setAdmForm] = useState({ patientId: '', doctorId: '', bedId: '', reason: 'Observation' });

  const load = async () => {
    setLoading(true);
    try {
      const res = await apiRequest('/api/reception/overview');
      setData(res);
      if (!aptForm.patientId && res.patients?.[0]) setAptForm((f) => ({ ...f, patientId: res.patients[0].id }));
      if (!aptForm.doctorId && res.doctors?.[0]) setAptForm((f) => ({ ...f, doctorId: res.doctors[0].id }));
      if (!admForm.patientId && res.patients?.[0]) setAdmForm((f) => ({ ...f, patientId: res.patients[0].id }));
      if (!admForm.doctorId && res.doctors?.[0]) setAdmForm((f) => ({ ...f, doctorId: res.doctors[0].id }));
      const freeBed = (res.beds || []).find((b: any) => b.status === 'available');
      if (freeBed) setAdmForm((f) => ({ ...f, bedId: freeBed.id }));
    } catch (e: any) {
      setMsg({ tone: 'error', text: e.message });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, []);

  const searchPatients = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await apiRequest(`/api/reception/patients/search?q=${encodeURIComponent(searchQ)}`);
    setSearchResults(res.patients || []);
  };

  const registerPatient = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiRequest('/api/reception/patients', { method: 'POST', body: regForm });
      setMsg({ tone: 'success', text: `Registered ${res.patient.full_name} with Hospital Patient ID ${res.patient.hospital_patient_id}.` });
      setRegForm({ fullName: '', phone: '', email: '', dob: '', gender: 'Male', bloodGroup: 'O+', address: '' });
      load();
    } catch (err: any) {
      if (err.status === 409 && err.data?.duplicate) {
        setMsg({ tone: 'warning', text: `Duplicate prevented! Existing record found: ${err.data.existingPatient.full_name} (${err.data.existingPatient.hospital_patient_id}).` });
      } else {
        setMsg({ tone: 'error', text: err.message });
      }
    }
  };

  const bookAppointment = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiRequest('/api/reception/appointments', { method: 'POST', body: aptForm });
      setMsg({ tone: 'success', text: `Appointment booked! Token generated: ${res.tokenNumber}` });
      load();
    } catch (err: any) {
      setMsg({ tone: 'error', text: err.message });
    }
  };

  const checkIn = async (aptId: string) => {
    try {
      const res = await apiRequest(`/api/reception/appointments/${aptId}/checkin`, { method: 'POST' });
      setMsg({ tone: 'success', text: `Patient checked in (Token ${res.tokenNumber}) and added to doctor queue.` });
      load();
    } catch (err: any) {
      setMsg({ tone: 'error', text: err.message });
    }
  };

  const coordinateAdmission = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiRequest('/api/reception/admissions', { method: 'POST', body: admForm });
      setMsg({ tone: 'success', text: `Admission ${res.admission.admission_number} coordinated & Nursing notified.` });
      load();
    } catch (err: any) {
      setMsg({ tone: 'error', text: err.message });
    }
  };

  const navItems: NavItem[] = [
    { id: 'queue', label: 'Queue & Appointments', icon: <ClipboardList className="w-4 h-4" /> },
    { id: 'register', label: 'Register & Search', icon: <UserPlus className="w-4 h-4" /> },
    { id: 'admissions', label: 'Bed Admissions', icon: <BedDouble className="w-4 h-4" /> },
  ];

  const availableBeds = (data?.beds || []).filter((b: any) => b.status === 'available');

  return (
    <AppShell portalTitle="Reception Portal" portalSubtitle="Registration, Duplicate Prevention, OPD Queue & Admissions" navItems={navItems} activeTab={tab} onTabChange={setTab} onRefresh={load}>
      {msg && <Alert tone={msg.tone} onClose={() => setMsg(null)}>{msg.text}</Alert>}
      {loading && !data ? <LoadingState /> : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <StatCard label="Registered Patients" value={data?.patients?.length || 0} icon={<Users className="w-5 h-5" />} />
            <StatCard label="Appointments" value={data?.appointments?.length || 0} icon={<CalendarPlus className="w-5 h-5" />} tone="indigo" />
            <StatCard label="OPD Waiting" value={data?.queue?.length || 0} icon={<ClipboardList className="w-5 h-5" />} tone="amber" />
            <StatCard label="Available Beds" value={availableBeds.length} icon={<BedDouble className="w-5 h-5" />} tone="green" />
          </div>

          {tab === 'queue' && (
            <div className="grid lg:grid-cols-3 gap-5">
              <Card className="lg:col-span-2">
                <CardHeader title="Appointments & Check-In Queue" subtitle="Reception has scheduling & demographic access only (no clinical notes)" />
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 text-slate-500 text-left">
                      <tr><th className="px-5 py-3">Token</th><th className="px-4 py-3">Patient</th><th className="px-4 py-3">Doctor</th><th className="px-4 py-3">Slot</th><th className="px-4 py-3">Status</th><th className="px-4 py-3">Action</th></tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {(data?.appointments || []).map((a: any) => (
                        <tr key={a.id}>
                          <td className="px-5 py-3 font-mono font-bold text-brand-700">{a.token_number}</td>
                          <td className="px-4 py-3 font-medium">{a.patient_name}<div className="text-[10px] text-slate-400">{a.hospital_patient_id}</div></td>
                          <td className="px-4 py-3">{a.doctor_name}</td>
                          <td className="px-4 py-3">{a.appointment_date} {a.slot_time}</td>
                          <td className="px-4 py-3"><Badge tone={statusTone(a.status)}>{a.status}</Badge></td>
                          <td className="px-4 py-3">{a.status === 'scheduled' && <Button size="sm" onClick={() => checkIn(a.id)}>Check-In</Button>}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Card>
              <Card>
                <CardHeader title="Book Appointment & Token" />
                <form onSubmit={bookAppointment} className="p-5 space-y-3">
                  <Select label="Patient" value={aptForm.patientId} onChange={(e) => setAptForm({ ...aptForm, patientId: e.target.value })}>
                    {(data?.patients || []).map((p: any) => <option key={p.id} value={p.id}>{p.full_name} ({p.hospital_patient_id})</option>)}
                  </Select>
                  <Select label="Doctor" value={aptForm.doctorId} onChange={(e) => setAptForm({ ...aptForm, doctorId: e.target.value })}>
                    {(data?.doctors || []).map((d: any) => <option key={d.id} value={d.id}>{d.full_name} · {d.specialization}</option>)}
                  </Select>
                  <Input label="Slot Time" value={aptForm.slotTime} onChange={(e) => setAptForm({ ...aptForm, slotTime: e.target.value })} required />
                  <Input label="Reason" value={aptForm.reason} onChange={(e) => setAptForm({ ...aptForm, reason: e.target.value })} />
                  <Button type="submit" className="w-full" size="sm">Generate Token</Button>
                </form>
              </Card>
            </div>
          )}

          {tab === 'register' && (
            <div className="grid lg:grid-cols-2 gap-5">
              <Card>
                <CardHeader title="Register New Patient" subtitle="Automatic duplicate detection & hospital-specific ID generation" />
                <form onSubmit={registerPatient} className="p-5 space-y-3">
                  <div className="grid grid-cols-2 gap-3">
                    <Input label="Full Name" value={regForm.fullName} onChange={(e) => setRegForm({ ...regForm, fullName: e.target.value })} required />
                    <Input label="Mobile Number" value={regForm.phone} onChange={(e) => setRegForm({ ...regForm, phone: e.target.value })} required />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <Input label="Email (for Patient Portal)" type="email" value={regForm.email} onChange={(e) => setRegForm({ ...regForm, email: e.target.value })} />
                    <Input label="Date of Birth" type="date" value={regForm.dob} onChange={(e) => setRegForm({ ...regForm, dob: e.target.value })} />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <Select label="Gender" value={regForm.gender} onChange={(e) => setRegForm({ ...regForm, gender: e.target.value })}><option>Male</option><option>Female</option><option>Other</option></Select>
                    <Input label="Blood Group" value={regForm.bloodGroup} onChange={(e) => setRegForm({ ...regForm, bloodGroup: e.target.value })} />
                  </div>
                  <Input label="Address" value={regForm.address} onChange={(e) => setRegForm({ ...regForm, address: e.target.value })} />
                  <Button type="submit" className="w-full">Register Patient</Button>
                </form>
              </Card>

              <Card>
                <CardHeader title="Identify Returning Patient" subtitle="Search before registering to avoid duplicates" />
                <div className="p-5 space-y-4">
                  <form onSubmit={searchPatients} className="flex gap-2">
                    <Input className="flex-1" placeholder="Name, phone, or Hospital Patient ID" value={searchQ} onChange={(e) => setSearchQ(e.target.value)} />
                    <Button type="submit"><Search className="w-4 h-4" /> Find</Button>
                  </form>
                  <div className="space-y-2">
                    {searchResults.map((p) => (
                      <div key={p.id} className="p-3 rounded-xl border border-slate-200 text-xs flex justify-between items-center">
                        <div><p className="font-semibold text-slate-900">{p.full_name}</p><p className="text-slate-500">{p.hospital_patient_id} · {p.phone}</p></div>
                        <Badge tone={p.identity_verified ? 'green' : 'amber'}>{p.identity_verified ? 'Verified' : 'Unverified'}</Badge>
                      </div>
                    ))}
                  </div>
                </div>
              </Card>
            </div>
          )}

          {tab === 'admissions' && (
            <Card>
              <CardHeader title="Coordinate IPD Bed Admission" />
              <form onSubmit={coordinateAdmission} className="p-5 grid sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end">
                <Select label="Patient" value={admForm.patientId} onChange={(e) => setAdmForm({ ...admForm, patientId: e.target.value })}>
                  {(data?.patients || []).map((p: any) => <option key={p.id} value={p.id}>{p.full_name}</option>)}
                </Select>
                <Select label="Admitting Doctor" value={admForm.doctorId} onChange={(e) => setAdmForm({ ...admForm, doctorId: e.target.value })}>
                  {(data?.doctors || []).map((d: any) => <option key={d.id} value={d.id}>{d.full_name}</option>)}
                </Select>
                <Select label="Available Bed" value={admForm.bedId} onChange={(e) => setAdmForm({ ...admForm, bedId: e.target.value })}>
                  {availableBeds.length === 0 ? <option value="">No beds available</option> : availableBeds.map((b: any) => <option key={b.id} value={b.id}>{b.bed_number} ({b.ward_name})</option>)}
                </Select>
                <Button type="submit" disabled={!admForm.bedId}>Confirm Admission</Button>
              </form>
            </Card>
          )}
        </>
      )}
    </AppShell>
  );
}
