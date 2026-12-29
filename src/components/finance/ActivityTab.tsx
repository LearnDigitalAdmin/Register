import { useEffect, useState } from 'react';
import { listActivity, type Activity } from '../../services/financeService';

/** Who did what with the money, newest first. Written only by the server. */
export default function ActivityTab({ schoolId, toast }: { schoolId: string; toast: (m: string) => void }) {
  const [rows, setRows] = useState<Activity[] | null>(null);
  useEffect(() => { void listActivity(schoolId).then(setRows).catch(() => { setRows([]); toast('Could not load activity.'); }); }, [schoolId, toast]);
  if (!rows) return <div className="spinner" style={{ margin: '40px auto' }} />;
  return (
    <div className="card fin-narrow">
      {rows.length === 0 && <div className="card-body" style={{ fontSize: 13, color: 'var(--text-2)' }}>No activity yet.</div>}
      {rows.map(r => (
        <div key={r.id} style={{ padding: '10px 12px', borderBottom: '1px solid var(--border)', fontSize: 12.5 }}>
          {r.summary}
          <div style={{ fontSize: 11, color: 'var(--text-3)' }}>{r.actorName} ({r.role === 'bursar' ? 'Bursar' : 'Admin'}) · {new Date(r.at).toLocaleString('en-KE', { dateStyle: 'medium', timeStyle: 'short' })}</div>
        </div>
      ))}
    </div>
  );
}
