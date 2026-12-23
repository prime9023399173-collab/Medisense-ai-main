import React, { useEffect, useState } from 'react';
import { CreditCard, FileCheck2, Receipt, Wallet } from 'lucide-react';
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
  fmtCurrency,
  fmtDate,
  statusTone,
} from '../components/ui';
import { apiRequest } from '../services/api';

export function BillingPortal() {
  const [tab, setTab] = useState('bills');
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState<{ tone: 'success' | 'error' | 'info'; text: string } | null>(null);
  const [payModal, setPayModal] = useState<any>(null);
  const [payForm, setPayForm] = useState({ amount: '', paymentMode: 'upi', referenceNo: '' });

  const load = async () => {
    setLoading(true);
    try {
      const res = await apiRequest('/api/billing/dashboard');
      setData(res);
    } catch (e: any) {
      setMsg({ tone: 'error', text: e.message });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, []);

  const generateAdmissionBill = async (adm: any) => {
    const res = await apiRequest('/api/billing/bills', {
      method: 'POST',
      body: { patientId: adm.patient_id, admissionId: adm.id, billType: 'ipd', autoCollectAdmissionCharges: true },
    });
    setMsg({ tone: 'success', text: `Generated bill ${res.bill.bill_number} with collected ward & lab charges (${fmtCurrency(res.bill.total_amount)}).` });
    load();
  };

  const recordPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await apiRequest(`/api/billing/bills/${payModal.id}/payments`, {
      method: 'POST',
      body: { amount: Number(payForm.amount), paymentMode: payForm.paymentMode, referenceNo: payForm.referenceNo },
    });
    setPayModal(null);
    setMsg({ tone: 'success', text: `Payment recorded. Receipt: ${res.receiptNumber}` });
    load();
  };

  const finalizeBill = async (id: string) => {
    const res = await apiRequest(`/api/billing/bills/${id}/finalize`, { method: 'POST' });
    setMsg({
      tone: 'success',
      text: `Final bill issued & financial discharge cleared.${res.insuranceTriggered ? ' Insurance workflow triggered automatically.' : ''}`,
    });
    load();
  };

  const navItems: NavItem[] = [
    { id: 'bills', label: 'Patient Bills', icon: <Receipt className="w-4 h-4" /> },
    { id: 'admissions', label: 'Discharge Billing', icon: <FileCheck2 className="w-4 h-4" /> },
    { id: 'payments', label: 'Payment Receipts', icon: <Wallet className="w-4 h-4" /> },
  ];

  const t = data?.totals || {};

  return (
    <AppShell portalTitle="Billing Portal" portalSubtitle="Charges, Payments, Final Bills & Financial Discharge (Read-Only on Clinical Records)" navItems={navItems} activeTab={tab} onTabChange={setTab} onRefresh={load}>
      {msg && <Alert tone={msg.tone} onClose={() => setMsg(null)}>{msg.text}</Alert>}
      {loading && !data ? <LoadingState /> : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <StatCard label="Total Billed" value={fmtCurrency(t.billed)} icon={<Receipt className="w-5 h-5" />} />
            <StatCard label="Total Collected" value={fmtCurrency(t.collected)} icon={<Wallet className="w-5 h-5" />} tone="green" />
            <StatCard label="Outstanding Balance" value={fmtCurrency(t.pending)} icon={<CreditCard className="w-5 h-5" />} tone="amber" />
          </div>

          {tab === 'bills' && (
            <Card>
              <CardHeader title="All Patient Bills" subtitle="Billing cannot modify approved clinical records or prescriptions" />
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 text-slate-500 text-left">
                    <tr><th className="px-5 py-3">Bill #</th><th className="px-4 py-3">Patient</th><th className="px-4 py-3">Type</th><th className="px-4 py-3">Total</th><th className="px-4 py-3">Paid</th><th className="px-4 py-3">Balance</th><th className="px-4 py-3">Status</th><th className="px-4 py-3">Actions</th></tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(data?.bills || []).map((b: any) => (
                      <tr key={b.id}>
                        <td className="px-5 py-3 font-mono font-semibold text-brand-700">{b.bill_number}</td>
                        <td className="px-4 py-3">{b.patient_name}<div className="text-[10px] text-slate-400">{b.hospital_patient_id}</div></td>
                        <td className="px-4 py-3 uppercase">{b.bill_type}</td>
                        <td className="px-4 py-3 font-semibold">{fmtCurrency(b.total_amount)}</td>
                        <td className="px-4 py-3 text-emerald-700">{fmtCurrency(b.paid_amount)}</td>
                        <td className="px-4 py-3 text-amber-700">{fmtCurrency(b.balance_amount)}</td>
                        <td className="px-4 py-3"><Badge tone={statusTone(b.status)}>{b.status}</Badge></td>
                        <td className="px-4 py-3 flex gap-1.5">
                          {Number(b.balance_amount) > 0 && (
                            <Button size="sm" variant="secondary" onClick={() => { setPayModal(b); setPayForm({ amount: String(b.balance_amount), paymentMode: 'upi', referenceNo: '' }); }}>Pay</Button>
                          )}
                          {b.financial_discharge_status !== 'cleared' && (
                            <Button size="sm" onClick={() => finalizeBill(b.id)}>Finalize</Button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}

          {tab === 'admissions' && (
            <Card>
              <CardHeader title="Collect Charges from Active / Discharging Admissions" />
              <div className="divide-y divide-slate-100">
                {(data?.admissions || []).map((adm: any) => (
                  <div key={adm.id} className="p-5 flex flex-wrap justify-between items-center gap-3 text-xs">
                    <div>
                      <p className="font-semibold text-slate-900">{adm.patient_name} ({adm.admission_number})</p>
                      <p className="text-slate-500">{adm.ward_name} · {fmtCurrency(adm.daily_rate)}/day · Admitted {fmtDate(adm.admitted_at)}</p>
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge tone={statusTone(adm.status)}>{adm.status}</Badge>
                      <Button size="sm" onClick={() => generateAdmissionBill(adm)}>Auto-Collect & Generate Bill</Button>
                    </div>
                  </div>
                ))}
              </div>
            </Card>
          )}

          {tab === 'payments' && (
            <Card>
              <CardHeader title="Payment Receipts" />
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 text-slate-500 text-left">
                    <tr><th className="px-5 py-3">Receipt #</th><th className="px-4 py-3">Bill #</th><th className="px-4 py-3">Patient</th><th className="px-4 py-3">Amount</th><th className="px-4 py-3">Mode</th><th className="px-4 py-3">Date</th></tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(data?.payments || []).map((pay: any) => (
                      <tr key={pay.id}>
                        <td className="px-5 py-3 font-mono">{pay.receipt_number}</td>
                        <td className="px-4 py-3 font-mono text-slate-500">{pay.bill_number}</td>
                        <td className="px-4 py-3">{pay.patient_name}</td>
                        <td className="px-4 py-3 font-semibold text-emerald-700">{fmtCurrency(pay.amount)}</td>
                        <td className="px-4 py-3 uppercase">{pay.payment_mode}</td>
                        <td className="px-4 py-3 text-slate-500">{fmtDate(pay.paid_at)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}
        </>
      )}

      <Modal open={Boolean(payModal)} title={`Record Payment: ${payModal?.bill_number || ''}`} onClose={() => setPayModal(null)}>
        <form onSubmit={recordPayment} className="space-y-3">
          <Input label="Amount (INR)" type="number" value={payForm.amount} onChange={(e) => setPayForm({ ...payForm, amount: e.target.value })} required />
          <Select label="Payment Mode" value={payForm.paymentMode} onChange={(e) => setPayForm({ ...payForm, paymentMode: e.target.value })}>
            <option value="upi">UPI</option><option value="card">Card</option><option value="cash">Cash</option><option value="bank_transfer">Bank Transfer</option><option value="insurance">Insurance</option>
          </Select>
          <Input label="Reference #" value={payForm.referenceNo} onChange={(e) => setPayForm({ ...payForm, referenceNo: e.target.value })} />
          <Button type="submit" variant="success" className="w-full">Confirm Payment</Button>
        </form>
      </Modal>
    </AppShell>
  );
}
