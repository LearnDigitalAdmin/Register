import StructureTab from './fees/StructureTab';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { previewTable } from '../shared/feeMath';
import { levelOf } from '../shared/classLevels';
import {
  Bank, FeePayment, FeeSettings, FeeStructure, StudentAccount, getFeeSettings, listAccounts, listFeeBanks, listPayments, listStructures,
  saveFeeSettings, saveSettlementAccount, saveStudentFeeOverride, requestSettlementOtp, checkSettlementStatus,
  Branding, adminRequestFeePayment, getBranding, getPaymentStatus, getStudentPhone, removeSchoolLogo, createSigningLink, saveSchoolBranding, saveSchoolLogo,
} from '../services/feesService';
import { getFeePolicy, listBursars, type StaffMember } from '../services/financeService';
import { EMPTY_POLICY, type FeePolicy } from '../shared/feeBooks';
import ActivityTab from './finance/ActivityTab';
import BursarsTab from './finance/BursarsTab';
import LedgersTab from './finance/LedgersTab';
import PaymentRow from './finance/PaymentRow';
import PriorityTab from './finance/PriorityTab';
import ReportsTab from './finance/ReportsTab';
import AccountsTab from './finance/AccountsTab';
import './finance/finance.css';
import type { Viewer } from './finance/util';

