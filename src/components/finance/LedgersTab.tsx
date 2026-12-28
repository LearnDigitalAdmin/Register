import { useEffect, useRef, useState } from 'react';
import { getLedgerExport, getTermDates, requestLedgerExport, saveTermDates, type LedgerFile, type LedgerPick } from '../../services/financeService';
import { LEDGER_PRICE_KES, ledgerPeriod, TERM_IDS, termsError, type LedgerKind, type TermId, type Terms } from '../../shared/feeBooks';
import { errMsg, today } from './util';

async function saveWorkbook(file: LedgerFile) {
  const XLSX = await import('xlsx');
  const book = XLSX.utils.book_new();
  for (const s of file.sheets ?? []) {
    const ws = XLSX.utils.aoa_to_sheet(s.rows);
    for (const [ref, cell] of Object.entries(ws)) {
      if (!ref.startsWith('!') && (cell as { t?: string }).t === 'n') { const c = cell as { v: number; z?: string }; c.z = Number.isInteger(c.v) ? '#,##0' : '#,##0.00'; }
    }
    const width = Math.max(...s.rows.map(r => r.length));
    ws['!cols'] = Array.from({ length: width }, (_, i) => ({ wch: Math.min(34, Math.max(12, ...s.rows.slice(s.name === 'Summary' ? 4 : 0).map(r => String(r[i] ?? '').length + 2))) }));
    XLSX.utils.book_append_sheet(book, ws, s.name);
  }
  XLSX.writeFile(book, file.fileName!);
}

