import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { doc, getDoc } from 'firebase/firestore';
import { db } from '../firebase';
import { useAuth } from '../AuthContext';
import FeesPanel, { type FeesTab } from '../components/FeesPanel';
import MobileNav from '../components/MobileNav';
import NavIcon from '../components/NavIcon';
import { errMsg } from '../components/finance/util';
import '../components/finance/finance.css';
import { getClassStructure } from '../services/academicYearService';
import { createSigningLink } from '../services/feesService';
import { useToast } from '../useToast';
import type { ClassStructure, UserProfile } from '../types';

type Page = Exclude<FeesTab, 'setup' | 'bursars'> | 'signature';
const PAGES: { id: Page; label: string; title: string; sub: string }[] = [
  { id: 'accounts', label: 'Accounts', title: 'Student accounts', sub: 'Balances, payments received and adjustments' },
  { id: 'payments', label: 'Payments', title: 'Payments', sub: 'Latest receipts, online and recorded' },
  { id: 'reports', label: 'Reports', title: 'Reports', sub: 'Billed, collected and owed' },
  { id: 'structure', label: 'Fee structure', title: 'Fee structure', sub: 'Set and publish term fees' },
  { id: 'priority', label: 'Priority', title: 'Payment priority', sub: 'What a part-payment clears first' },
  { id: 'ledgers', label: 'Ledgers', title: 'Ledgers', sub: 'Term dates and Excel downloads' },
  { id: 'activity', label: 'Activity', title: 'Activity', sub: 'Who did what, and when' },
  { id: 'signature', label: 'Signature', title: 'My signature', sub: 'Used on school documents' },
];
type Profile = UserProfile & { bursarSigns?: boolean };

/** The bursar's workspace: accounting only, in the same shell and menu as the rest of the app. */
export default function BursarHome({ profile }: { profile: Profile }) {
  const { logOut, refreshProfile } = useAuth();
  const navigate = useNavigate();
  const { toast, ToastEl } = useToast();
  const [page, setPage] = useState<Page>('accounts');
  const [school, setSchool] = useState<{ structure: ClassStructure | null; yearLabel: string } | null>(null);
  const [students, setStudents] = useState<{ id: string; name: string; admissionNo: string }[]>([]);
  const [openStudent, setOpenStudent] = useState<{ id: string; n: number }>();
  const approved = profile.bursarStatus === 'active';
  const signOut = async () => { await logOut(); navigate('/'); };
  const go = useCallback((id: string) => { setPage(id as Page); setOpenStudent(undefined); window.scrollTo({ top: 0 }); }, []);

  useEffect(() => {
    if (!approved) return;
    void Promise.all([getClassStructure(profile.schoolId), getDoc(doc(db, 'schools', profile.schoolId))])
      .then(([structure, s]) => setSchool({ structure, yearLabel: String(s.data()?.activeAcademicYearId ?? '').split('_').pop() || String(new Date().getFullYear()) }))
      .catch(() => toast('Could not load your school. Please refresh.'));
  }, [approved, profile.schoolId]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!approved) {
    return (
      <div className="fin-wait">
        <div className="card"><div className="card-body">
          <div className="card-title">{profile.bursarStatus ? 'You do not have bursar access' : 'Waiting for approval'}</div>
          <p className="fin-hint"><b>{profile.schoolName}</b><br />{profile.bursarStatus ? 'Speak to your school admin if this is unexpected.' : 'Ask your school admin to open Fees, then Bursars, and approve you.'}</p>
          <button className="btn-primary fin-wide" onClick={() => void refreshProfile()}>Check again</button>
          <button className="btn-secondary fin-wide" onClick={() => void signOut()}>Sign out</button>
        </div></div>
        {ToastEl}
      </div>
    );
  }

  const pages = PAGES.filter(p => p.id !== 'signature' || profile.bursarSigns);
  const current = pages.find(p => p.id === page) ?? pages[0];
  async function openSigning() {
    const tab = window.open('', '_blank'); // opened during the click so it is not blocked
    try { const { url } = await createSigningLink({}); if (tab) tab.location.href = url; else window.location.assign(url); }
    catch (e) { tab?.close(); toast(errMsg(e)); }
  }

  return (
    <div className="app-shell">
      <MobileNav
        items={pages} active={current.id} onSelect={go} primary={['accounts', 'payments', 'reports', 'ledgers']}
        schoolName={profile.schoolName} activeClass="Bursar" userName={profile.displayName} userEmail={profile.email} roleLabel="Bursar" onSignOut={signOut}
        students={students} studentPage="accounts" onStudent={(_, id) => setOpenStudent({ id, n: Date.now() })}
        actions={[
          { label: 'Receive a payment', icon: 'payments', run: () => { go('accounts'); toast('Choose the student who paid.'); }, net: true },
          { label: 'Download a ledger', icon: 'ledgers', run: () => go('ledgers'), net: true },
        ]}
      />
      <aside className="sidebar">
        <div className="sidebar-logo"><img className="sidebar-mark" src="/icons/sy/icon-72.png" alt="" /><span>shule<span>yangu</span></span></div>
        <div className="sidebar-school"><span>Bursar</span><strong>{profile.schoolName}</strong></div>
        <nav className="sidebar-nav" aria-label="Main">
          {pages.map(p => (
            <button key={p.id} className={`nav-item${current.id === p.id ? ' active' : ''}`} onClick={() => go(p.id)} aria-current={current.id === p.id ? 'page' : undefined}>
              <NavIcon id={p.id} /><span className="nav-label">{p.label}</span>
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="sidebar-user"><strong>{profile.displayName}</strong>{profile.email || profile.phone}</div>
          <button className="btn-secondary fin-wide" onClick={() => void signOut()}>Sign out</button>
        </div>
      </aside>
      <main className="main-content">
        <div className="page-header"><div><div className="page-title">{current.title}</div><div className="page-sub">{current.sub}</div></div></div>
        <div className="page-body">
          {current.id === 'signature' && (
            <div className="card fin-solo"><div className="card-body">
              <p className="fin-hint" style={{ marginBottom: 12 }}>Add or change the signature your school admin has allowed you to use. It opens a secure page, and we text you a code first.</p>
              <button className="btn-primary" onClick={openSigning}>Open signature page</button>
            </div></div>
          )}
          {!school ? <div className="spinner" style={{ margin: '40px auto' }} /> : (
            // Kept mounted on the signature page so returning to the accounts does not reload them.
            <div hidden={current.id === 'signature'}>
              <FeesPanel schoolId={profile.schoolId} viewer={{ uid: profile.uid, role: 'bursar' }} classes={school.structure?.classes ?? []} levels={school.structure?.levels ?? []} yearLabel={school.yearLabel} toast={toast}
                section={current.id === 'signature' ? 'accounts' : current.id} onSection={go} openStudent={openStudent} onStudents={setStudents} />
            </div>
          )}
        </div>
      </main>
      {ToastEl}
    </div>
  );
}
