import { useState } from 'react';
import { manageBursar, type StaffMember } from '../../services/financeService';
import { errMsg } from './util';

/** Admin only: approve or remove bursars (at most two at a time). */
export default function BursarsTab({ bursars, schoolId, onChanged, toast }: { bursars: StaffMember[]; schoolId: string; onChanged: () => Promise<void>; toast: (m: string) => void }) {
  const [busy, setBusy] = useState(false);
  const active = bursars.filter(b => b.bursarStatus === 'active');
  const pending = bursars.filter(b => !b.bursarStatus);
  async function act(b: StaffMember, action: 'approve' | 'reject' | 'remove' | 'signOn' | 'signOff') {
    if ((action === 'approve' || action === 'remove') && !window.confirm(action === 'approve' ? `Give ${b.displayName} access to all fee accounts?` : `Remove ${b.displayName} as bursar?`)) return;
    setBusy(true);
    try { await manageBursar({ uid: b.uid, action }); toast('Done.'); await onChanged(); } catch (e) { toast(errMsg(e)); }
    setBusy(false);
  }
  const row = (b: StaffMember, buttons: React.ReactNode) => (
    <div key={b.uid} style={{ display: 'flex', justifyContent: 'space-between', gap: 10, padding: '10px 12px', borderBottom: '1px solid var(--border)', alignItems: 'center' }}>
      <div style={{ minWidth: 0 }}><b style={{ fontSize: 13 }}>{b.displayName}</b><div style={{ fontSize: 11, color: 'var(--text-3)' }}>{[b.phone, b.email].filter(Boolean).join(' · ')}</div></div>
      <div style={{ display: 'flex', gap: 6 }}>{buttons}</div>
    </div>
  );
  return (
    <>
      <div className="card">
        <div className="card-header"><div className="card-title">Waiting for your approval</div></div>
        {pending.length === 0 && <div className="card-body" style={{ fontSize: 13, color: 'var(--text-2)' }}>No requests. A bursar signs up, chooses “Bursar” and enters your KNEC code <b>{schoolId}</b>.</div>}
        {pending.map(b => row(b, <>
          <button className="btn-primary btn-xs" disabled={busy || active.length >= 2} onClick={() => act(b, 'approve')}>Approve</button>
          <button className="btn-secondary btn-xs" disabled={busy} onClick={() => act(b, 'reject')}>Reject</button>
        </>))}
      </div>
      <div className="card">
        <div className="card-header"><div className="card-title">Bursars ({active.length} of 2)</div></div>
        {active.length === 0 && <div className="card-body" style={{ fontSize: 13, color: 'var(--text-2)' }}>None yet.</div>}
        {active.map(b => row(b, <>
          <button className="btn-secondary btn-xs" disabled={busy} onClick={() => act(b, b.bursarSigns ? 'signOff' : 'signOn')}>{b.bursarSigns ? 'Stop signing' : 'Allow to sign'}</button>
          <button className="btn-secondary btn-xs" disabled={busy} onClick={() => act(b, 'remove')}>Remove</button>
        </>))}
      </div>
    </>
  );
}
