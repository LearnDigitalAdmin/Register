import { useState } from 'react';
import type { FeePayment } from '../../services/feesService';
import { sendFeeReceipt, voidFeePayment } from '../../services/financeService';
import { errMsg, kes, type Viewer } from './util';

const METHOD: Record<string, string> = { cash: 'Cash', bank: 'Bank', cheque: 'Cheque', mpesa: 'M-PESA direct', other: 'Other' };
const STATUS: Record<string, string> = { success: 'Paid', voided: 'Voided', rejected_amount: 'Needs review' };

/** One payment with its receipt actions. The server re-checks who may do what. */
export default function PaymentRow({ p, title, viewer, onChanged, toast }: { p: FeePayment; title: string; viewer: Viewer; onChanged: () => Promise<unknown>; toast: (m: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [reason, setReason] = useState<string | null>(null);
  const manual = p.initiatedBy === 'manual';
  const canVoid = manual && p.status === 'success' && (viewer.role === 'schoolAdmin' || (p.recordedBy === viewer.uid && Date.now() - p.createdAt < 86_400_000));
  const tag = p.status === 'success' ? 'tag-mint' : p.status === 'pending' || p.status === 'initiating' ? 'tag-gold' : 'tag-red';
  const run = async (fn: () => Promise<string>) => { setBusy(true); try { toast(await fn()); await onChanged(); } catch (e) { toast(errMsg(e)); } setBusy(false); };

  return (
    <div style={{ padding: '10px 12px', borderBottom: '1px solid var(--border)' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10 }}>
        <div style={{ minWidth: 0 }}>
          <b style={{ fontSize: 13 }}>{title}</b>
          <div style={{ fontSize: 11, color: 'var(--text-3)' }}>
            {new Date(p.paidAt ?? p.createdAt).toLocaleDateString('en-KE', { dateStyle: 'medium' })} · {manual ? METHOD[p.method ?? ''] ?? 'Manual' : 'Online'}
            {p.externalRef ? ` ${p.externalRef}` : ''}{p.receiptNo ? ` · ${p.receiptNo}` : ''}{manual && p.recordedByName ? ` · by ${p.recordedByName}` : ''}
          </div>
          {p.voidReason && <div style={{ fontSize: 11, color: 'var(--red)' }}>Voided: {p.voidReason}</div>}
        </div>
        <div style={{ textAlign: 'right' }}><b style={{ fontSize: 13 }}>{kes(p.feeMinor)}</b><br /><span className={`tag ${tag}`}>{STATUS[p.status] ?? p.status}</span></div>
      </div>
      {p.status === 'success' && (
        <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
          <button className="btn-secondary btn-xs" disabled={busy} onClick={() => run(async () => (await sendFeeReceipt({ reference: p.id })).smsSent ? 'Receipt sent.' : 'Receipt queued. It goes out within 10 minutes (needs message tokens).')}>Send receipt</button>
          {canVoid && reason === null && <button className="btn-secondary btn-xs" disabled={busy} onClick={() => setReason('')}>Void</button>}
        </div>
      )}
      {reason !== null && p.status === 'success' && (
        <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
          <input className="form-input" style={{ flex: 1, minWidth: 0 }} maxLength={200} placeholder="Why is this being voided?" value={reason} onChange={e => setReason(e.target.value)} />
          <button className="btn-primary btn-xs" disabled={busy || reason.trim().length < 5} onClick={() => run(async () => { await voidFeePayment({ reference: p.id, reason: reason.trim() }); setReason(null); return 'Payment voided.'; })}>Confirm</button>
          <button className="btn-secondary btn-xs" onClick={() => setReason(null)}>Cancel</button>
        </div>
      )}
    </div>
  );
}