const kes = (minor: number) => `KES ${(minor / 100).toLocaleString('en-KE', { minimumFractionDigits: minor % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
const toMinor = (v: string) => Math.round(Number(v.replace(/,/g, '')) * 100);
const errMsg = (e: unknown) => (e as { message?: string })?.message?.replace(/^.*?:\s*/, '') || 'Something went wrong. Please try again.';
export type FeesTab = 'setup' | 'structure' | 'priority' | 'accounts' | 'payments' | 'reports' | 'ledgers' | 'bursars' | 'activity';
const TAB_LABEL: Record<FeesTab, string> = { setup: 'Setup', structure: 'Fee structure', priority: 'Priority', accounts: 'Accounts', payments: 'Payments', reports: 'Reports', ledgers: 'Ledgers', bursars: 'Bursars', activity: 'Activity' };
type Preset = 'parent' | 'split' | 'school' | null;

export default function FeesPanel({ schoolId, viewer, classes, levels, yearLabel, toast, section, onSection, openStudent, onStudents }: {
  schoolId: string; viewer: Viewer; classes: string[]; levels: string[]; yearLabel: string; toast: (m: string) => void;
  /** Set when the surrounding page has its own menu (the bursar workspace): the tab row is then not drawn. */
  section?: FeesTab; onSection?: (t: FeesTab) => void;
  /** Opens this student's account; `n` changes on each request so the same student can be reopened. */
  openStudent?: { id: string; n: number }; onStudents?: (list: { id: string; name: string; admissionNo: string }[]) => void;
}) {
  const isAdmin = viewer.role === 'schoolAdmin';
  const [ownTab, setOwnTab] = useState<FeesTab>(isAdmin ? 'setup' : 'accounts');
  const tab = section ?? ownTab;
  const setTab = onSection ?? setOwnTab;
  const [policy, setPolicy] = useState<FeePolicy>(EMPTY_POLICY);
  const [bursars, setBursars] = useState<StaffMember[]>([]);
  const [settings, setSettings] = useState<FeeSettings>({});
  const [structures, setStructures] = useState<FeeStructure[]>([]);
  const [accounts, setAccounts] = useState<StudentAccount[]>([]);
  const [payments, setPayments] = useState<FeePayment[]>([]);
  const [loading, setLoading] = useState(true);

  const reload = useCallback(async () => {
    try {
      const [s, st, ac, pm, pol, bs] = await Promise.all([getFeeSettings(schoolId), listStructures(schoolId), listAccounts(schoolId), listPayments(schoolId), getFeePolicy(schoolId), isAdmin ? listBursars(schoolId) : []]);
      setSettings(s); setStructures(st); setAccounts(ac); setPayments(pm); setPolicy(pol); setBursars(bs);
    } catch (e) { console.error(e); toast('Could not load fees. Please refresh.'); }
    setLoading(false);
  }, [schoolId, isAdmin, toast]);
  useEffect(() => { void reload(); }, [reload]);
  useEffect(() => { onStudents?.(accounts.map(a => ({ id: a.studentId, name: a.studentName, admissionNo: a.admissionNo }))); }, [accounts, onStudents]);
  const waiting = bursars.filter(b => !b.bursarStatus).length;

  const ready = settings.parentSharePct !== undefined && settings.settlementView?.status === 'verified' && !((settings.settlementView.holdUntil ?? 0) > Date.now());

  if (loading) return <div className="spinner" style={{ margin: '40px auto' }} />;
  return (
    <div>
      {(!section || tab === 'accounts' || !ready) && <div className="notice" style={{ marginBottom: 12, borderLeft: `3px solid ${ready ? 'var(--mint)' : 'var(--gold)'}` }}>
        {ready ? <>Fee collection is <b>ON</b>. Parents pay with the school code <b>SY-{settings.payCode}</b>.</>
          : !isAdmin ? <>Online fee collection is <b>OFF</b> until the school admin finishes Setup. You can still record payments received.</> : <>Fee collection is <b>OFF</b>. Finish Setup: {settings.parentSharePct === undefined ? 'choose who pays the transaction cost; ' : ''}{!settings.settlementView ? 'add the school payout account; ' : settings.settlementView.status !== 'verified' ? 'wait for Paystack to verify the payout account; ' : 'the security hold is still running; '}then publish fees.</>}
      </div>}
      {!section && <div style={{ display: 'flex', gap: 6, overflowX: 'auto', marginBottom: 12 }}>
        {(Object.keys(TAB_LABEL) as FeesTab[]).filter(t => isAdmin || (t !== 'setup' && t !== 'bursars')).map(t => (
          <button key={t} className="tab-btn" style={tab === t ? { background: 'var(--ink)', color: '#fff' } : undefined} onClick={() => setTab(t)}>
            {TAB_LABEL[t]}{t === 'bursars' && waiting > 0 ? ` (${waiting})` : ''}
          </button>
        ))}
      </div>}
      {isAdmin && waiting > 0 && tab !== 'bursars' && <div className="notice" style={{ marginBottom: 12, borderLeft: '3px solid var(--gold)', cursor: 'pointer' }} onClick={() => setTab('bursars')}>A bursar is waiting for your approval. Tap to review.</div>}
      {tab === 'setup' && isAdmin && <SetupTab schoolId={schoolId} settings={settings} onSaved={reload} toast={toast} />}
      {tab === 'structure' && <StructureTab classes={classes} levels={levels} yearLabel={yearLabel} structures={structures} onChanged={reload} toast={toast} />}
      {tab === 'priority' && <PriorityTab policy={policy} structures={structures} onSaved={reload} toast={toast} />}
      {tab === 'accounts' && <AccountsTab accounts={accounts} structures={structures} levels={levels} yearLabel={yearLabel} viewer={viewer} openStudent={openStudent} onChanged={reload} toast={toast} />}
      {tab === 'payments' && <PaymentsTab payments={payments} accounts={accounts} viewer={viewer} onChanged={reload} toast={toast} />}
      {tab === 'reports' && <ReportsTab accounts={accounts} policy={policy} levels={levels} yearLabel={yearLabel} />}
      {tab === 'ledgers' && <LedgersTab schoolId={schoolId} yearLabel={yearLabel} toast={toast} />}
      {tab === 'bursars' && isAdmin && <BursarsTab bursars={bursars} schoolId={schoolId} onChanged={reload} toast={toast} />}
      {tab === 'activity' && <ActivityTab schoolId={schoolId} toast={toast} />}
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

// ───────────────────────────────────────────────────────────────────────── Payments
function PaymentsTab({ payments, accounts, viewer, onChanged, toast }: { payments: FeePayment[]; accounts: StudentAccount[]; viewer: Viewer; onChanged: () => Promise<void>; toast: (m: string) => void }) {
  const byStudent = useMemo(() => new Map(accounts.map(a => [a.studentId, a])), [accounts]);
  return (
    <div className="card fin-narrow">
      {payments.length === 0 && <div className="card-body" style={{ fontSize: 13, color: 'var(--text-2)' }}>No payments yet.</div>}
      {payments.map(p => <PaymentRow key={p.id} p={p} title={byStudent.get(p.studentId)?.studentName ?? 'Student'} viewer={viewer} onChanged={onChanged} toast={toast} />)}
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
  async function openSigning() {
    const tab = window.open('', '_blank'); // opened during the click so it is not blocked
    try { const { url } = await createSigningLink({}); if (tab) tab.location.href = url; else window.location.assign(url); }
    catch (e) { tab?.close(); toast(errMsg(e)); }
  }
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
      <div style={{ padding: '10px 14px' }}><button className="btn-secondary" onClick={openSigning}>Signature &amp; school stamp</button>
        <div style={{ fontSize: 11, color: 'var(--text-3)', marginTop: 4 }}>Opens a secure page. We text you a code first.</div></div>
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
