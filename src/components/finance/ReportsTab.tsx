import { useMemo, useState } from 'react';
import type { StudentAccount } from '../../services/feesService';
import { summarise, TERM_IDS, type FeePolicy, type GroupBy, type ReportFilter } from '../../shared/feeBooks';
import { kes } from './util';

const GROUPS: [GroupBy, string][] = [['head', 'Vote head'], ['level', 'Class'], ['class', 'Stream'], ['student', 'Student']];

/** Billed, collected and owed: per vote head, class, stream or student, for one term or the whole year. Tap a row to drill in. */
export default function ReportsTab({ accounts, policy, levels, yearLabel }: { accounts: StudentAccount[]; policy: FeePolicy; levels: string[]; yearLabel: string }) {
  const [group, setGroup] = useState<GroupBy>('head');
  const [filter, setFilter] = useState<ReportFilter>({ year: yearLabel });
  const { rows, total } = useMemo(() => summarise(accounts, policy.heads, levels, group, filter), [accounts, policy, levels, group, filter]);
  const years = useMemo(() => [...new Set([yearLabel, ...accounts.flatMap(a => Object.values(a.charges ?? {}).map(c => c.termKey.slice(0, 4)))])].sort(), [accounts, yearLabel]);
  const headName = policy.heads.find(h => h.id === filter.headKey)?.name ?? filter.headKey?.replace(/^n:/, '');

  function drill(key: string) {
    if (group === 'head') { setFilter({ ...filter, headKey: key }); setGroup('level'); }
    else if (group === 'level') { setFilter({ ...filter, level: key }); setGroup('class'); }
    else if (group === 'class') { setFilter({ ...filter, classCode: key }); setGroup('student'); }
  }
  const chips = [
    filter.headKey && { label: `Head: ${headName}`, clear: { headKey: undefined } },
    filter.level && { label: `Class: ${filter.level}`, clear: { level: undefined } },
    filter.classCode && { label: `Stream: ${filter.classCode}`, clear: { classCode: undefined } },
  ].filter(Boolean) as { label: string; clear: Partial<ReportFilter> }[];
  const line = (r: typeof total) => <><td>{r.students}</td><td>{kes(r.billedMinor)}</td><td>{kes(r.paidMinor)}</td><td style={{ color: r.balanceMinor > 0 ? 'var(--red)' : undefined }}>{kes(r.balanceMinor)}</td><td>{r.billedMinor ? Math.round((r.paidMinor / r.billedMinor) * 100) : 0}%</td></>;

  return (
    <>
      <div style={{ display: 'flex', gap: 6, marginBottom: 8 }}>
        <select className="form-select" value={filter.year} onChange={e => setFilter({ ...filter, year: e.target.value })}>{years.map(y => <option key={y}>{y}</option>)}</select>
        <select className="form-select" value={filter.term ?? ''} onChange={e => setFilter({ ...filter, term: (e.target.value || undefined) as ReportFilter['term'] })}>
          <option value="">Whole year</option>{TERM_IDS.map(t => <option key={t} value={t}>Term {t.slice(1)}</option>)}
        </select>
        <select className="form-select" value={group} onChange={e => setGroup(e.target.value as GroupBy)}>{GROUPS.map(([v, l]) => <option key={v} value={v}>By {l.toLowerCase()}</option>)}</select>
      </div>
      {chips.length > 0 && <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 8 }}>{chips.map(c => <button key={c.label} className="chip" onClick={() => setFilter({ ...filter, ...c.clear })}>{c.label} ✕</button>)}</div>}
      <div className="card"><div className="table-wrap">
        <table>
          <thead><tr><th>{GROUPS.find(g => g[0] === group)![1]}</th><th>Students</th><th>Billed</th><th>Collected</th><th>Owed</th><th>Rate</th></tr></thead>
          <tbody>
            {rows.map(r => <tr key={r.key} onClick={() => drill(r.key)} style={{ cursor: group === 'student' ? 'default' : 'pointer' }}><td><b>{r.label}</b></td>{line(r)}</tr>)}
            {rows.length === 0 && <tr><td colSpan={6}>Nothing billed for this choice yet.</td></tr>}
            {rows.length > 0 && <tr style={{ fontWeight: 700 }}><td>Total</td>{line(total)}</tr>}
          </tbody>
        </table>
      </div></div>
    </>
  );
}
