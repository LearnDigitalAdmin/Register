import { useEffect, useRef, useState } from 'react';
import { adminRequestFeePayment, getPaymentStatus, getStudentPhone, saveStudentFeeOverride, type FeeStructure, type StudentAccount } from '../../services/feesService';
import { levelOf } from '../../shared/classLevels';
import { PaymentHistory, RecordPayment } from './StudentPayments';
import { errMsg, kes, toMinor, type Viewer } from './util';

type View = 'balance' | 'record' | 'request' | 'adjust' | 'history';
const VIEWS: [View, string][] = [['balance', 'Balance'], ['record', 'Receive'], ['request', 'M-PESA'], ['adjust', 'Adjust'], ['history', 'History']];
const wide = () => window.matchMedia('(min-width: 900px)').matches;

interface Props { account: StudentAccount; structures: FeeStructure[]; levels: string[]; yearLabel: string; viewer: Viewer; onClose: () => void; onChanged: () => Promise<void>; toast: (m: string) => void }

/** One student's account. Wide screens keep the balance beside the task; phones get a full-height sheet with tabs. */
export default function AccountModal(props: Props) {
  const { account, viewer, onClose, onChanged, toast } = props;
  const [view, setView] = useState<View>(() => (wide() ? 'record' : 'balance'));
  const close = useRef(onClose); close.current = onClose;
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') close.current(); };
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', key);
    return () => { window.removeEventListener('keydown', key); document.body.style.overflow = prev; };
  }, []);
  const charges = Object.entries(account.charges ?? {}).sort((a, b) => a[1].dueAt - b[1].dueAt);

  return (
    <div className="modal-overlay open" onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal fin-modal" role="dialog" aria-modal="true" aria-label={account.studentName}>
        <header className="fin-top">
          <div className="fin-who"><b>{account.studentName}</b><small>{account.admissionNo} · {account.classCode}</small></div>
          <div className="fin-due"><b style={{ color: account.owedMinor > 0 ? 'var(--red)' : 'var(--mint-d)' }}>{account.owedMinor > 0 ? kes(account.owedMinor) : 'Paid up'}</b>
            <small>{account.creditMinor > 0 ? `${kes(account.creditMinor)} credit` : account.owedMinor > 0 ? 'owed' : ''}</small></div>
          <button className="modal-close" onClick={onClose} aria-label="Close">✕</button>
        </header>
        <nav className="fin-tabs" aria-label="Account tasks">
          {VIEWS.map(([id, label]) => <button key={id} type="button" className={id === 'balance' ? 'fin-m' : undefined} aria-pressed={view === id} onClick={() => setView(id)}>{label}</button>)}
        </nav>
        <div className="fin-body">
          <section className={`fin-side${view === 'balance' ? ' on' : ''}`} aria-label="Charges">
            {charges.length === 0 && <p className="fin-hint">No charges yet.</p>}
            {charges.map(([id, c]) => (
              <div key={id} className="fin-charge">
                <span>{c.name}<small>Term {c.termKey.slice(-1)}, due {new Date(c.dueAt).toLocaleDateString('en-KE')}{c.source === 'student' ? ', adjusted' : ''}</small></span>
                <span>{kes(c.amountMinor)}<small style={{ color: c.balanceMinor > 0 ? 'var(--red)' : 'var(--mint-d)' }}>{c.balanceMinor > 0 ? `owes ${kes(c.balanceMinor)}` : 'paid'}</small></span>
              </div>
            ))}
          </section>
          <section className={`fin-main${view !== 'balance' ? ' on' : ''}`}>
            {(view === 'record' || (view === 'balance' && wide())) && <RecordPayment account={account} onChanged={onChanged} toast={toast} />}
            {view === 'request' && <RequestPayment account={account} onChanged={onChanged} />}
            {view === 'adjust' && <Adjust {...props} />}
            {view === 'history' && <PaymentHistory account={account} viewer={viewer} onChanged={onChanged} toast={toast} />}
          </section>
        </div>
      </div>
    </div>
  );
}

