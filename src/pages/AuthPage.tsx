import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../AuthContext';
import SignupWizard from '../components/SignupWizard';
import ContactUs, { ContactButton } from '../components/ContactUs';
import { useBrand } from '../useBrand';
import PhoneCode from '../components/PhoneCode';

type Tab = 'login' | 'signup';

export default function AuthPage({ defaultTab = 'login' }: { defaultTab?: Tab }) {
  const [tab, setTab] = useState<Tab>(defaultTab);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [showContact, setShowContact] = useState(false);
  const navigate = useNavigate();
  const { signIn, signUp, resetPassword } = useAuth();
  const [forgot, setForgot] = useState(false);
  const [bySms, setBySms] = useState(false);
  const [smsPhone, setSmsPhone] = useState('');
  const [resetEmail, setResetEmail] = useState('');
  const [sent, setSent] = useState(false);
  useBrand('shule');

  // Login state
  const [loginId, setLoginId] = useState(''); // email or phone
  const [loginPw, setLoginPw] = useState('');

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setError(''); setLoading(true);
    try {
      await signIn(loginId.trim(), loginPw);
      navigate('/app');
    } catch (err: any) {
      setError(err.message || 'Login failed. Check your credentials.');
    } finally {
      setLoading(false);
    }
  }

  function openReset() {
    setError(''); setSent(false); setForgot(true);
    setResetEmail(loginId.includes('@') ? loginId.trim() : '');
  }

  async function handleReset(e: React.FormEvent) {
    e.preventDefault();
    setError(''); setLoading(true);
    try {
      await resetPassword(resetEmail.trim());
      setSent(true);
    } catch (err: any) {
      setError(err?.code === 'auth/network-request-failed' ? 'No internet connection. Try again when you are online.'
        : err?.code === 'auth/invalid-email' ? 'Enter a valid email address.'
        : err?.code === 'auth/too-many-requests' ? 'Too many attempts. Wait a few minutes and try again.'
        : 'Could not send the reset email. Please try again.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="auth-shell">
      {/* LEFT */}
      <div className="auth-aside">
        <div>
          <div style={{ fontSize: 22, fontWeight: 800, color: '#fff', letterSpacing: -1, marginBottom: 6, cursor: 'pointer' }} onClick={() => navigate('/')}>
            shule<span style={{ color: 'var(--mint)' }}>yangu</span>
          </div>
          <div style={{ fontSize: 11, fontWeight: 600, color: 'rgba(255,255,255,.3)', letterSpacing: 2, textTransform: 'uppercase', marginBottom: 40 }}>Kenya's School Platform</div>
          <h2 style={{ fontSize: 36, fontWeight: 800, color: '#fff', letterSpacing: -1.5, lineHeight: 1.1, marginBottom: 14 }}>
            {tab === 'login' ? 'Welcome back.' : 'Join thousands of Kenyan teachers.'}
          </h2>
          <p style={{ fontSize: 15, color: 'rgba(255,255,255,.5)', lineHeight: 1.75, fontFamily: "'Literata',serif", marginBottom: 32 }}>
            {tab === 'login'
              ? 'Sign in to manage your class register, notify parents, and track attendance — all in one place.'
              : 'Set up your school in a few short steps. The platform is completely free — you only pay for message tokens when notifying parents.'}
          </p>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            {[
              ['📋', 'Digital class registers with one-tap marking'],
              ['📱', 'WhatsApp & SMS parent notifications'],
              ['📊', 'Attendance analytics & PDF reports'],
              ['🎓', 'Built for CBC and 8-4-4 curriculum'],
            ].map(([icon, text]) => (
              <div key={text as string} style={{ display: 'flex', alignItems: 'center', gap: 12, fontSize: 13, color: 'rgba(255,255,255,.55)' }}>
                <div style={{ width: 30, height: 30, borderRadius: 8, background: 'rgba(0,200,150,.12)', border: '1px solid rgba(0,200,150,.2)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 14, flexShrink: 0 }}>{icon}</div>
                {text}
              </div>
            ))}
          </div>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <ContactButton onClick={() => setShowContact(true)} variant="ghost" />
          <div style={{ fontSize: 12, color: 'rgba(255,255,255,.25)', paddingTop: 20, borderTop: '1px solid rgba(255,255,255,.06)' }}>
            🔒 Secured by Firebase Authentication · Data stored in Europe (GDPR-ready)
          </div>
        </div>
      </div>

      {/* RIGHT */}
      <div className="auth-main">
        <div style={{ width: '100%', maxWidth: 420 }}>
          <div className="auth-m-brand" onClick={() => navigate('/')}>
            <img src="/icons/sy/icon-96.png" alt="" /><div>shule<span>yangu</span></div>
          </div>
          {/* Tabs */}
          <div style={{ display: 'flex', gap: 4, background: 'rgba(255,255,255,.05)', borderRadius: 10, padding: 4, marginBottom: 32 }}>
            {(['login', 'signup'] as Tab[]).map(t => (
              <button key={t} onClick={() => { setTab(t); setError(''); setForgot(false); setBySms(false); }} style={{ flex: 1, padding: 10, border: 'none', borderRadius: 8, fontFamily: "'Sora',sans-serif", fontSize: 13, fontWeight: 600, cursor: 'pointer', background: tab === t ? 'var(--mint)' : 'transparent', color: tab === t ? 'var(--ink)' : 'rgba(255,255,255,.4)', transition: '.2s' }}>
                {t === 'login' ? 'Sign In' : 'Sign Up'}
              </button>
            ))}
          </div>

          {tab === 'login' && forgot ? (
            <form onSubmit={handleReset}>
              <div style={{ fontSize: 22, fontWeight: 800, color: '#fff', marginBottom: 8 }}>Reset password</div>
              <div style={{ fontSize: 14, color: 'rgba(255,255,255,.5)', marginBottom: 24 }}>Enter the email you signed up with.</div>
              {error && <div className="error-msg" role="alert">{error}</div>}
              {sent ? (
                <p role="status" style={{ color: 'var(--mint)', fontSize: 14, lineHeight: 1.6, marginBottom: 20 }}>
                  If an account exists for {resetEmail.trim()}, a reset link is on its way. Check your spam folder too.
                </p>
              ) : (
                <>
                  <div className="form-group">
                    <label className="form-label" htmlFor="reset-email" style={{ color: 'rgba(255,255,255,.5)' }}>Email</label>
                    <input id="reset-email" className="form-input" style={{ background: 'rgba(255,255,255,.06)', border: '1px solid rgba(255,255,255,.1)', color: '#fff' }}
                      type="email" autoComplete="email" placeholder="you@school.ke" value={resetEmail} onChange={e => setResetEmail(e.target.value)} required />
                  </div>
                  <button className="btn-primary" type="submit" disabled={loading} style={{ width: '100%', justifyContent: 'center', padding: 14 }}>
                    {loading ? 'Sending...' : 'Send reset link'}
                  </button>
                </>
              )}
              <button type="button" onClick={() => { setForgot(false); setError(''); }} style={{ marginTop: 16, width: '100%', background: 'none', border: 0, color: 'var(--mint)', cursor: 'pointer', fontWeight: 600 }}>Back to sign in</button>
            </form>
          ) : tab === 'login' && bySms ? (
            <div>
              <div style={{ fontSize: 22, fontWeight: 800, color: '#fff', marginBottom: 16 }}>Sign in with SMS code</div>
              <input className="form-input" style={{ marginBottom: 12 }} type="tel" autoComplete="tel" aria-label="Phone number" placeholder="0722 123 456" value={smsPhone} onChange={e => setSmsPhone(e.target.value)} />
              <PhoneCode phone={smsPhone} mode="login" onVerified={() => navigate('/app')} />
              <button type="button" onClick={() => setBySms(false)} style={{ width: '100%', background: 'none', border: 0, color: 'var(--mint)', cursor: 'pointer', fontWeight: 600 }}>Use email and password</button>
            </div>
          ) : tab === 'login' ? (
            <form onSubmit={handleLogin}>
              <div style={{ fontSize: 26, fontWeight: 800, color: '#fff', marginBottom: 8, letterSpacing: -1 }}>Sign in</div>
              <div style={{ fontSize: 14, color: 'rgba(255,255,255,.4)', marginBottom: 28 }}>Use your email, or an SMS code for your phone</div>

              {error && <div className="error-msg">{error}</div>}

              <div className="form-group">
                <label className="form-label" style={{ color: 'rgba(255,255,255,.5)' }}>Email</label>
                <input className="form-input" style={{ background: 'rgba(255,255,255,.06)', border: '1px solid rgba(255,255,255,.1)', color: '#fff' }}
                  type="text" placeholder="admin@school.ke" value={loginId} onChange={e => setLoginId(e.target.value)} required />
              </div>
              <div className="form-group">
                <label className="form-label" style={{ color: 'rgba(255,255,255,.5)' }}>Password</label>
                <input className="form-input" style={{ background: 'rgba(255,255,255,.06)', border: '1px solid rgba(255,255,255,.1)', color: '#fff' }}
                  type="password" placeholder="••••••••" value={loginPw} onChange={e => setLoginPw(e.target.value)} required />
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8 }}>
                <button type="button" onClick={() => { setError(''); setBySms(true); }} style={{ background: 'none', border: 0, padding: '6px 0', color: 'var(--mint)', cursor: 'pointer', fontWeight: 600 }}>Sign in with SMS code</button>
                <button type="button" onClick={openReset} style={{ background: 'none', border: 0, padding: '6px 0', color: 'var(--mint)', cursor: 'pointer', fontWeight: 600 }}>Forgot password?</button>
              </div>
              <button className="btn-primary" type="submit" disabled={loading} style={{ width: '100%', justifyContent: 'center', padding: 15, fontSize: 15, marginTop: 8 }}>
                {loading ? 'Signing in...' : 'Sign In →'}
              </button>
              <div style={{ marginTop: 20, padding: 14, background: 'rgba(255,255,255,.04)', border: '1px solid rgba(255,255,255,.08)', borderRadius: 10, fontSize: 13, color: 'rgba(255,255,255,.4)', lineHeight: 1.6 }}>
                Don't have an account? <span style={{ color: 'var(--mint)', cursor: 'pointer', fontWeight: 600 }} onClick={() => setTab('signup')}>Sign up free →</span>
              </div>
            </form>
          ) : (
            <SignupWizard
              signUp={signUp}
              onSuccess={() => navigate('/app')}
              onSwitchToLogin={() => setTab('login')}
            />
          )}
        </div>
      </div>

      <ContactUs isOpen={showContact} onClose={() => setShowContact(false)} />
    </div>
  );
}
