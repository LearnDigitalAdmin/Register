import { useEffect, useMemo, useState } from 'react';
import { streamsOfLevel } from '../../shared/classLevels';
import { FeeItem, FeeStructure, publishFees, saveFeeStructure, sendFeeStructureSms } from '../../services/feesService';
import AmountInput from './AmountInput';
import './fees.css';

type Row = { id?: string; name: string; amount: string };
const SUGGESTED = ['Tuition', 'Lunch', 'Transport', 'Activity', 'Exams', 'Boarding', 'Uniform'];
const money = (n: number) => `KES ${n.toLocaleString('en-KE', { maximumFractionDigits: 2 })}`;
const toRows = (s: FeeStructure): Row[] => s.items.map(i => ({ id: i.id, name: i.name, amount: String(i.amountMinor / 100) }));
const errMsg = (e: unknown) => (e as { message?: string })?.message?.replace(/^.*?:\s*/, '') || 'Something went wrong. Please try again.';

export default function StructureTab({ classes, levels, yearLabel, structures, onChanged, toast }: { classes: string[]; levels: string[]; yearLabel: string; structures: FeeStructure[]; onChanged: () => Promise<void>; toast: (m: string) => void }) {
  // Pick a whole level (every stream) or a single stream. A stream's own structure overrides its level's.
  const options = useMemo(() => {
    if (!levels.length) return classes.map(c => ({ value: c, label: c }));
    const out: { value: string; label: string }[] = [];
    for (const lv of levels) {
      const streams = streamsOfLevel(lv, classes, levels);
      out.push({ value: lv, label: streams.length ? `${lv} (all streams)` : lv });
      for (const s of streams) out.push({ value: s, label: `   ${s} only` });
    }
    return out;
  }, [classes, levels]);
  const [term, setTerm] = useState('T1');
  const [cls, setCls] = useState(options[0]?.value ?? classes[0] ?? '');
  const termKey = `${yearLabel}_${term}`;
  const existing = structures.find(s => s.termKey === termKey && s.classCode === cls);
  const [rows, setRows] = useState<Row[]>([]);
  const [due, setDue] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setRows(existing ? toRows(existing) : [{ name: 'Tuition', amount: '' }]);
    setDue(existing ? new Date(existing.dueAt + 3 * 3_600_000).toISOString().slice(0, 10) : '');
  }, [existing, termKey, cls]);

  const filled = rows.filter(r => r.name.trim() || r.amount);
  const total = filled.reduce((n, r) => n + (+r.amount || 0), 0);
  const problem = !cls ? 'Choose a class.' : !filled.length ? 'Add at least one fee item.'
    : filled.some(r => !r.name.trim() || !r.amount) ? 'Every item needs a name and an amount.' : !due ? 'Pick a due date.' : '';
  const others = structures.filter(s => !(s.termKey === termKey && s.classCode === cls));
  const patch = (i: number, v: Partial<Row>) => setRows(rs => rs.map((r, j) => j === i ? { ...r, ...v } : r));
  const add = (name: string) => setRows(rs => rs.length >= 30 ? rs : [...rs.filter(r => r.name || r.amount), { name, amount: '' }]);

  function items(): FeeItem[] {
    // New items must never reuse the id of another item.
    const used = new Set([...(existing?.items.map(i => i.id) ?? []), ...filled.map(r => r.id)]);
    let n = 0;
    return filled.map(r => {
      let id = r.id;
      if (!id) { do id = `i${++n}`; while (used.has(id)); }
      return { id, name: r.name.trim(), amountMinor: Math.round(+r.amount * 100) };
    });
  }
  async function run(step: () => Promise<void>) {
    setBusy(true);
    try { await step(); } catch (e) { toast(errMsg(e)); }
    setBusy(false);
  }
  const save = (publish: boolean) => run(async () => {
    await saveFeeStructure({ termKey, classCode: cls, items: items(), dueDate: due });
    if (publish) { const r = await publishFees({ termKey, classCode: cls }); toast(`Published to ${r.students} student${r.students === 1 ? '' : 's'}.`); }
    else toast('Saved. Publish to apply it to students.');
    await onChanged();
  });
  const sms = () => {
    if (!window.confirm(`Text the saved fee structure link to every parent in ${cls}? This uses 3 message tokens per SMS segment, per parent.`)) return;
    void run(async () => { const r = await sendFeeStructureSms({ termKey, classCode: cls }); toast(`Sent to ${r.recipients} parent${r.recipients === 1 ? '' : 's'} (${r.tokens} tokens).`); });
  };
  const publishAll = () => run(async () => { const r = await publishFees({ termKey }); toast(`Published ${r.classes} class${r.classes === 1 ? '' : 'es'} to ${r.students} students.`); await onChanged(); });

  return (
    <div className="fs">
      <div>
        <section className="fs-panel">
          <h3>Term and class, {yearLabel}</h3>
          <div className="fs-seg">{['T1', 'T2', 'T3'].map(t => <button key={t} type="button" aria-pressed={term === t} onClick={() => setTerm(t)}>Term {t.slice(1)}</button>)}</div>
          <select className="form-select" aria-label="Class" value={cls} onChange={e => setCls(e.target.value)}>{options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
          {levels.includes(cls) && streamsOfLevel(cls, classes, levels).length > 0 && <p className="fs-hint">Applies to every stream of {cls}, unless a stream has its own structure.</p>}
          {others.length > 0 && (
            <select className="form-select" style={{ marginTop: 8 }} value="" aria-label="Copy items from another structure"
              onChange={e => { const s = others.find(x => x.id === e.target.value); if (s) setRows(toRows(s).map(({ name, amount }) => ({ name, amount }))); }}>
              <option value="">Copy items from…</option>
              {others.map(s => <option key={s.id} value={s.id}>{s.classCode}, {s.termKey.replace('_T', ' Term ')}</option>)}
            </select>
          )}
        </section>
        <section className="fs-panel">
          <h3>Fee items</h3>
          {rows.map((r, i) => (
            <div className="fs-row" key={i}>
              <input aria-label={`Item ${i + 1} name`} placeholder="Item name" maxLength={60} value={r.name} onChange={e => patch(i, { name: e.target.value })} />
              <AmountInput label={`Item ${i + 1} amount`} value={r.amount} onChange={amount => patch(i, { amount })} />
              <button type="button" className="fs-x" aria-label={`Remove ${r.name || 'item'}`} onClick={() => setRows(rs => rs.filter((_, j) => j !== i))}>×</button>
            </div>
          ))}
          <div className="fs-chips">
            {SUGGESTED.filter(n => !rows.some(r => r.name.trim().toLowerCase() === n.toLowerCase())).map(n => <button type="button" className="chip" key={n} onClick={() => add(n)}>+ {n}</button>)}
            <button type="button" className="chip" onClick={() => add('')}>+ Other item</button>
          </div>
        </section>
        <section className="fs-panel">
          <h3>Due date</h3>
          <input className="form-input" type="date" aria-label="Due date" value={due} onChange={e => setDue(e.target.value)} />
        </section>
      </div>
      <aside className="fs-sheet">
        <header>
          <div><b>{cls || 'No class'}</b><div className="fs-hint" style={{ margin: 0 }}>Term {term.slice(1)}, {yearLabel}</div></div>
          <span><span className={`tag ${existing?.publishedAt ? 'tag-mint' : existing ? 'tag-gold' : 'tag-gray'}`}>{existing?.publishedAt ? 'Published' : existing ? 'Saved draft' : 'New'}</span></span>
        </header>
        <dl>{filled.map((r, i) => <div key={i}><dt>{r.name || 'Unnamed item'}</dt><dd>{money(+r.amount || 0)}</dd></div>)}</dl>
        <div className="fs-total"><span>Total per student</span><b>{money(total)}</b></div>
        <p className="fs-hint" style={{ marginBottom: 12 }}>{due ? `Due ${new Date(`${due}T00:00`).toLocaleDateString('en-KE', { dateStyle: 'long' })}` : 'No due date yet'}</p>
        <div className="fs-actions">
          <button className="btn-secondary" disabled={busy || !!problem} onClick={() => save(false)}>Save draft</button>
          <button className="btn-primary" disabled={busy || !!problem} onClick={() => save(true)}>{busy ? 'Working…' : 'Save and publish'}</button>
        </div>
        {problem && <p className="fs-hint" role="status">{problem}</p>}
        <div className="fs-chips">
          {existing && <button type="button" className="chip" disabled={busy} onClick={sms}>Text to parents</button>}
          <button type="button" className="chip" disabled={busy} onClick={publishAll}>Publish all saved classes, Term {term.slice(1)}</button>
        </div>
        <p className="fs-hint">Once published, later edits reach every student in the class. Money already paid is never removed.</p>
      </aside>
    </div>
  );
}