function RequestPayment({ account, onChanged }: { account: StudentAccount; onChanged: () => Promise<void> }) {
  const [phone, setPhone] = useState('');
  const [amount, setAmount] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => { void getStudentPhone(account.studentId).then(setPhone).catch(() => undefined); }, [account.studentId]);

  async function send() {
    setBusy(true); setMsg('');
    try {
      const r = await adminRequestFeePayment({ studentId: account.studentId, payPhone: phone, ...(amount ? { amountMinor: toMinor(amount) } : {}) });
      setMsg(`${r.displayText}. Waiting for the parent to approve…`);
      for (let i = 0; i < 22 && alive.current; i++) {
        await new Promise(res => setTimeout(res, 4000));
        const st = await getPaymentStatus(r.reference);
        if (st.status === 'success') { setMsg(`Paid. Receipt ${st.receiptNo ?? ''} sent to the parent.`); await onChanged(); setBusy(false); return; }
        if (st.status === 'failed' || st.status === 'rejected_amount') { setMsg('The payment was not completed.'); setBusy(false); return; }
      }
      setMsg('Still waiting. It will show under Payments once the parent approves.');
    } catch (e) { setMsg(errMsg(e)); }
    setBusy(false);
  }

  if (account.owedMinor <= 0) return <p className="fin-hint">Nothing is owed, so there is nothing to request.</p>;
  return (
    <>
      <p className="fin-hint">The parent gets a prompt on their phone and enters their M-PESA PIN.</p>
      <div className="fin-fields">
        <label><span className="form-label">Parent’s number</span><input className="form-input" inputMode="tel" placeholder="07XX XXX XXX" value={phone} onChange={e => setPhone(e.target.value.replace(/[^\d+]/g, '').slice(0, 14))} /></label>
        <label><span className="form-label">Amount (KES)</span><input className="form-input" inputMode="decimal" placeholder={`Blank for ${kes(account.owedMinor)}`} value={amount} onChange={e => setAmount(e.target.value.replace(/[^\d.]/g, ''))} /></label>
      </div>
      <button className="btn-primary fin-wide" disabled={busy || phone.length < 10} onClick={send}>{busy ? 'Waiting…' : 'Send payment request'}</button>
      {msg && <p className="fin-hint" role="status">{msg}</p>}
    </>
  );
}

function Adjust({ account, structures, levels, yearLabel, onChanged, toast }: Props) {
  const [busy, setBusy] = useState(false);
  const [term, setTerm] = useState('T1');
  const [edit, setEdit] = useState<{ itemId: string; amount: string } | null>(null);
  const [custom, setCustom] = useState({ name: '', amount: '', due: '' });
  const termKey = `${yearLabel}_${term}`;
  const level = levelOf(account.classCode, levels);
  const structure = structures.find(s => s.termKey === termKey && s.classCode === account.classCode) ?? (level ? structures.find(s => s.termKey === termKey && s.classCode === level) : undefined);
  const base = { termKey, studentId: account.studentId };
  async function run(data: Record<string, unknown>, ok: string, after?: () => void) {
    setBusy(true);
    try { await saveStudentFeeOverride({ ...base, ...data }); toast(ok); after?.(); await onChanged(); } catch (e) { toast(errMsg(e)); }
    setBusy(false);
  }

  return (
    <>
      <select className="form-select" aria-label="Term" value={term} onChange={e => { setTerm(e.target.value); setEdit(null); }}>{['T1', 'T2', 'T3'].map(t => <option key={t} value={t}>Term {t.slice(1)}</option>)}</select>
      {!structure && <p className="fin-hint">No saved fee structure for this class and term.</p>}
      {structure?.items.map(it => (
        <div key={it.id} className="fin-adjust">
          <span>{it.name}<small>Class fee {kes(it.amountMinor)}</small></span>
          {edit?.itemId === it.id ? (
            <div><input className="form-input" autoFocus inputMode="decimal" placeholder="KES" aria-label={`New amount for ${it.name}`} value={edit.amount} onChange={e => setEdit({ itemId: it.id, amount: e.target.value.replace(/[^\d.]/g, '') })} />
              <button className="btn-primary btn-xs" disabled={busy || edit.amount === ''} onClick={() => run({ action: 'adjust', itemId: it.id, amountMinor: toMinor(edit.amount) }, 'Updated.', () => setEdit(null))}>Set</button>
              <button className="btn-secondary btn-xs" onClick={() => setEdit(null)}>Cancel</button></div>
          ) : (
            <div><button className="btn-secondary btn-xs" onClick={() => setEdit({ itemId: it.id, amount: '' })}>Change</button>
              <button className="btn-secondary btn-xs" disabled={busy} onClick={() => run({ action: 'adjust', itemId: it.id, amountMinor: 0 }, 'Waived.')}>Waive</button>
              <button className="btn-secondary btn-xs" disabled={busy} onClick={() => run({ action: 'clear', itemId: it.id }, 'Back to class fee.')}>Reset</button></div>
          )}
        </div>
      ))}
      <h4 className="fin-title">Add an extra charge for Term {term.slice(1)}</h4>
      <input className="form-input" placeholder="What for, e.g. Trip" aria-label="Charge name" maxLength={60} value={custom.name} onChange={e => setCustom({ ...custom, name: e.target.value })} />
      <div className="fin-fields">
        <label><span className="form-label">Amount (KES)</span><input className="form-input" inputMode="decimal" value={custom.amount} onChange={e => setCustom({ ...custom, amount: e.target.value.replace(/[^\d.]/g, '') })} /></label>
        <label><span className="form-label">Due date</span><input className="form-input" type="date" value={custom.due} onChange={e => setCustom({ ...custom, due: e.target.value })} /></label>
      </div>
      <button className="btn-primary fin-wide" disabled={busy || custom.name.trim().length < 2 || !custom.amount || !custom.due}
        onClick={() => run({ action: 'custom_add', name: custom.name.trim(), amountMinor: toMinor(custom.amount), dueDate: custom.due }, 'Charge added.', () => setCustom({ name: '', amount: '', due: '' }))}>Add charge</button>
    </>
  );
}
