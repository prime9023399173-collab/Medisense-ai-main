import React, { useEffect, useState } from 'react';
import { CheckCircle2, FileCheck, ShieldAlert, Sparkles } from 'lucide-react';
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
  statusTone,
} from '../components/ui';
import { apiRequest } from '../services/api';

export function InsurancePortal() {
  const [tab, setTab] = useState('claims');
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState<{ tone: 'success' | 'error' | 'info' | 'warning'; text: string } | null>(null);
  const [reviewClaim, setReviewClaim] = useState<any>(null);
  const [statusModal, setStatusModal] = useState<any>(null);
  const [statusForm, setStatusForm] = useState({ status: 'submitted', settledAmount: '', queryText: '', notes: '' });

  const load = async () => {
    setLoading(true);
    try {
      const res = await apiRequest('/api/insurance/dashboard');
      setData(res);
    } catch (e: any) {
      setMsg({ tone: 'error', text: e.message });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, []);

  const runAiVerify = async (claimId: string) => {
    try {
      const res = await apiRequest(`/api/insurance/claims/${claimId}/ai-verify`, { method: 'POST' });
      setReviewClaim(res.claim);
      setMsg({ tone: 'info', text: `AI verification complete (${res.aiMode}). Completeness: ${res.claim.completeness_score}%. Human approval is required before submission.` });
      load();
    } catch (e: any) {
      setMsg({ tone: 'error', text: e.message });
    }
  };

  const humanApprove = async (claimId: string) => {
    try {
      await apiRequest(`/api/insurance/claims/${claimId}/human-approve`, { method: 'POST' });
      setMsg({ tone: 'success', text: 'Claim approved by authorized TPA staff for manual/external submission.' });
      setReviewClaim(null);
      load();
    } catch (e: any) {
      setMsg({ tone: 'error', text: e.message });
    }
  };

  const updateManualStatus = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest(`/api/insurance/claims/${statusModal.id}/status`, {
        method: 'POST',
        body: {
          status: statusForm.status,
          settledAmount: statusForm.settledAmount ? Number(statusForm.settledAmount) : undefined,
          queryText: statusForm.queryText || undefined,
          notes: statusForm.notes || undefined,
        },
      });
      setStatusModal(null);
      setMsg({ tone: 'success', text: `Claim status manually updated to ${statusForm.status} (logged in audit trail).` });
      load();
    } catch (err: any) {
      setMsg({ tone: 'error', text: err.message });
    }
  };

  const navItems: NavItem[] = [
    { id: 'claims', label: 'Claims & AI Check', icon: <FileCheck className="w-4 h-4" /> },
    { id: 'policies', label: 'Policy Directory', icon: <ShieldAlert className="w-4 h-4" /> },
  ];

  const claims = data?.claims || [];

  return (
    <AppShell portalTitle="Insurance / TPA Portal" portalSubtitle="AI Completeness Verification, Missing Doc Detection & Authorized Human Approval" navItems={navItems} activeTab={tab} onTabChange={setTab} onRefresh={load}>
      {msg && <Alert tone={msg.tone} onClose={() => setMsg(null)}>{msg.text}</Alert>}
      {loading && !data ? <LoadingState /> : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <StatCard label="Total Claims" value={claims.length} icon={<FileCheck className="w-5 h-5" />} />
            <StatCard label="Needs Review" value={claims.filter((c: any) => ['draft', 'ai_reviewed'].includes(c.status)).length} icon={<Sparkles className="w-5 h-5" />} tone="amber" />
            <StatCard label="Submitted / Query" value={claims.filter((c: any) => ['submitted', 'query_raised'].includes(c.status)).length} icon={<ShieldAlert className="w-5 h-5" />} tone="indigo" />
            <StatCard label="Settled" value={claims.filter((c: any) => c.status === 'settled').length} icon={<CheckCircle2 className="w-5 h-5" />} tone="green" />
          </div>

          <Alert tone="warning">No live insurer API is connected in DEMO mode. AI verifies packets and generates human-review checklists only — never fabricates insurer approvals or settlements.</Alert>

          {tab === 'claims' && (
            <div className="space-y-4">
              {claims.map((cl: any) => {
                const missing = (() => { try { return JSON.parse(cl.missing_documents_json || '[]'); } catch { return []; } })();
                return (
                  <Card key={cl.id} className="p-5 space-y-3 text-xs">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-bold text-sm text-slate-900">{cl.claim_number}</span>
                          <Badge tone={statusTone(cl.status)}>{cl.status}</Badge>
                          <Badge tone={cl.completeness_score >= 100 ? 'green' : 'amber'}>Completeness: {cl.completeness_score || 0}%</Badge>
                        </div>
                        <p className="text-slate-600 mt-1">{cl.patient_name} ({cl.hospital_patient_id}) · {cl.insurer_name} ({cl.policy_number})</p>
                        <p className="text-slate-500">Claimed: <strong>{fmtCurrency(cl.claimed_amount)}</strong>{cl.settled_amount ? ` · Settled: ${fmtCurrency(cl.settled_amount)}` : ''}</p>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <Button size="sm" onClick={() => runAiVerify(cl.id)}><Sparkles className="w-3.5 h-3.5" /> Run AI Check</Button>
                        {!cl.approved_for_submission_by && (
                          <Button size="sm" variant="success" onClick={() => humanApprove(cl.id)}>Human Approve</Button>
                        )}
                        <Button size="sm" variant="secondary" onClick={() => { setStatusModal(cl); setStatusForm({ status: cl.approved_for_submission_by ? 'submitted' : 'query_raised', settledAmount: '', queryText: '', notes: '' }); }}>
                          Manual Update
                        </Button>
                      </div>
                    </div>
                    {missing.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-100">
                        <span className="text-rose-700 font-medium">Missing docs:</span>
                        {missing.map((m: string) => <Badge key={m} tone="red">{m.replace(/_/g, ' ')}</Badge>)}
                      </div>
                    )}
                  </Card>
                );
              })}
            </div>
          )}

          {tab === 'policies' && (
            <Card>
              <CardHeader title="Active Patient Insurance Policies" />
              <div className="divide-y divide-slate-100">
                {(data?.policies || []).map((pol: any) => (
                  <div key={pol.id} className="p-5 flex justify-between items-center text-xs">
                    <div>
                      <p className="font-semibold text-slate-900">{pol.insurer_name} · {pol.policy_number}</p>
                      <p className="text-slate-500">{pol.patient_name} ({pol.hospital_patient_id}) · TPA: {pol.tpa_name || 'Direct'}</p>
                    </div>
                    <div className="text-right">
                      <p className="font-semibold text-slate-900">Sum: {fmtCurrency(pol.sum_insured)}</p>
                      <p className="text-emerald-700">Remaining: {fmtCurrency(pol.coverage_remaining)}</p>
                    </div>
                  </div>
                ))}
              </div>
            </Card>
          )}
        </>
      )}

      <Modal open={Boolean(reviewClaim)} title={`AI Claim Review Packet: ${reviewClaim?.claim_number || ''}`} onClose={() => setReviewClaim(null)}>
        {reviewClaim && (() => {
          const checklist = (() => { try { return JSON.parse(reviewClaim.human_review_checklist_json || '[]'); } catch { return []; } })();
          const inconsistencies = (() => { try { return JSON.parse(reviewClaim.inconsistencies_json || '[]'); } catch { return []; } })();
          return (
            <div className="space-y-3 text-xs">
              <Alert tone="info">AI cannot submit or approve claims. Complete authorized human verification below.</Alert>
              <div className="space-y-1.5">
                {checklist.map((item: any) => (
                  <div key={item.key} className="flex justify-between p-2.5 rounded-lg border border-slate-200">
                    <span>{item.item}</span>
                    <Badge tone={item.aiStatus === 'found' ? 'green' : 'red'}>{item.aiStatus}</Badge>
                  </div>
                ))}
              </div>
              {inconsistencies.length > 0 && (
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900">
                  <strong>Detected Inconsistencies:</strong>
                  <ul className="list-disc pl-4 mt-1">{inconsistencies.map((x: string, i: number) => <li key={i}>{x}</li>)}</ul>
                </div>
              )}
              <Button variant="success" className="w-full" onClick={() => humanApprove(reviewClaim.id)}>Authorize Claim for Submission</Button>
            </div>
          );
        })()}
      </Modal>

      <Modal open={Boolean(statusModal)} title={`Manual Status Update: ${statusModal?.claim_number || ''}`} onClose={() => setStatusModal(null)}>
        <form onSubmit={updateManualStatus} className="space-y-3">
          <Alert tone="info">Use manual updates when external insurer/TPA API integration is unavailable.</Alert>
          <Select label="New Status" value={statusForm.status} onChange={(e) => setStatusForm({ ...statusForm, status: e.target.value })}>
            <option value="submitted">Submitted to Insurer</option>
            <option value="query_raised">Insurer Query Raised</option>
            <option value="approved">Insurer Approved</option>
            <option value="partially_approved">Partially Approved</option>
            <option value="rejected">Rejected</option>
            <option value="settled">Settled</option>
          </Select>
          {statusForm.status === 'query_raised' && (
            <Input label="Insurer Query Details" value={statusForm.queryText} onChange={(e) => setStatusForm({ ...statusForm, queryText: e.target.value })} />
          )}
          {['approved', 'partially_approved', 'settled'].includes(statusForm.status) && (
            <Input label="Settled / Approved Amount (INR)" type="number" value={statusForm.settledAmount} onChange={(e) => setStatusForm({ ...statusForm, settledAmount: e.target.value })} />
          )}
          <Input label="Notes" value={statusForm.notes} onChange={(e) => setStatusForm({ ...statusForm, notes: e.target.value })} />
          <Button type="submit" className="w-full">Save Manual Status</Button>
        </form>
      </Modal>
    </AppShell>
  );
}
