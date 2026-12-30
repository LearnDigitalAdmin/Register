import { useEffect, useState } from 'react';
import { type Branding, createSigningLink, getBranding, removeSchoolLogo, saveSchoolBranding, saveSchoolLogo } from '../services/feesService';
import { errMsg } from './finance/util';

/** Admin only: how the school appears on receipts and fee structures, and who signs them. */
export default function BrandingPanel({ schoolId, toast }: { schoolId: string; toast: (m: string) => void }) {
  return (
    <div style={{ maxWidth: 760 }}>
      <SigningCard toast={toast} />
      <BrandingCard schoolId={schoolId} toast={toast} />
    </div>
  );
}

function SigningCard({ toast }: { toast: (m: string) => void }) {
  async function openSigning() {
    const tab = window.open('', '_blank'); // opened during the click so it is not blocked
    try { const { url } = await createSigningLink({}); if (tab) tab.location.href = url; else window.location.assign(url); }
    catch (e) { tab?.close(); toast(errMsg(e)); }
  }
  return (
    <div className="card">
      <div className="card-header"><div className="card-title">Signature and school stamp</div></div>
      <div className="card-body">
        <p style={{ fontSize: 12.5, color: 'var(--text-2)', marginBottom: 12 }}>Your signature prints on the Head Teacher / Principal line of fee documents, with the school stamp. To let a bursar sign, open School Fees, then Bursars.</p>
        <button className="btn-primary" onClick={openSigning}>Add or change signature and stamp</button>
        <p style={{ fontSize: 11.5, color: 'var(--text-3)', marginTop: 8 }}>Opens a secure page. We text you a code first.</p>
      </div>
    </div>
  );
}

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
    <div className="card">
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
