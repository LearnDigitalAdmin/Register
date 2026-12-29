import { createSigningLink } from '../services/feesService';
import { useEffect, useState } from 'react';
import { doc, getDoc } from 'firebase/firestore';
import { db } from '../firebase';
import { useAuth } from '../AuthContext';
import FeesPanel from '../components/FeesPanel';
import { useToast } from '../useToast';
import { getClassStructure } from '../services/academicYearService';
import type { ClassStructure, UserProfile } from '../types';

/** The bursar's workspace: accounting only. Waits here until the school admin approves. */
export default function BursarHome({ profile }: { profile: UserProfile & { bursarStatus?: string; bursarSigns?: boolean } }) {
  const { logOut, refreshProfile } = useAuth();
  const { toast, ToastEl } = useToast();
  const [school, setSchool] = useState<{ structure: ClassStructure | null; yearLabel: string } | null>(null);
  const approved = profile.bursarStatus === 'active';

  useEffect(() => {
    if (!approved) return;
    void Promise.all([getClassStructure(profile.schoolId), getDoc(doc(db, 'schools', profile.schoolId))])
      .then(([structure, s]) => setSchool({ structure, yearLabel: String(s.data()?.activeAcademicYearId ?? '').split('_').pop() || String(new Date().getFullYear()) }))
      .catch(() => toast('Could not load your school. Please refresh.'));
  }, [approved, profile.schoolId]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div style={{ minHeight: '100vh', background: 'var(--surface-2)' }}>
      <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, padding: '14px 16px', background: 'var(--ink)', color: '#fff' }}>
        <div style={{ minWidth: 0 }}><b>{profile.schoolName}</b><div style={{ fontSize: 12, opacity: .6 }}>{profile.displayName} · Bursar</div></div>
        <button className="btn-secondary btn-xs" onClick={() => void logOut()}>Sign out</button>
      </header>
      <main style={{ maxWidth: 860, margin: '0 auto', padding: 16 }}>
        {!approved ? (
          <div className="card"><div className="card-body">
            <div className="card-title" style={{ marginBottom: 8 }}>{profile.bursarStatus ? 'You do not have bursar access' : 'Waiting for approval'}</div>
            <p style={{ fontSize: 13, color: 'var(--text-2)', marginBottom: 12 }}>
              {profile.bursarStatus ? 'Speak to your school admin if this is unexpected.' : 'Ask your school admin to open Fees, then Bursars, and approve you.'}
            </p>
            <button className="btn-primary" onClick={() => void refreshProfile()}>Check again</button>
          </div></div>
        ) : !school ? <div className="spinner" style={{ margin: '40px auto' }} /> : (<>
          {profile.bursarSigns && <button className="btn-secondary" style={{ marginBottom: 10 }} onClick={async () => {
            const tab = window.open('', '_blank'); // opened during the click so it is not blocked
            try { const { url } = await createSigningLink({}); if (tab) tab.location.href = url; else window.location.assign(url); }
            catch (e) { tab?.close(); toast((e as Error).message); }
          }}>My signature</button>}
          <FeesPanel schoolId={profile.schoolId} viewer={{ uid: profile.uid, role: 'bursar' }} classes={school.structure?.classes ?? []} levels={school.structure?.levels ?? []} yearLabel={school.yearLabel} toast={toast} />
        </>)}
      </main>
      {ToastEl}
    </div>
  );
}
