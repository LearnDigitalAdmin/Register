import { useEffect, useMemo, useState } from 'react';
import type { FeeStructure } from '../../services/feesService';
import { saveFeePolicy } from '../../services/financeService';
import { addHeads, MAX_HEADS, type FeeHead, type FeePolicy, type PriorityMode } from '../../shared/feeBooks';
import { errMsg } from './util';

/** Vote heads in the order a part-payment clears them. */
export default function PriorityTab({ policy, structures, onSaved, toast }: { policy: FeePolicy; structures: FeeStructure[]; onSaved: () => Promise<void>; toast: (m: string) => void }) {
  const initial = useMemo(() => addHeads(policy.heads, structures.flatMap(s => s.items.map(i => i.name))), [policy, structures]);
  const [heads, setHeads] = useState<FeeHead[]>(initial);
  const [mode, setMode] = useState<PriorityMode>(policy.mode);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { setHeads(initial); setMode(policy.mode); }, [initial, policy.mode]);

  const move = (i: number, by: number) => setHeads(h => { const n = [...h]; [n[i], n[i + by]] = [n[i + by], n[i]]; return n; });
  const add = () => { setHeads(h => addHeads(h, [name])); setName(''); };
  async function save() {
    setBusy(true);
    try { const r = await saveFeePolicy({ heads, mode }); toast(`Priority saved and applied to ${r.accounts} accounts.`); await onSaved(); } catch (e) { toast(errMsg(e)); }
    setBusy(false);
  }

  return (
    <div className="card">
      <div className="card-header"><div className="card-title">What a part-payment clears first</div></div>
      <div className="card-body">
        {!policy.active && <div className="notice" style={{ marginBottom: 12, borderLeft: '3px solid var(--gold)' }}>No priority saved yet: payments go to the oldest due item first.</div>}
        {([['term_first', 'Oldest term first (recommended)', 'Clear earlier terms completely, then follow the order below inside each term.'], ['head_first', 'Vote head first', 'Follow the order below across all terms, e.g. all Food balances before any Tuition.']] as const).map(([id, t, d]) => (
          <label key={id} style={{ display: 'flex', gap: 10, padding: '10px 12px', border: `1px solid ${mode === id ? 'var(--mint)' : 'var(--border)'}`, borderRadius: 10, marginBottom: 8, cursor: 'pointer' }}>
            <input type="radio" name="mode" checked={mode === id} onChange={() => setMode(id)} />
            <span><b style={{ fontSize: 13 }}>{t}</b><br /><span style={{ fontSize: 11.5, color: 'var(--text-2)' }}>{d}</span></span>
          </label>
        ))}
        {heads.length === 0 && <p style={{ fontSize: 13, color: 'var(--text-2)' }}>Add your vote heads (Tuition, Boarding, Food…), or save a fee structure and they appear here.</p>}
        {heads.map((h, i) => (
          <div key={h.id} style={{ display: 'flex', gap: 6, alignItems: 'center', marginBottom: 6 }}>
            <b style={{ width: 24, fontSize: 13 }}>{i + 1}</b>
            <input className="form-input" style={{ flex: 1, minWidth: 0 }} maxLength={60} aria-label={`Vote head ${i + 1}`} value={h.name} onChange={e => setHeads(x => x.map(y => (y.id === h.id ? { ...y, name: e.target.value } : y)))} />
            <button className="btn-secondary btn-xs" disabled={i === 0} onClick={() => move(i, -1)} aria-label="Move up">↑</button>
            <button className="btn-secondary btn-xs" disabled={i === heads.length - 1} onClick={() => move(i, 1)} aria-label="Move down">↓</button>
          </div>
        ))}
        <div style={{ display: 'flex', gap: 6, margin: '10px 0' }}>
          <input className="form-input" style={{ flex: 1, minWidth: 0 }} maxLength={60} placeholder="New vote head" value={name} onChange={e => setName(e.target.value)} />
          <button className="btn-secondary" disabled={name.trim().length < 2 || heads.length >= MAX_HEADS} onClick={add}>Add</button>
        </div>
        <button className="btn-primary" style={{ width: '100%' }} disabled={busy || !heads.length} onClick={save}>{busy ? 'Applying…' : 'Save priority'}</button>
        <p style={{ fontSize: 11, color: 'var(--text-3)', marginTop: 8 }}>Applies to future payments. Money already paid is not moved.</p>
      </div>
    </div>
  );
}
