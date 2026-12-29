import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import NavIcon from './NavIcon';

export interface MobileNavItem { id: string; label: string }
export interface MobileNavAction { label: string; icon: string; run: () => void; net: boolean }

interface Props {
  items: MobileNavItem[];          // already filtered by role
  active: string;
  onSelect: (id: string) => void;
  schoolName: string;
  activeClass: string;             // second line under the school name
  tokens?: number;                 // omit for roles with no SMS wallet
  onTopUp?: () => void;
  userName: string;
  userEmail: string | null;
  roleLabel: string;
  onSignOut: () => void;
  onContactUs?: () => void;
  actions?: MobileNavAction[];     // replaces the register/SMS/top-up shortcuts
  studentPage?: string;            // page a searched student opens on (default 'students')
  primary?: string[];              // default four tabs for this role
  students: { id: string; name: string; admissionNo: string }[];  // the students already loaded for this class
  onStudent: (name: string, id: string) => void;
  classSwitcher?: ReactNode;        // rendered inside the "More" sheet (phones have no sidebar)
}

/** Default tabs; each user can choose their own four. */
const PRIMARY = ['overview', 'register', 'students', 'messages'];

const read = (k: string): string[] => { try { const v = JSON.parse(localStorage.getItem(k) ?? '[]'); return Array.isArray(v) ? v : []; } catch { return []; } };
const write = (k: string, v: string[]) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage unavailable */ } };
const subscribe = (cb: () => void) => {
  window.addEventListener('online', cb); window.addEventListener('offline', cb);
  return () => { window.removeEventListener('online', cb); window.removeEventListener('offline', cb); };
};

/**
 * Phone navigation (≤768px): compact top bar, four tabs and a "Go" panel with search,
 * alerts, quick actions, recent students and every page. Hidden by CSS on larger screens.
 */
