import { useEffect, useMemo, useState } from 'react';
import type { FeeStructure, StudentAccount } from '../../services/feesService';
import AccountModal from './AccountModal';
import { kes, type Viewer } from './util';

const PAGE = 100;

/** Every student's position: a table on wide screens, two-line rows on phones. */
export default function AccountsTab({ accounts, structures, levels, yearLabel, viewer, openStudent, onChanged, toast }: {
  accounts: StudentAccount[]; structures: FeeStructure[]; levels: string[]; yearLabel: string; viewer: Viewer;
  openStudent?: { id: string; n: number }; onChanged: () => Promise<void>; toast: (m: string) => void;
}) {
  const [q, setQ] = useState('');
  const [cls, setCls] = useState('');
  const [owing, setOwing] = useState(false);
  const [limit, setLimit] = useState(PAGE);
  const [openId, setOpenId] = useState<string | null>(null);
  useEffect(() => { if (openStudent) setOpenId(openStudent.id); }, [openStudent]);
  useEffect(() => { setLimit(PAGE); }, [q, cls, owing]);

  const classes = useMemo(() => [...new Set(accounts.map(a => a.classCode))].sort(), [accounts]);
  const list = useMemo(() => {
    const t = q.trim().toLowerCase();
    return accounts
      .filter(a => (!cls || a.classCode === cls) && (!owing || a.owedMinor > 0) && (!t || `${a.studentName} ${a.admissionNo}`.toLowerCase().includes(t)))
      .sort((a, b) => b.owedMinor - a.owedMinor || a.studentName.localeCompare(b.studentName));
  }, [accounts, q, cls, owing]);
  const billed = (a: StudentAccount) => Object.values(a.charges ?? {}).reduce((n, c) => n + c.amountMinor, 0);
  const paid = (a: StudentAccount) => Object.values(a.charges ?? {}).reduce((n, c) => n + c.paidMinor, 0);
  const totals = accounts.reduce((t, a) => ({ billed: t.billed + billed(a), paid: t.paid + paid(a), owed: t.owed + a.owedMinor, owing: t.owing + (a.owedMinor > 0 ? 1 : 0) }), { billed: 0, paid: 0, owed: 0, owing: 0 });
  const open = accounts.find(a => a.studentId === openId);

  return (
    <>
      <div className="stats-grid">
        {([['Billed', kes(totals.billed)], ['Collected', kes(totals.paid)], ['Still owed', kes(totals.owed)], ['Students owing', `${totals.owing} of ${accounts.length}`]] as const).map(([label, value]) => (
          <div key={label} className="stat-card"><div className="stat-label">{label}</div><div className="fin-stat" style={label === 'Still owed' ? { color: 'var(--red)' } : undefined}>{value}</div></div>
        ))}
      </div>
      <div className="fin-filters">
        <input className="form-input fin-grow" placeholder="Search name or admission no." aria-label="Search students" value={q} onChange={e => setQ(e.target.value)} />
        <select className="form-select" aria-label="Class" value={cls} onChange={e => setCls(e.target.value)}><option value="">All classes</option>{classes.map(c => <option key={c}>{c}</option>)}</select>
        <select className="form-select" aria-label="Balance" value={owing ? 'owing' : ''} onChange={e => setOwing(e.target.value === 'owing')}><option value="">Everyone</option><option value="owing">Owing only</option></select>
      </div>
      <div className="card">
        {list.length === 0 && <div className="card-body">{accounts.length ? 'No students match.' : 'No fee accounts yet. Save and publish a fee structure first.'}</div>}
        {list.length > 0 && <div className="fin-head" aria-hidden="true"><span>Student</span><span>Class</span><span>Billed</span><span>Paid</span><span>Balance</span></div>}
        {list.slice(0, limit).map(a => (
          <button key={a.id} type="button" className="fin-row" onClick={() => setOpenId(a.studentId)}>
            <span className="fin-who"><b>{a.studentName}</b><small>{a.admissionNo}<span className="fin-m"> · {a.classCode}</span></small></span>
            <span className="fin-d">{a.classCode}</span>
            <span className="fin-d">{kes(billed(a))}</span>
            <span className="fin-d">{kes(paid(a))}</span>
            <span className="fin-bal"><span className={`tag ${a.owedMinor > 0 ? 'tag-gold' : 'tag-mint'}`}>{a.owedMinor > 0 ? kes(a.owedMinor) : 'Paid up'}</span></span>
          </button>
        ))}
        {list.length > limit && <button type="button" className="btn-secondary fin-more" onClick={() => setLimit(limit + PAGE)}>Show more ({list.length - limit} left)</button>}
      </div>
      {open && <AccountModal account={open} structures={structures} levels={levels} yearLabel={yearLabel} viewer={viewer} onClose={() => setOpenId(null)} onChanged={onChanged} toast={toast} />}
    </>
  );
}
