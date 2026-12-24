import { useEffect, useState, type ReactNode } from 'react';
import NavIcon from './NavIcon';

export interface MobileNavItem { id: string; label: string }

interface Props {
  items: MobileNavItem[];          // already filtered by role
  active: string;
  onSelect: (id: string) => void;
  schoolName: string;
  activeClass: string;
  tokens: number;
  onTopUp: () => void;
  userName: string;
  userEmail: string | null;
  roleLabel: string;
  onSignOut: () => void;
  onContactUs: () => void;
  classSwitcher: ReactNode;        // rendered inside the "More" sheet (phones have no sidebar)
}

/** Primary tabs shown in the bottom bar; everything else lives in the "More" sheet. */
const PRIMARY = ['overview', 'register', 'students', 'messages'];

/**
 * Phone navigation (≤768px): compact top bar + bottom tab bar + "More" sheet.
 * Hidden by CSS on larger screens, where the sidebar is used instead.
 */
export default function MobileNav(p: Props) {
  const [sheet, setSheet] = useState(false);
  const primary = PRIMARY.map(id => p.items.find(i => i.id === id)).filter(Boolean) as MobileNavItem[];
  const secondary = p.items.filter(i => !PRIMARY.includes(i.id));
  const moreActive = !PRIMARY.includes(p.active);

  useEffect(() => {
    if (!sheet) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setSheet(false); };
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = prev; };
  }, [sheet]);

  const pick = (id: string) => { setSheet(false); p.onSelect(id); };

  return (
    <>
      <header className="m-top">
        <button className="m-brand" onClick={() => setSheet(true)} aria-label="Open menu">
          <img src="/icons/sy/icon-72.png" alt="" width={28} height={28} />
          <span className="m-brand-txt"><b>{p.schoolName}</b><small>{p.activeClass}</small></span>
        </button>
        <button className="m-tok" onClick={p.onTopUp} aria-label={`${p.tokens} message tokens. Top up`}>
          <b>{p.tokens}</b> tokens
        </button>
      </header>

      <nav className="m-nav" aria-label="Main">
        {primary.map(n => (
          <button key={n.id} className={`m-tab${p.active === n.id ? ' on' : ''}`} onClick={() => pick(n.id)}
            aria-current={p.active === n.id ? 'page' : undefined}>
            <NavIcon id={n.id} className="m-ico" /><span>{n.label}</span>
          </button>
        ))}
        <button className={`m-tab${moreActive || sheet ? ' on' : ''}`} onClick={() => setSheet(s => !s)}
          aria-haspopup="dialog" aria-expanded={sheet}>
          <NavIcon id="more" className="m-ico" /><span>More</span>
        </button>
      </nav>

      {sheet && (
        <>
          <div className="m-backdrop" onClick={() => setSheet(false)} />
          <div className="m-sheet" role="dialog" aria-modal="true" aria-label="More options">
            <div className="m-grip" />
            <div className="m-user"><b>{p.userName}</b><small>{p.roleLabel}{p.userEmail ? ` · ${p.userEmail}` : ''}</small></div>
            <div className="m-sw">{p.classSwitcher}</div>
            <div className="m-grid">
              {secondary.map(n => (
                <button key={n.id} className={`m-tile${p.active === n.id ? ' on' : ''}`} onClick={() => pick(n.id)}>
                  <NavIcon id={n.id} className="m-ico" /><span>{n.label}</span>
                </button>
              ))}
            </div>
            <button className="m-out m-help" onClick={() => { setSheet(false); p.onContactUs(); }}>
              Contact us
            </button>
            <button className="m-out" onClick={() => { setSheet(false); p.onSignOut(); }}>
              <NavIcon id="signout" className="m-ico" /> Sign out
            </button>
          </div>
        </>
      )}
    </>
  );
}