export default function MobileNav(p: Props) {
  const [sheet, setSheet] = useState(false);
  const [editing, setEditing] = useState(false);
  const [q, setQ] = useState('');
  const online = useSyncExternalStore(subscribe, () => navigator.onLine);
  const tabsKey = `navTabs:${p.userEmail ?? p.userName}`;
  const recentKey = `navRecent:${p.userEmail ?? p.userName}`;
  const [saved, setSaved] = useState<string[]>(() => read(tabsKey));

  // Saved choice, then defaults, then the rest, filtered by what this role is given.
  const tabs = [...new Set([...saved, ...(p.primary ?? PRIMARY), ...p.items.map(i => i.id)])]
    .map(id => p.items.find(i => i.id === id)).filter((i): i is MobileNavItem => !!i).slice(0, 4);

  const close = () => { setSheet(false); setEditing(false); setQ(''); };
  const open = () => { setSaved(read(tabsKey)); setSheet(true); };

  useEffect(() => {
    if (!sheet) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = prev; };
  }, [sheet]);

  const pick = (id: string) => { close(); p.onSelect(id); window.scrollTo({ top: 0 }); };
  const openStudent = (s: Props['students'][number]) => {
    write(recentKey, [s.id, ...read(recentKey).filter(x => x !== s.id)].slice(0, 3));
    pick(p.studentPage ?? 'students'); p.onStudent(s.name, s.id);
  };
  const topUp = () => { close(); p.onTopUp?.(); };

  const needle = q.trim().toLowerCase();
  const has = (t: string) => t.toLowerCase().includes(needle);
  const found = needle ? p.students.filter(s => has(`${s.name} ${s.admissionNo}`)).slice(0, 8) : [];
  const recent = read(recentKey).map(id => p.students.find(s => s.id === id)).filter((s): s is Props['students'][number] => !!s);
  const lowTokens = p.tokens !== undefined && p.tokens < 20;
  const actions = (p.actions?.map(a => ({ ...a, run: () => { close(); a.run(); } })) ?? [
    { label: "Open today's register", icon: 'register', run: () => pick('register'), net: false },
    { label: 'Send SMS to parents', icon: 'messages', run: () => pick('messages'), net: true },
    { label: 'Top up SMS tokens', icon: 'fees', run: topUp, net: true },
  ]).filter(a => has(a.label));
  const pages = p.items.filter(i => has(i.label));

  const student = (s: Props['students'][number]) => (
    <button key={s.id} className="m-row" onClick={() => openStudent(s)}>
      <NavIcon id="students" className="m-ico" /><span>{s.name}</span><small>{s.admissionNo}</small>
    </button>
  );
  const tab = (n: MobileNavItem) => (
    <button key={n.id} className={`m-tab${p.active === n.id ? ' on' : ''}`} onClick={() => pick(n.id)}
      aria-current={p.active === n.id ? 'page' : undefined}>
      <NavIcon id={n.id} className="m-ico" /><span>{n.label}</span>
    </button>
  );

  return (
    <>
      <header className="m-top">
        <button className="m-brand" onClick={open} aria-label="Open menu">
          <img src="/icons/sy/icon-72.png" alt="" width={28} height={28} />
          <span className="m-brand-txt"><b>{p.schoolName}</b><small>{p.activeClass}</small></span>
        </button>
        {p.tokens !== undefined && <button className="m-tok" onClick={p.onTopUp} aria-label={`${p.tokens} message tokens. Top up`}>
          <b>{p.tokens}</b> tokens
        </button>}
      </header>

      <nav className="m-nav" aria-label="Main">
        {tabs.slice(0, 2).map(tab)}
        <button className="m-tab m-go" onClick={open} aria-haspopup="dialog" aria-expanded={sheet}
          aria-label={lowTokens ? 'Go, low SMS tokens' : 'Go'}>
          <i><NavIcon id="search" className="m-ico" /></i><span>Go</span>
          {lowTokens && <em>1</em>}
        </button>
        {tabs.slice(2, 4).map(tab)}
      </nav>

      {sheet && (
        <>
          <div className="m-backdrop" onClick={close} />
          <div className="m-sheet" role="dialog" aria-modal="true" aria-label="Go">
            <div className="m-scroll">
              <div className="m-grip" />
              {!online && <p className="m-note">Offline. Searching what is already loaded.</p>}
              {editing ? (
                <>
                  <p className="m-head">Choose your four tabs</p>
                  {tabs.map((t, i) => (
                    <select key={i} className="form-select m-pick" aria-label={`Tab ${i + 1}`} value={t.id}
                      onChange={e => {
                        const next = tabs.map(x => x.id); const j = next.indexOf(e.target.value);
                        if (j >= 0) next[j] = next[i];
                        next[i] = e.target.value; write(tabsKey, next); setSaved(next);
                      }}>
                      {p.items.map(n => <option key={n.id} value={n.id}>{n.label}</option>)}
                    </select>
                  ))}
                  <button className="m-row" onClick={() => setEditing(false)}>Done</button>
                </>
              ) : (
                <>
                  {!needle && <>
                    <div className="m-user"><b>{p.userName}</b><small>{p.roleLabel}{p.userEmail ? ` · ${p.userEmail}` : ''}</small></div>
                    <div className="m-sw">{p.classSwitcher}</div>
                  </>}
                  {found.length > 0 && <><p className="m-head">Students</p>{found.map(student)}</>}
                  {!needle && lowTokens && <>
                    <p className="m-head">Needs attention</p>
                    <button className="m-row" onClick={topUp} disabled={!online}><NavIcon id="fees" className="m-ico" /><span>{p.tokens} SMS tokens left: top up</span></button>
                  </>}
                  {actions.length > 0 && <p className="m-head">Do</p>}
                  {actions.map(a => (
                    <button key={a.label} className="m-row" onClick={a.run} disabled={a.net && !online}>
                      <NavIcon id={a.icon} className="m-ico" /><span>{a.label}</span>{a.net && !online && <small>Needs internet</small>}
                    </button>
                  ))}
                  {!needle && recent.length > 0 && <><p className="m-head">Recent students</p>{recent.map(student)}</>}
                  {pages.length > 0 && <p className="m-head">All pages</p>}
                  <div className="m-grid">
                    {pages.map(n => (
                      <button key={n.id} className={`m-tile${p.active === n.id ? ' on' : ''}`} onClick={() => pick(n.id)}>
                        <NavIcon id={n.id} className="m-ico" /><span>{n.label}</span>
                      </button>
                    ))}
                  </div>
                  {needle && !found.length && !pages.length && !actions.length && <p className="m-note">No matches. Try a student name, admission number or page.</p>}
                  {!needle && <>
                    <button className="m-row" onClick={() => setEditing(true)}><NavIcon id="settings" className="m-ico" /><span>Customise tabs</span></button>
                    {p.onContactUs && <button className="m-row" onClick={() => { close(); p.onContactUs?.(); }}><NavIcon id="deskRequests" className="m-ico" /><span>Contact us</span></button>}
                    <button className="m-row m-danger" onClick={() => { close(); p.onSignOut(); }}><NavIcon id="signout" className="m-ico" /><span>Sign out</span></button>
                  </>}
                </>
              )}
            </div>
            <div className="m-find">
              <input value={q} onChange={e => { setQ(e.target.value); setEditing(false); }} placeholder="Student, admission no. or page" aria-label="Search" />
              <button onClick={close}>Close</button>
            </div>
          </div>
        </>
      )}
    </>
  );
}
