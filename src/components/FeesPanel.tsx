import { useCallback, useEffect, useMemo, useState } from 'react';
import { previewTable } from '../shared/feeMath';
import { levelOf, streamsOfLevel } from '../shared/classLevels';
import {
  Bank, FeeItem, FeePayment, FeeSettings, FeeStructure, StudentAccount, getFeeSettings, listAccounts, listFeeBanks, listPayments, listStructures,
  publishFees, saveFeeSettings, saveFeeStructure, saveSettlementAccount, saveStudentFeeOverride, requestSettlementOtp, checkSettlementStatus,
  Branding, adminRequestFeePayment, getBranding, getPaymentStatus, getStudentPhone, removeSchoolLogo, saveSchoolBranding, saveSchoolLogo, sendFeeStructureSms,
} from '../services/feesService';

const kes = (minor: number) => `KES ${(minor / 100).toLocaleString('en-KE', { minimumFractionDigits: minor % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
const toMinor = (v: string) => Math.round(Number(v.replace(/,/g, '')) * 100);
const errMsg = (e: unknown) => (e as { message?: string })?.message?.replace(/^.*?:\s*/, '') || 'Something went wrong. Please try again.';
type Tab = 'setup' | 'structure' | 'accounts' | 'payments';
type Preset = 'parent' | 'split' | 'school' | null;

export default function FeesPanel({ schoolId, classes, levels, yearLabel, toast }: { schoolId: string; classes: string[]; levels: string[]; yearLabel: string; toast: (m: string) => void }) {
  const [tab, setTab] = useState<Tab>('setup');
  const [settings, setSettings] = useState<FeeSettings>({});
  const [structures, setStructures] = useState<FeeStructure[]>([]);
  const [accounts, setAccounts] = useState<StudentAccount[]>([]);
  const [payments, setPayments] = useState<FeePayment[]>([]);
  const [loading, setLoading] = useState(true);

  const reload = useCallback(async () => {
    try {
      const [s, st, ac, pm] = await Promise.all([getFeeSettings(schoolId), listStructures(schoolId), listAccounts(schoolId), listPayments(schoolId)]);
      setSettings(s); setStructures(st); setAccounts(ac); setPayments(pm);
    } catch (e) { console.error(e); toast('Could not load fees. Please refresh.'); }
    setLoading(false);
  }, [schoolId, toast]);
  useEffect(() => { void reload(); }, [reload]);

  const ready = settings.parentSharePct !== undefined && settings.settlementView?.status === 'verified' && !((settings.settlementView.holdUntil ?? 0) > Date.now());

  if (loading) return <div className="spinner" style={{ margin: '40px auto' }} />;
  return (
    <div>
      <div className="notice" style={{ marginBottom: 12, borderLeft: `3px solid ${ready ? 'var(--mint)' : 'var(--gold)'}` }}>
        {ready ? <>Fee collection is <b>ON</b>. Parents pay with the school code <b>SY-{settings.payCode}</b>.</>
          : <>Fee collection is <b>OFF</b>. Finish Setup: {settings.parentSharePct === undefined ? 'choose who pays the transaction cost; ' : ''}{!settings.settlementView ? 'add the school payout account; ' : settings.settlementView.status !== 'verified' ? 'wait for Paystack to verify the payout account; ' : 'the security hold is still running; '}then publish fees.</>}
      </div>
      <div style={{ display: 'flex', gap: 6, overflowX: 'auto', marginBottom: 12 }}>
        {(['setup', 'structure', 'accounts', 'payments'] as Tab[]).map(t => (
          <button key={t} className="tab-btn" style={tab === t ? { background: 'var(--ink)', color: '#fff' } : undefined} onClick={() => setTab(t)}>
            {{ setup: 'Setup', structure: 'Fee structure', accounts: 'Accounts', payments: 'Payments' }[t]}
          </button>
        ))}
      </div>
      {tab === 'setup' && <SetupTab schoolId={schoolId} settings={settings} onSaved={reload} toast={toast} />}
      {tab === 'structure' && <StructureTab classes={classes} levels={levels} yearLabel={yearLabel} structures={structures} onChanged={reload} toast={toast} />}
      {tab === 'accounts' && <AccountsTab accounts={accounts} structures={structures} levels={levels} yearLabel={yearLabel} onChanged={reload} toast={toast} />}
      {tab === 'payments' && <PaymentsTab payments={payments} accounts={accounts} />}
    </div>
  );
}

// ───────────────────────────────────────────────────────────────────────── Setup
function SetupTab({ schoolId, settings, onSaved, toast }: { schoolId: string; settings: FeeSettings; onSaved: () => Promise<void>; toast: (m: string) => void }) {
  const existing = settings.parentSharePct;
  const [preset, setPreset] = useState<Preset>(existing === undefined ? null : existing === 100 ? 'parent' : existing === 0 ? 'school' : 'split');
  const [pct, setPct] = useState<string>(existing !== undefined && existing > 0 && existing < 100 ? String(existing) : '');
  const [sample, setSample] = useState('10000');
  const [busy, setBusy] = useState(false);
  const share = preset === 'parent' ? 100 : preset === 'school' ? 0 : preset === 'split' && /^\d{1,2}$/.test(pct) && +pct >= 1 && +pct <= 99 ? +pct : null;
  const rows = useMemo(() => {
    const f = toMinor(sample);
    if (!Number.isFinite(f) || f < 100 || f > 1_000_000_000) return [];
    try { return previewTable(f, preset === 'split' ? share : null); } catch { return []; }
  }, [sample, share, preset]);

  async function save() {
    if (share === null) return toast('Choose who pays, and enter the split percentage.');
    setBusy(true);
    try { await saveFeeSettings({ parentSharePct: share }); toast('Saved.'); await onSaved(); } catch (e) { toast(errMsg(e)); }
    setBusy(false);
  }
  return (
    <>
      <div className="card" style={{ marginBottom: 12 }}>
        <div className="card-header"><div className="card-title">Who pays the transaction cost?</div></div>
        <div className="card-body">
          <p style={{ fontSize: 12, color: 'var(--text-2)', marginBottom: 10 }}>Paystack takes 1.5% of everything the parent pays, and Samuhia charges 0.25% (max KES 200). You decide who carries that cost. Pick one:</p>
          {([['parent', 'Parent pays all', 'The school receives the full fee.'], ['split', 'Split (recommended)', 'You choose what share the parent pays.'], ['school', 'School pays all', 'Parents pay exactly the fee; the cost comes out of what the school receives.']] as const).map(([id, t, d]) => (
            <label key={id} style={{ display: 'flex', gap: 10, padding: '10px 12px', border: `1px solid ${preset === id ? 'var(--mint)' : 'var(--border)'}`, borderRadius: 10, marginBottom: 8, cursor: 'pointer' }}>
              <input type="radio" name="costshare" checked={preset === id} onChange={() => setPreset(id)} style={{ marginTop: 3 }} />
              <span><b style={{ fontSize: 13 }}>{t}</b><br /><span style={{ fontSize: 11.5, color: 'var(--text-2)' }}>{d}</span></span>
            </label>
          ))}
          {preset === 'split' && (
            <div className="form-group">
              <label className="form-label">Parent pays this % of the cost (1-99)</label>
              <input className="form-input" inputMode="numeric" value={pct} onChange={e => setPct(e.target.value.replace(/\D/g, '').slice(0, 2))} placeholder="e.g. 50" />
              <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>{[25, 50, 75].map(n => <button key={n} type="button" className="chip" onClick={() => setPct(String(n))}>{n}%</button>)}</div>
            </div>
          )}
          <div className="form-group">
            <label className="form-label">Try a sample fee (KES)</label>
            <input className="form-input" inputMode="decimal" value={sample} onChange={e => setSample(e.target.value.replace(/[^\d.,]/g, ''))} />
          </div>
          {rows.length > 0 && (
            <div className="table-wrap" style={{ marginBottom: 12 }}>
              <table style={{ minWidth: 0 }}>
                <thead><tr><th>Option</th><th>Parent pays</th><th>School receives</th></tr></thead>
                <tbody>{rows.map(r => (
                  <tr key={r.label} style={r.quote.parentSharePct === share ? { background: 'rgba(0,200,150,.08)' } : undefined}>
                    <td>{r.label}</td><td>{kes(r.quote.chargeMinor)}</td><td><b>{kes(r.quote.schoolNetMinor)}</b></td>
                  </tr>))}</tbody>
              </table>
            </div>
          )}
          <button className="btn-primary" disabled={busy || share === null} onClick={save} style={{ width: '100%' }}>{busy ? 'Saving…' : 'Save choice'}</button>
          <p style={{ fontSize: 11, color: 'var(--text-3)', marginTop: 8 }}>Changing this only affects future payments.</p>
        </div>
      </div>
      <SettlementCard settings={settings} onSaved={onSaved} toast={toast} />
      <BrandingCard schoolId={schoolId} toast={toast} />
    </>
  );
}

function SettlementCard({ settings, onSaved, toast }: { settings: FeeSettings; onSaved: () => Promise<void>; toast: (m: string) => void }) {
  const v = settings.settlementView;
  const [banks, setBanks] = useState<Bank[] | null>(null);
  const [open, setOpen] = useState(!v);
  const [bank, setBank] = useState(''); const [num, setNum] = useState(''); const [name, setName] = useState('');
  const [sentTo, setSentTo] = useState(''); const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open && !banks) listFeeBanks({}).then(r => setBanks(r.banks)).catch(e => toast(errMsg(e))); }, [open, banks, toast]);

  const isTill = bank === 'MPTILL';
  const valid = !!bank && num.length >= (isTill ? 5 : 4) && name.trim().length >= 3;
  const details = { bankCode: bank, accountNumber: num, accountName: name.trim() };
  // A code only works for the details it was sent for, so editing any field starts again.
  const edit = (set: (s: string) => void) => (value: string) => { set(value); setSentTo(''); setCode(''); };
  const close = () => { setOpen(false); setSentTo(''); setCode(''); setNum(''); };

  async function run(step: () => Promise<void>) {
    setBusy(true);
    try { await step(); } catch (e) { toast(errMsg(e)); }
    setBusy(false);
  }
  const send = () => run(async () => { const r = await requestSettlementOtp(details); setSentTo(r.sentTo); setCode(''); toast('Code sent.'); });
  const confirm = () => run(async () => { await saveSettlementAccount({ ...details, code }); close(); toast('Saved. Waiting for Paystack verification.'); await onSaved(); });
  const check = () => run(async () => {
    const r = await checkSettlementStatus({});
    toast(r.status === 'verified' ? 'Account verified.' : 'Not verified yet. We keep checking automatically.');
    await onSaved();
  });

  return (
    <div className="card">
      <div className="card-header"><div className="card-title">School payout account</div>
        {v && <span className={`tag ${v.status === 'verified' ? 'tag-mint' : v.status === 'rejected' ? 'tag-red' : 'tag-gold'}`}>{v.status === 'verified' ? 'Verified' : v.status === 'rejected' ? 'Rejected' : 'Awaiting verification'}</span>}
      </div>
      <div className="card-body">
        {v && !open && (<>
          <p style={{ fontSize: 13 }}><b>{v.accountName}</b><br />Account ending {v.accountLast4}</p>
          {v.status === 'pending' && <p style={{ fontSize: 12, color: 'var(--text-2)', marginTop: 6 }}>Samuhia verifies the account with Paystack. Fee payments switch on automatically and you get an SMS.</p>}
          <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
            {v.status === 'pending' && <button className="btn-primary" disabled={busy} onClick={check}>{busy ? 'Checking…' : 'Check now'}</button>}
            <button className="btn-secondary" onClick={() => setOpen(true)}>Change account</button>
          </div>
        </>)}
        {open && (<>
          <p style={{ fontSize: 12, color: 'var(--text-2)', marginBottom: 10 }}>Fees are paid straight into this account. Use the school's own bank account or M-PESA Till. We confirm changes with a code sent to the school admin's phone, and collection pauses until the new account is verified.</p>
          <div className="form-group"><label className="form-label">Bank or M-PESA Till</label>
            <select className="form-select" value={bank} onChange={e => edit(setBank)(e.target.value)}>
              <option value="">{banks ? 'Choose…' : 'Loading…'}</option>{banks?.map(b => <option key={b.code} value={b.code}>{b.name}</option>)}
            </select></div>
          <div className="form-group"><label className="form-label">{isTill ? 'Till number' : 'Account number'}</label><input className="form-input" inputMode="numeric" value={num} onChange={e => edit(setNum)(e.target.value.replace(/\D/g, '').slice(0, isTill ? 8 : 20))} /></div>
          <div className="form-group"><label className="form-label">Account name (as registered)</label><input className="form-input" value={name} maxLength={80} onChange={e => edit(setName)(e.target.value)} placeholder="e.g. Greenfield Primary School" /></div>
          {sentTo && (
            <div className="form-group"><label className="form-label">6-digit code sent to {sentTo}</label>
              <input className="form-input" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={e => setCode(e.target.value.replace(/\D/g, ''))} />
              <button type="button" onClick={send} disabled={busy} style={{ marginTop: 6, background: 'none', border: 0, color: 'var(--mint)', cursor: 'pointer' }}>Send a new code</button>
            </div>
          )}
          <div style={{ display: 'flex', gap: 8 }}>
            {v && <button className="btn-secondary" style={{ flex: 1 }} onClick={close}>Cancel</button>}
            <button className="btn-primary" style={{ flex: 2 }} disabled={busy || !valid || (!!sentTo && code.length !== 6)} onClick={sentTo ? confirm : send}>{busy ? 'Please wait…' : sentTo ? 'Confirm and save' : 'Send code to admin phone'}</button>
          </div>
        </>)}
      </div>
    </div>
  );
}

// ───────────────────────────────────────────────────────────────────────── Structure
function StructureTab({ classes, levels, yearLabel, structures, onChanged, toast }: { classes: string[]; levels: string[]; yearLabel: string; structures: FeeStructure[]; onChanged: () => Promise<void>; toast: (m: string) => void }) {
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
  const [term, setTerm] = useState('T1'); const [cls, setCls] = useState(options[0]?.value ?? classes[0] ?? '');
  const termKey = `${yearLabel}_${term}`;
  const existing = structures.find(s => s.termKey === termKey && s.classCode === cls);
  const [rows, setRows] = useState<{ id?: string; name: string; amount: string }[]>([{ name: '', amount: '' }]);
  const [due, setDue] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setRows(existing ? existing.items.map(i => ({ id: i.id, name: i.name, amount: String(i.amountMinor / 100) })) : [{ name: 'Tuition', amount: '' }]);
    setDue(existing ? new Date(existing.dueAt + 3 * 3_600_000).toISOString().slice(0, 10) : '');
  }, [existing, termKey, cls]);
  const items = (): FeeItem[] => rows.filter(r => r.name.trim() || r.amount).map((r, i) => ({ id: r.id ?? `i${i + 1}`, name: r.name.trim(), amountMinor: toMinor(r.amount || '0') }));
  async function save(thenPublish: boolean) {
    setBusy(true);
    try {
      await saveFeeStructure({ termKey, classCode: cls, items: items(), dueDate: due });
      if (thenPublish) { const r = await publishFees({ termKey, classCode: cls }); toast(`Published to ${r.students} student${r.students === 1 ? '' : 's'}.`); } else toast('Saved. Publish to apply it to students.');
      await onChanged();
    } catch (e) { toast(errMsg(e)); }
    setBusy(false);
  }
  async function sms() {
    if (!window.confirm(`Text the fee structure link to every parent in ${cls}? This uses 3 message tokens per SMS segment, per parent.`)) return;
    setBusy(true);
    try { const r = await sendFeeStructureSms({ termKey, classCode: cls }); toast(`Sent to ${r.recipients} parent${r.recipients === 1 ? '' : 's'} (${r.tokens} tokens).`); } catch (e) { toast(errMsg(e)); }
    setBusy(false);
  }
  async function publishAll() {
    setBusy(true);
    try { const r = await publishFees({ termKey }); toast(`Published ${r.classes} class${r.classes === 1 ? '' : 'es'} to ${r.students} students.`); await onChanged(); } catch (e) { toast(errMsg(e)); }
    setBusy(false);
  }
  const total = items().reduce((n, i) => n + (Number.isFinite(i.amountMinor) ? i.amountMinor : 0), 0);
  return (
    <div className="card">
      <div className="card-header"><div className="card-title">Fees for {yearLabel}</div>{existing?.publishedAt && <span className="tag tag-mint">Published</span>}</div>
      <div className="card-body">
        <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
          <select className="form-select" value={term} onChange={e => setTerm(e.target.value)} style={{ flex: 1 }}>{['T1', 'T2', 'T3'].map(t => <option key={t} value={t}>Term {t.slice(1)}</option>)}</select>
          <select className="form-select" value={cls} onChange={e => setCls(e.target.value)} style={{ flex: 2 }}>{options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
        </div>
        {levels.includes(cls) && streamsOfLevel(cls, classes, levels).length > 0 && <p style={{ fontSize: 11.5, color: 'var(--text-2)', marginBottom: 8 }}>This applies to every stream of {cls}. Save a different structure for one stream to give it its own fees.</p>}
        {rows.map((r, i) => (
          <div key={i} style={{ display: 'flex', gap: 6, marginBottom: 8 }}>
            <input className="form-input" style={{ flex: 2 }} placeholder="Item (e.g. Tuition)" maxLength={60} value={r.name} onChange={e => setRows(rs => rs.map((x, j) => j === i ? { ...x, name: e.target.value } : x))} />
            <input className="form-input" style={{ flex: 1, minWidth: 0 }} inputMode="decimal" placeholder="KES" value={r.amount} onChange={e => setRows(rs => rs.map((x, j) => j === i ? { ...x, amount: e.target.value.replace(/[^\d.]/g, '') } : x))} />
            <button className="btn-secondary btn-xs" aria-label="Remove item" onClick={() => setRows(rs => rs.length > 1 ? rs.filter((_, j) => j !== i) : rs)}>✕</button>
          </div>
        ))}
        <button className="chip" onClick={() => setRows(rs => rs.length < 30 ? [...rs, { name: '', amount: '' }] : rs)}>+ Add item</button>
        <div className="form-group" style={{ marginTop: 14 }}><label className="form-label">Due date</label><input className="form-input" type="date" value={due} onChange={e => setDue(e.target.value)} /></div>
        <p style={{ fontSize: 13, margin: '4px 0 12px' }}>Total per student: <b>{kes(total)}</b></p>
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="btn-secondary" style={{ flex: 1 }} disabled={busy || !cls || !due} onClick={() => save(false)}>Save</button>
          <button className="btn-primary" style={{ flex: 2 }} disabled={busy || !cls || !due} onClick={() => save(true)}>{busy ? 'Working…' : 'Save and publish'}</button>
        </div>
        <button className="chip" style={{ marginTop: 10 }} disabled={busy} onClick={publishAll}>Publish every saved class for Term {term.slice(1)}</button>
        {existing && <button className="chip" style={{ marginTop: 10, marginLeft: 6 }} disabled={busy} onClick={sms}>Text this structure to parents</button>}
        <p style={{ fontSize: 11, color: 'var(--text-3)', marginTop: 8 }}>Once published, a structure stays live: later edits reach every student in the class, and students who join the class get their fees automatically. Money a parent has paid is never removed.</p>
      </div>
    </div>
  );
}

// ───────────────────────────────────────────────────────────────────────── Accounts
function AccountsTab({ accounts, structures, levels, yearLabel, onChanged, toast }: { accounts: StudentAccount[]; structures: FeeStructure[]; levels: string[]; yearLabel: string; onChanged: () => Promise<void>; toast: (m: string) => void }) {
  const [q, setQ] = useState(''); const [open, setOpen] = useState<StudentAccount | null>(null);
  const list = useMemo(() => {
    const t = q.trim().toLowerCase();
    return accounts.filter(a => !t || a.studentName.toLowerCase().includes(t) || a.admissionNo.toLowerCase().includes(t) || a.classCode.toLowerCase().includes(t)).sort((a, b) => b.owedMinor - a.owedMinor).slice(0, 300);
  }, [accounts, q]);
  const totalOwed = accounts.reduce((n, a) => n + a.owedMinor, 0), totalPaid = accounts.reduce((n, a) => n + (a.paidMinor ?? 0), 0);
  useEffect(() => { if (open) setOpen(accounts.find(a => a.id === open.id) ?? null); }, [accounts]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <>
      <div className="stats-grid"><div className="stat-card"><div className="stat-label">Collected</div><div className="stat-value" style={{ fontSize: 18 }}>{kes(totalPaid)}</div></div><div className="stat-card"><div className="stat-label">Still owed</div><div className="stat-value" style={{ fontSize: 18, color: 'var(--red)' }}>{kes(totalOwed)}</div></div></div>
      <input className="form-input" placeholder="Search name, admission no. or class" value={q} onChange={e => setQ(e.target.value)} style={{ marginBottom: 10 }} />
      <div className="card">
        {list.length === 0 && <div className="card-body" style={{ fontSize: 13, color: 'var(--text-2)' }}>No fee accounts yet. Save and publish a fee structure first.</div>}
        {list.map(a => (
          <div key={a.id} className="row-item" onClick={() => setOpen(a)} style={{ display: 'flex', justifyContent: 'space-between', gap: 10, padding: '10px 12px', borderBottom: '1px solid var(--border)', cursor: 'pointer' }}>
            <div style={{ minWidth: 0 }}><b style={{ fontSize: 13 }}>{a.studentName}</b><div style={{ fontSize: 11, color: 'var(--text-3)' }}>{a.admissionNo} · {a.classCode}</div></div>
            <span className={`tag ${a.owedMinor > 0 ? 'tag-gold' : 'tag-mint'}`} style={{ whiteSpace: 'nowrap', alignSelf: 'center' }}>{a.owedMinor > 0 ? kes(a.owedMinor) : 'Paid up'}</span>
          </div>
        ))}
      </div>
      {open && <AccountModal account={open} structures={structures} levels={levels} yearLabel={yearLabel} onClose={() => setOpen(null)} onChanged={onChanged} toast={toast} />}
    </>
  );
}

function AccountModal({ account, structures, levels, yearLabel, onClose, onChanged, toast }: { account: StudentAccount; structures: FeeStructure[]; levels: string[]; yearLabel: string; onClose: () => void; onChanged: () => Promise<void>; toast: (m: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [term, setTerm] = useState('T1');
  const [edit, setEdit] = useState<{ itemId: string; amount: string } | null>(null);
  const [custom, setCustom] = useState({ name: '', amount: '', due: '' });
  const termKey = `${yearLabel}_${term}`;
  const lv = levelOf(account.classCode, levels);
  const structure = structures.find(s => s.termKey === termKey && s.classCode === account.classCode) ?? (lv ? structures.find(s => s.termKey === termKey && s.classCode === lv) : undefined);
  const [payPhone, setPayPhone] = useState(''); const [payAmt, setPayAmt] = useState(''); const [payMsg, setPayMsg] = useState('');
  useEffect(() => { void getStudentPhone(account.studentId).then(setPayPhone).catch(() => undefined); }, [account.studentId]);
  async function requestPayment() {
    setBusy(true); setPayMsg('');
    try {
      const r = await adminRequestFeePayment({ studentId: account.studentId, payPhone, ...(payAmt ? { amountMinor: toMinor(payAmt) } : {}) });
      setPayMsg(`${r.displayText}. Waiting for the parent to approve…`);
      for (let i = 0; i < 22; i++) {
        await new Promise(res => setTimeout(res, 4000));
        const st = await getPaymentStatus(r.reference);
        if (st.status === 'success') { setPayMsg(`Paid. Receipt ${st.receiptNo ?? ''} sent to the parent.`); await onChanged(); setBusy(false); return; }
        if (st.status === 'failed' || st.status === 'rejected_amount') { setPayMsg('The payment was not completed.'); setBusy(false); return; }
      }
      setPayMsg('Still waiting. It will show under Payments once the parent approves.');
    } catch (e) { setPayMsg(errMsg(e)); }
    setBusy(false);
  }
  const run = async (fn: () => Promise<unknown>, ok: string) => { setBusy(true); try { await fn(); toast(ok); await onChanged(); } catch (e) { toast(errMsg(e)); } setBusy(false); };
  const charges = Object.entries(account.charges ?? {}).sort((a, b) => a[1].dueAt - b[1].dueAt);
  return (
    <div className="modal-overlay open" onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal" style={{ maxHeight: '90vh', overflowY: 'auto' }}>
        <div className="modal-header"><div className="modal-title">{account.studentName}</div><button className="modal-close" onClick={onClose} aria-label="Close">✕</button></div>
        <p style={{ fontSize: 12, color: 'var(--text-2)', marginBottom: 10 }}>{account.admissionNo} · {account.classCode} · Owed <b>{kes(account.owedMinor)}</b>{account.creditMinor > 0 && <> · Credit <b>{kes(account.creditMinor)}</b></>}</p>
        {charges.length === 0 && <p style={{ fontSize: 13 }}>No charges yet.</p>}
        {charges.map(([id, c]) => (
          <div key={id} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, padding: '8px 0', borderBottom: '1px solid var(--border)', fontSize: 12.5 }}>
            <span style={{ minWidth: 0 }}>{c.name}<br /><span style={{ color: 'var(--text-3)', fontSize: 11 }}>{c.termKey.split('_')[1]} · due {new Date(c.dueAt).toLocaleDateString('en-KE')}{c.source === 'student' ? ' · adjusted' : ''}</span></span>
            <span style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>{kes(c.amountMinor)}<br /><span style={{ fontSize: 11, color: c.balanceMinor > 0 ? 'var(--red)' : 'var(--mint-d)' }}>{c.balanceMinor > 0 ? `owes ${kes(c.balanceMinor)}` : 'paid'}</span></span>
          </div>
        ))}
        {account.owedMinor > 0 && (
          <div className="form-group" style={{ marginTop: 16, padding: 12, border: '1px solid var(--border)', borderRadius: 10 }}>
            <label className="form-label">Ask the parent to pay now (M-PESA prompt)</label>
            <div style={{ display: 'flex', gap: 6 }}>
              <input className="form-input" style={{ flex: 1, minWidth: 0 }} inputMode="tel" placeholder="07XX XXX XXX" value={payPhone} onChange={e => setPayPhone(e.target.value.replace(/[^\d+]/g, '').slice(0, 14))} />
              <input className="form-input" style={{ flex: 1, minWidth: 0 }} inputMode="decimal" placeholder={`KES (blank = ${kes(account.owedMinor)})`} value={payAmt} onChange={e => setPayAmt(e.target.value.replace(/[^\d.]/g, ''))} />
            </div>
            <button className="btn-primary" style={{ marginTop: 8, width: '100%' }} disabled={busy || payPhone.length < 10} onClick={requestPayment}>{busy && payMsg ? 'Waiting…' : 'Send payment request'}</button>
            {payMsg && <p style={{ fontSize: 12, marginTop: 8 }}>{payMsg}</p>}
          </div>
        )}
        <div className="form-group" style={{ marginTop: 16 }}>
          <label className="form-label">Adjust a class fee for this student</label>
          <select className="form-select" value={term} onChange={e => setTerm(e.target.value)} style={{ marginBottom: 8 }}>{['T1', 'T2', 'T3'].map(t => <option key={t} value={t}>Term {t.slice(1)}</option>)}</select>
          {!structure && <p style={{ fontSize: 12, color: 'var(--text-3)' }}>No saved fee structure for this class and term.</p>}
          {structure?.items.map(it => (
            <div key={it.id} style={{ display: 'flex', gap: 6, alignItems: 'center', marginBottom: 6, fontSize: 12.5 }}>
              <span style={{ flex: 1 }}>{it.name} ({kes(it.amountMinor)})</span>
              {edit?.itemId === it.id
                ? <><input className="form-input" style={{ width: 90 }} inputMode="decimal" placeholder="KES" value={edit.amount} onChange={e => setEdit({ itemId: it.id, amount: e.target.value.replace(/[^\d.]/g, '') })} />
                  <button className="btn-primary btn-xs" disabled={busy || edit.amount === ''} onClick={() => run(() => saveStudentFeeOverride({ action: 'adjust', termKey, studentId: account.studentId, itemId: it.id, amountMinor: toMinor(edit.amount) }), 'Updated.').then(() => setEdit(null))}>Set</button></>
                : <><button className="btn-secondary btn-xs" onClick={() => setEdit({ itemId: it.id, amount: '' })}>Change</button>
                  <button className="btn-secondary btn-xs" disabled={busy} onClick={() => run(() => saveStudentFeeOverride({ action: 'adjust', termKey, studentId: account.studentId, itemId: it.id, amountMinor: 0 }), 'Waived.')}>Waive</button>
                  <button className="btn-secondary btn-xs" disabled={busy} onClick={() => run(() => saveStudentFeeOverride({ action: 'clear', termKey, studentId: account.studentId, itemId: it.id }), 'Back to class fee.')}>Reset</button></>}
            </div>
          ))}
        </div>
        <div className="form-group">
          <label className="form-label">Add an extra charge (Term {term.slice(1)})</label>
          <input className="form-input" placeholder="What for (e.g. Trip)" maxLength={60} value={custom.name} onChange={e => setCustom({ ...custom, name: e.target.value })} style={{ marginBottom: 6 }} />
          <div style={{ display: 'flex', gap: 6 }}>
            <input className="form-input" style={{ flex: 1, minWidth: 0 }} inputMode="decimal" placeholder="KES" value={custom.amount} onChange={e => setCustom({ ...custom, amount: e.target.value.replace(/[^\d.]/g, '') })} />
            <input className="form-input" style={{ flex: 1, minWidth: 0 }} type="date" value={custom.due} onChange={e => setCustom({ ...custom, due: e.target.value })} />
          </div>
          <button className="btn-primary" style={{ marginTop: 8, width: '100%' }} disabled={busy || custom.name.trim().length < 2 || !custom.amount || !custom.due}
            onClick={() => run(() => saveStudentFeeOverride({ action: 'custom_add', termKey, studentId: account.studentId, name: custom.name.trim(), amountMinor: toMinor(custom.amount), dueDate: custom.due }), 'Charge added.').then(() => setCustom({ name: '', amount: '', due: '' }))}>Add charge</button>
        </div>
      </div>
    </div>
  );
}

// ───────────────────────────────────────────────────────────────────────── Payments
function PaymentsTab({ payments, accounts }: { payments: FeePayment[]; accounts: StudentAccount[] }) {
  const byStudent = useMemo(() => new Map(accounts.map(a => [a.studentId, a])), [accounts]);
  const tag = (s: string) => (s === 'success' ? 'tag-mint' : s === 'pending' || s === 'initiating' ? 'tag-gold' : 'tag-red');
  return (
    <div className="card">
      {payments.length === 0 && <div className="card-body" style={{ fontSize: 13, color: 'var(--text-2)' }}>No payments yet.</div>}
      {payments.map(p => (
        <div key={p.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 10, padding: '10px 12px', borderBottom: '1px solid var(--border)' }}>
          <div style={{ minWidth: 0 }}><b style={{ fontSize: 13 }}>{byStudent.get(p.studentId)?.studentName ?? 'Student'}</b>
            <div style={{ fontSize: 11, color: 'var(--text-3)' }}>{new Date(p.createdAt).toLocaleString('en-KE', { dateStyle: 'medium', timeStyle: 'short' })}{p.receiptNo ? ` · ${p.receiptNo}` : ''}</div></div>
          <div style={{ textAlign: 'right' }}><b style={{ fontSize: 13 }}>{kes(p.feeMinor)}</b><br /><span className={`tag ${tag(p.status)}`}>{p.status === 'success' ? 'Paid' : p.status === 'rejected_amount' ? 'Needs review' : p.status}</span></div>
        </div>
      ))}
    </div>
  );
}

// ───────────────────────────────────────────────────────────────────────── Branding (white label)
function BrandingCard({ schoolId, toast }: { schoolId: string; toast: (m: string) => void }) {
  const [b, setB] = useState<Required<Omit<Branding, 'hasLogo'>>>({ displayName: '', tagline: '', address: '', phone: '', email: '', accent: '#00a07a', footerNote: '' });
  const [hasLogo, setHasLogo] = useState(false); const [preview, setPreview] = useState(''); const [busy, setBusy] = useState(false);
  useEffect(() => { void getBranding(schoolId).then(x => { setB(v => ({ ...v, ...Object.fromEntries(Object.entries(x).filter(([, val]) => typeof val === 'string')) })); setHasLogo(!!x.hasLogo); }).catch(() => undefined); }, [schoolId]);
  const set = (k: keyof typeof b) => (e: { target: { value: string } }) => setB({ ...b, [k]: e.target.value });
  async function save() { setBusy(true); try { await saveSchoolBranding(b); toast('Saved.'); } catch (e) { toast(errMsg(e)); } setBusy(false); }
  function pick(file: File | undefined) {
    if (!file) return;
    if (file.size > 500 * 1024) return toast('That logo is larger than 500 KB. Please use a smaller image.');
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) return toast('Use a PNG, JPG or WebP image.');
    const r = new FileReader();
    r.onload = async () => {
      const url = String(r.result); setBusy(true);
      try { await saveSchoolLogo({ base64: url.slice(url.indexOf(',') + 1) }); setPreview(url); setHasLogo(true); toast('Logo saved.'); } catch (e) { toast(errMsg(e)); }
      setBusy(false);
    };
    r.readAsDataURL(file);
  }
  const initials = (b.displayName || 'S').split(/\s+/).filter(w => /^[A-Za-z]/.test(w)).slice(0, 2).map(w => w[0].toUpperCase()).join('') || 'S';
  return (
    <div className="card" style={{ marginTop: 12 }}>
      <div className="card-header"><div className="card-title">Receipts and documents (your branding)</div></div>
      <div className="card-body">
        <p style={{ fontSize: 12, color: 'var(--text-2)', marginBottom: 10 }}>Receipts and fee structures carry your school's name and colours. Upload a clean logo (PNG, JPG or WebP, up to 500 KB). Without one, we design the header from your details and colour.</p>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: 12, borderBottom: `3px solid ${b.accent}`, marginBottom: 12 }}>
          {preview ? <img src={preview} alt="" style={{ maxHeight: 48, maxWidth: 140 }} /> : hasLogo ? <span className="tag tag-mint">Logo uploaded</span> : <div style={{ width: 44, height: 44, borderRadius: '50%', background: b.accent, color: '#fff', display: 'grid', placeItems: 'center', fontWeight: 700 }}>{initials}</div>}
          <div style={{ minWidth: 0 }}><b style={{ fontSize: 14 }}>{b.displayName || 'Your school name'}</b><div style={{ fontSize: 11, color: 'var(--text-3)' }}>{b.tagline || b.address || 'Preview'}</div></div>
        </div>
        <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
          <label className="btn-secondary" style={{ cursor: 'pointer', flex: 1, textAlign: 'center' }}>{hasLogo ? 'Replace logo' : 'Upload logo'}<input type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={e => { pick(e.target.files?.[0]); e.target.value = ''; }} /></label>
          {hasLogo && <button className="btn-secondary" disabled={busy} onClick={async () => { setBusy(true); try { await removeSchoolLogo({}); setHasLogo(false); setPreview(''); } catch (e) { toast(errMsg(e)); } setBusy(false); }}>Remove</button>}
        </div>
        <div className="form-group"><label className="form-label">Name on documents</label><input className="form-input" maxLength={80} value={b.displayName} onChange={set('displayName')} /></div>
        <div className="form-group"><label className="form-label">Tagline (optional)</label><input className="form-input" maxLength={100} value={b.tagline} onChange={set('tagline')} /></div>
        <div className="form-group"><label className="form-label">Address</label><input className="form-input" maxLength={120} value={b.address} onChange={set('address')} /></div>
        <div style={{ display: 'flex', gap: 8 }}>
          <div className="form-group" style={{ flex: 1 }}><label className="form-label">Phone</label><input className="form-input" maxLength={30} value={b.phone} onChange={set('phone')} /></div>
          <div className="form-group" style={{ flex: 1 }}><label className="form-label">Email</label><input className="form-input" maxLength={80} value={b.email} onChange={set('email')} /></div>
        </div>
        <div className="form-group"><label className="form-label">Colour</label><input type="color" value={b.accent} onChange={set('accent')} style={{ width: 64, height: 36, border: 0, background: 'none' }} /></div>
        <div className="form-group"><label className="form-label">Footer note (optional)</label><input className="form-input" maxLength={160} value={b.footerNote} onChange={set('footerNote')} placeholder="e.g. Fees are non-refundable." /></div>
        <button className="btn-primary" style={{ width: '100%' }} disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save branding'}</button>
        <p style={{ fontSize: 11, color: 'var(--text-3)', marginTop: 8 }}>Every document ends with the Shule Yangu and Samuhia footer.</p>
      </div>
    </div>
  );
}
