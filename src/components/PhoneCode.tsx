// Send a code by SMS (our sender ID) and verify it. "login" and "signup" sign in with a custom token; "link" adds the phone to this account.
import { useState } from 'react';
import { getFunctions, httpsCallable } from 'firebase/functions';
import { signInWithCustomToken } from 'firebase/auth';
import { auth } from '../firebase';

const call = <I, O>(name: string) => httpsCallable<I, O>(getFunctions(undefined, 'africa-south1'), name);

export default function PhoneCode({ phone, mode, onVerified }: { phone: string; mode: 'login' | 'signup' | 'link'; onVerified: () => void | Promise<void> }) {
  const [code, setCode] = useState('');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function run(step: () => Promise<void>) {
    setBusy(true); setError('');
    try { await step(); }
    catch (e: any) { setError(e?.message || 'Something went wrong. Try again.'); }
    finally { setBusy(false); }
  }
  const send = () => run(async () => { await call<{ phone: string }, unknown>('sendPhoneOtp')({ phone }); setSent(true); });
  const verify = () => run(async () => {
    const res = await call<{ phone: string; code: string; mode: string }, { token: string | null }>('verifyPhoneOtp')({ phone, code, mode });
    if (res.data.token) await signInWithCustomToken(auth, res.data.token);
    await onVerified();
  });

  return (
    <div style={{ marginBottom: 12 }}>
      {error && <div className="error-msg" role="alert">{error}</div>}
      {sent && (
        <input className="form-input" style={{ marginBottom: 8 }} inputMode="numeric" autoComplete="one-time-code" maxLength={6}
          aria-label="6-digit code" placeholder="6-digit code" value={code} onChange={e => setCode(e.target.value.replace(/\D/g, ''))}
          onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); if (code.length === 6) verify(); } }} />
      )}
      <button type="button" className="btn-primary" style={{ width: '100%', justifyContent: 'center', padding: 13 }}
        disabled={busy || !phone.trim() || (sent && code.length !== 6)} onClick={sent ? verify : send}>
        {busy ? 'Please wait…' : sent ? 'Verify code' : 'Send code by SMS'}
      </button>
      {sent && <button type="button" onClick={send} disabled={busy} style={{ marginTop: 8, background: 'none', border: 0, color: 'var(--mint)', cursor: 'pointer' }}>Send a new code</button>}
    </div>
  );
}