/** Term dates (the school calendar) and paid ledger downloads. */
export default function LedgersTab({ schoolId, yearLabel, toast }: { schoolId: string; yearLabel: string; toast: (m: string) => void }) {
  const now = today();
  const [year, setYear] = useState(Number(yearLabel) || Number(now.slice(0, 4)));
  const [terms, setTerms] = useState<Partial<Terms>>({});
  const [kind, setKind] = useState<LedgerKind>('monthly');
  const [month, setMonth] = useState(Number(now.slice(5, 7)));
  const [term, setTerm] = useState<TermId>('T1');
  const [phone, setPhone] = useState('');
  const [needPay, setNeedPay] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => { setTerms({}); void getTermDates(schoolId, year).then(setTerms).catch(() => toast('Could not load term dates.')); }, [schoolId, year, toast]);
  useEffect(() => { setNeedPay(false); setMsg(''); }, [year, kind, month, term]);

  const calendarError = termsError(terms, year);
  let period = '', blocked = '';
  try { const p = ledgerPeriod(kind, year, { month, term }, terms); period = `${p.from} to ${p.to}`; if (p.from > now) blocked = 'This period has not started yet.'; }
  catch (e) { blocked = errMsg(e); }
  const pick: LedgerPick = { kind, year, month, term };

  const setDate = (t: TermId, k: 'start' | 'end', v: string) => setTerms(x => ({ ...x, [t]: { start: '', end: '', ...x[t], [k]: v } }));
  async function saveCalendar() {
    if (calendarError) return toast(calendarError);
    try { await saveTermDates(schoolId, year, terms as Terms); toast('Term dates saved.'); } catch (e) { toast(errMsg(e)); }
  }
  const finish = async (file: LedgerFile) => { await saveWorkbook(file); setNeedPay(false); setMsg('Downloaded. You can download this period again at no extra cost.'); };

  async function download() {
    setBusy(true); setMsg('');
    try {
      const file = await getLedgerExport(pick);
      if (file.paid) await finish(file); else { setNeedPay(true); setMsg(''); }
    } catch (e) { setMsg(errMsg(e)); }
    setBusy(false);
  }
  async function pay() {
    setBusy(true); setMsg('');
    try {
      const r = await requestLedgerExport({ ...pick, phone });
      if (!r.paid) setMsg(`${r.displayText}. Waiting for approval…`);
      for (let i = 0; i < 18 && alive.current; i++) {
        if (i || !r.paid) await new Promise(res => setTimeout(res, 5000));
        const file = await getLedgerExport(pick);
        if (file.paid) { await finish(file); setBusy(false); return; }
      }
      setMsg('Payment not confirmed yet. Once you have approved it, tap Download again.');
    } catch (e) { setMsg(errMsg(e)); }
    setBusy(false);
  }

  return (
    <>
      <div className="card">
        <div className="card-header"><div className="card-title">School calendar: term dates {year}</div></div>
        <div className="card-body">
          {TERM_IDS.map(t => (
            <div key={t} style={{ display: 'flex', gap: 6, alignItems: 'center', marginBottom: 6 }}>
              <b style={{ width: 56, fontSize: 12.5 }}>Term {t.slice(1)}</b>
              <input type="date" className="form-input" style={{ flex: 1, minWidth: 0 }} aria-label={`Term ${t.slice(1)} opens`} value={terms[t]?.start ?? ''} onChange={e => setDate(t, 'start', e.target.value)} />
              <input type="date" className="form-input" style={{ flex: 1, minWidth: 0 }} aria-label={`Term ${t.slice(1)} closes`} value={terms[t]?.end ?? ''} onChange={e => setDate(t, 'end', e.target.value)} />
            </div>
          ))}
          <button className="btn-secondary" style={{ width: '100%' }} onClick={saveCalendar}>Save term dates</button>
          <p style={{ fontSize: 11, color: 'var(--text-3)', marginTop: 8 }}>A term's ledger also covers the holiday that follows it, so the three terms add up to the year.</p>
        </div>
      </div>
      <div className="card">
        <div className="card-header"><div className="card-title">Download ledger (Excel)</div></div>
        <div className="card-body">
          <div style={{ display: 'flex', gap: 6, marginBottom: 8 }}>
            <select className="form-select" value={kind} onChange={e => setKind(e.target.value as LedgerKind)}>
              <option value="monthly">Monthly · KES 200</option><option value="termly">Termly · KES 500</option><option value="annual">Annual · KES 2,500</option>
            </select>
            <select className="form-select" value={year} onChange={e => setYear(Number(e.target.value))}>
              {[0, 1, 2].map(n => Number(now.slice(0, 4)) - n).map(y => <option key={y} value={y}>{y}</option>)}
            </select>
            {kind === 'monthly' && <select className="form-select" value={month} onChange={e => setMonth(Number(e.target.value))}>{Array.from({ length: 12 }, (_, i) => <option key={i} value={i + 1}>{new Date(2000, i, 1).toLocaleString('en-KE', { month: 'long' })}</option>)}</select>}
            {kind === 'termly' && <select className="form-select" value={term} onChange={e => setTerm(e.target.value as TermId)}>{TERM_IDS.map(t => <option key={t} value={t}>Term {t.slice(1)}</option>)}</select>}
          </div>
          <p style={{ fontSize: 12, color: blocked ? 'var(--red)' : 'var(--text-2)', marginBottom: 10 }}>{blocked || `Covers ${period}: cash book by vote head, vote head and class summaries, student balances.`}</p>
          {!needPay
            ? <button className="btn-primary" style={{ width: '100%' }} disabled={busy || !!blocked} onClick={download}>{busy ? 'Preparing…' : 'Download'}</button>
            : <>
              <input className="form-input" inputMode="tel" placeholder="M-PESA number, 07XX XXX XXX" value={phone} onChange={e => setPhone(e.target.value.replace(/[^\d+]/g, '').slice(0, 14))} style={{ marginBottom: 8 }} />
              <button className="btn-primary" style={{ width: '100%' }} disabled={busy || phone.length < 10} onClick={pay}>{busy ? 'Waiting…' : `Pay KES ${LEDGER_PRICE_KES[kind].toLocaleString('en-KE')} and download`}</button>
            </>}
          {msg && <p style={{ fontSize: 12, marginTop: 8 }}>{msg}</p>}
        </div>
      </div>
    </>
  );
}
