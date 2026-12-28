import { useCallback, useEffect, useState } from 'react';
import type { FeePayment, StudentAccount } from '../../services/feesService';
import { listStudentPayments, recordManualPayment } from '../../services/financeService';
import PaymentRow from './PaymentRow';
import { errMsg, kes, today, toMinor, type Viewer } from './util';

const fresh = () => ({ amount: '', method: 'cash', externalRef: '', paidOn: today(), note: '', chargeId: '', sendReceipt: true, requestId: crypto.randomUUID() });

/** Record money received outside the online channel, and see the student's payment history. */
export default function StudentPayments({ account, viewer, onChanged, toast }: { account: StudentAccount; viewer: Viewer; onChanged: () => Promise<void>; toast: (m: string) => void }) {
  const [f, setF] = useState(fresh);
  const [busy, setBusy] = useState(false);
  const [list, setList] = useState<FeePayment[]>([]);
  const load = useCallback(() => listStudentPayments(account.schoolId, account.studentId).then(setList).catch(() => toast('Could not load payment history.')), [account.schoolId, account.studentId, toast]);
  useEffect(() => { void load(); }, [load]);
  const changed = async () => { await Promise.all([load(), onChanged()]); };
  const amountMinor = toMinor(f.amount);
  const open = Object.entries(account.charges ?? {}).filter(([, c]) => c.balanceMinor > 0);

  async function save() {
    if (!window.confirm(`Record ${kes(amountMinor)} for ${account.studentName}?`)) return;
    setBusy(true);
    try {
      const r = await recordManualPayment({ studentId: account.studentId, amountMinor, method: f.method, externalRef: f.externalRef.trim(), paidOn: f.paidOn, note: f.note.trim(), ...(f.chargeId ? { chargeId: f.chargeId } : {}), sendReceipt: f.sendReceipt, requestId: f.requestId });
      toast(`Receipt ${r.receiptNo} recorded.${f.sendReceipt ? (r.smsSent ? ' SMS sent.' : ' SMS queued.') : ''}`);
      setF(fresh());
      await changed();
    } catch (e) { toast(errMsg(e)); }
    setBusy(false);
  }

  return (
    <>
      <div className="form-group" style={{ marginTop: 16, padding: 12, border: '1px solid var(--border)', borderRadius: 10 }}>
        <label className="form-label">Record a payment received</label>
        <div style={{ display: 'flex', gap: 6, marginBottom: 6 }}>
          <input className="form-input" style={{ flex: 1, minWidth: 0 }} inputMode="decimal" placeholder="Amount (KES)" value={f.amount} onChange={e => setF({ ...f, amount: e.target.value.replace(/[^\d.]/g, '') })} />
          <select className="form-select" style={{ flex: 1 }} value={f.method} onChange={e => setF({ ...f, method: e.target.value })}>
            <option value="cash">Cash</option><option value="bank">Bank deposit</option><option value="cheque">Cheque</option><option value="mpesa">M-PESA (direct)</option><option value="other">Other</option>
          </select>
        </div>
        <div style={{ display: 'flex', gap: 6, marginBottom: 6 }}>
          <input className="form-input" style={{ flex: 1, minWidth: 0 }} maxLength={40} placeholder={f.method === 'cash' ? 'Reference (optional)' : 'Slip / cheque / M-PESA code'} value={f.externalRef} onChange={e => setF({ ...f, externalRef: e.target.value.toUpperCase() })} />
          <input className="form-input" style={{ flex: 1, minWidth: 0 }} type="date" max={today()} value={f.paidOn} onChange={e => setF({ ...f, paidOn: e.target.value })} />
        </div>
        <select className="form-select" value={f.chargeId} onChange={e => setF({ ...f, chargeId: e.target.value })} style={{ marginBottom: 6 }}>
          <option value="">Apply by school priority</option>
          {open.map(([id, c]) => <option key={id} value={id}>Pay {c.name} ({c.termKey.split('_')[1]}) first: owes {kes(c.balanceMinor)}</option>)}
        </select>
        <input className="form-input" maxLength={160} placeholder="Note (optional)" value={f.note} onChange={e => setF({ ...f, note: e.target.value })} style={{ marginBottom: 6 }} />
        <label style={{ display: 'flex', gap: 8, fontSize: 12.5, marginBottom: 8 }}><input type="checkbox" checked={f.sendReceipt} onChange={e => setF({ ...f, sendReceipt: e.target.checked })} />SMS the receipt to the parent (uses message tokens)</label>
        <button className="btn-primary" style={{ width: '100%' }} disabled={busy || !(amountMinor >= 100) || (f.method !== 'cash' && f.externalRef.trim().length < 3)} onClick={save}>{busy ? 'Saving…' : 'Record payment'}</button>
      </div>
      {list.length > 0 && (
        <div className="form-group">
          <label className="form-label">Payment history</label>
          {list.map(p => <PaymentRow key={p.id} p={p} title={p.status === 'voided' ? 'Voided receipt' : 'Payment'} viewer={viewer} onChanged={changed} toast={toast} />)}
        </div>
      )}
    </>
  );
}
