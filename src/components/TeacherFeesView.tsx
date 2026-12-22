import { useEffect, useMemo, useState } from 'react';
import { StudentAccount, listClassAccounts } from '../services/feesService';

const kes = (minor: number) => `KES ${(minor / 100).toLocaleString('en-KE', { maximumFractionDigits: 2 })}`;

/** Read-only fee balances for the teacher's own classes. No payments, receipts or settings. */
export default function TeacherFeesView({ schoolId, classes }: { schoolId: string; classes: string[] }) {
  const [rows, setRows] = useState<StudentAccount[] | null>(null);
  const [cls, setCls] = useState('all'); const [q, setQ] = useState(''); const [err, setErr] = useState(false);
  useEffect(() => { listClassAccounts(schoolId, classes).then(setRows).catch(() => setErr(true)); }, [schoolId, classes]);
  const list = useMemo(() => (rows ?? []).filter(a => (cls === 'all' || a.classCode === cls) && (!q.trim() || a.studentName.toLowerCase().includes(q.trim().toLowerCase()) || a.admissionNo.toLowerCase().includes(q.trim().toLowerCase()))).sort((a, b) => b.owedMinor - a.owedMinor), [rows, cls, q]);
  if (err) return <div className="notice">Fee balances are not available yet.</div>;
  if (!rows) return <div className="spinner" style={{ margin: '40px auto' }} />;
  const owing = list.filter(a => a.owedMinor > 0);
  return (
    <>
      <div className="stats-grid">
        <div className="stat-card"><div className="stat-label">Students</div><div className="stat-value">{list.length}</div></div>
        <div className="stat-card"><div className="stat-label">Owing</div><div className="stat-value" style={{ color: 'var(--red)' }}>{owing.length}</div><div className="stat-sub">{kes(owing.reduce((n, a) => n + a.owedMinor, 0))}</div></div>
      </div>
      <div style={{ display: 'flex', gap: 8, marginBottom: 10 }}>
        <select className="form-select" style={{ flex: 1 }} value={cls} onChange={e => setCls(e.target.value)}><option value="all">All my classes</option>{classes.map(c => <option key={c}>{c}</option>)}</select>
        <input className="form-input" style={{ flex: 1.4, minWidth: 0 }} placeholder="Search name or admission no." value={q} onChange={e => setQ(e.target.value)} />
      </div>
      <div className="card">
        {list.length === 0 && <div className="card-body" style={{ fontSize: 13, color: 'var(--text-2)' }}>No fee accounts yet for these classes.</div>}
        {list.map(a => (
          <div key={a.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 10, padding: '10px 12px', borderBottom: '1px solid var(--border)' }}>
            <div style={{ minWidth: 0 }}><b style={{ fontSize: 13 }}>{a.studentName}</b><div style={{ fontSize: 11, color: 'var(--text-3)' }}>{a.admissionNo} · {a.classCode}</div></div>
            <span className={`tag ${a.owedMinor > 0 ? 'tag-gold' : 'tag-mint'}`} style={{ whiteSpace: 'nowrap', alignSelf: 'center' }}>{a.owedMinor > 0 ? kes(a.owedMinor) : 'Paid up'}</span>
          </div>
        ))}
      </div>
    </>
  );
}
