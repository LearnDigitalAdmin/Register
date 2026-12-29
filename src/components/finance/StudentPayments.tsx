import { useCallback, useEffect, useState } from 'react';
import type { FeePayment, StudentAccount } from '../../services/feesService';
import { listStudentPayments, recordManualPayment } from '../../services/financeService';
import PaymentRow from './PaymentRow';
import { errMsg, kes, today, toMinor, type Viewer } from './util';

const fresh = () => ({ amount: '', method: 'cash', externalRef: '', paidOn: today(), note: '', chargeId: '', sendReceipt: true, requestId: crypto.randomUUID() });

type Base = { account: StudentAccount; onChanged: () => Promise<void>; toast: (m: string) => void };

/** Record money received outside the online channel. */
export function RecordPayment({ account, onChanged, toast }: Base) {
  const [f, setF] = useState(fresh);
  const [busy, setBusy] = useState(false);
  const amountMinor = toMinor(f.amount);
  const open = Object.entries(account.charges ?? {}).filter(([, c]) => c.balanceMinor > 0);

  async function save() {
    if (!window.confirm(`Record ${kes(amountMinor)} for ${account.studentName}?`)) return;
    setBusy(true);
    try {
      const r = await recordManualPayment({ studentId: account.studentId, amountMinor, method: f.method, externalRef: f.externalRef.trim(), paidOn: f.paidOn, note: f.note.trim(), ...(f.chargeId ? { chargeId: f.chargeId } : {}), sendReceipt: f.sendReceipt, requestId: f.requestId });
      toast(`Receipt ${r.receiptNo} recorded.${f.sendReceipt ? (r.smsSent ? ' SMS sent.' : ' SMS queued.') : ''}`);
      setF(fresh());
      await onChanged();
    } catch (e) { toast(errMsg(e)); }
    setBusy(false);
  }

  return (
    <>
      <div className="fin-fields">
        <label><span className="form-label">Amount (KES)</span><input className="form-input" inputMode="decimal" value={f.amount} onChange={e => setF({ ...f, amount: e.target.value.replace(/[^\d.]/g, '') })} /></label>
        <label><span className="form-label">Paid by</span><select className="form-select" value={f.method} onChange={e => setF({ ...f, method: e.target.value })}>
          <option value="cash">Cash</option><option value="bank">Bank deposit</option><option value="cheque">Cheque</option><option value="mpesa">M-PESA (direct)</option><option value="other">Other</option>
        </select></label>
        <label><span className="form-label">{f.method === 'cash' ? 'Reference (optional)' : 'Slip, cheque or M-PESA code'}</span><input className="form-input" maxLength={40} value={f.externalRef} onChange={e => setF({ ...f, externalRef: e.target.value.toUpperCase() })} /></label>
        <label><span className="form-label">Date paid</span><input className="form-input" type="date" max={today()} value={f.paidOn} onChange={e => setF({ ...f, paidOn: e.target.value })} /></label>
      </div>
      <label><span className="form-label">Apply to</span><select className="form-select" value={f.chargeId} onChange={e => setF({ ...f, chargeId: e.target.value })}>
        <option value="">School priority order</option>
        {open.map(([id, c]) => <option key={id} value={id}>{c.name} (Term {c.termKey.slice(-1)}) first, owes {kes(c.balanceMinor)}</option>)}
      </select></label>
      <input className="form-input" maxLength={160} placeholder="Note (optional)" aria-label="Note" value={f.note} onChange={e => setF({ ...f, note: e.target.value })} />
      <label className="fin-check"><input type="checkbox" checked={f.sendReceipt} onChange={e => setF({ ...f, sendReceipt: e.target.checked })} />SMS the receipt to the parent (uses message tokens)</label>
      <button className="btn-primary fin-wide" disabled={busy || !(amountMinor >= 100) || (f.method !== 'cash' && f.externalRef.trim().length < 3)} onClick={save}>{busy ? 'Saving…' : 'Record payment'}</button>
    </>
  );
}

export function PaymentHistory({ account, viewer, onChanged, toast }: Base & { viewer: Viewer }) {
  const [list, setList] = useState<FeePayment[] | null>(null);
  const load = useCallback(() => listStudentPayments(account.schoolId, account.studentId).then(setList).catch(() => { setList([]); toast('Could not load payment history.'); }), [account.schoolId, account.studentId, toast]);
  useEffect(() => { void load(); }, [load]);
  const changed = async () => { await Promise.all([load(), onChanged()]); };
  if (!list) return <div className="spinner" />;
  if (!list.length) return <p className="fin-hint">No payments yet.</p>;
  return <div>{list.map(p => <PaymentRow key={p.id} p={p} title={p.status === 'voided' ? 'Voided receipt' : 'Payment'} viewer={viewer} onChanged={changed} toast={toast} />)}</div>;
}
