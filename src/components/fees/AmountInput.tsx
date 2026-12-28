import { useState } from 'react';

/** KES field: plain digits while typing, grouped (45,000) once you leave it. */
export default function AmountInput({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) {
  const [focus, setFocus] = useState(false);
  const shown = !focus && value && Number.isFinite(+value) ? (+value).toLocaleString('en-KE', { maximumFractionDigits: 2 }) : value;
  return (
    <span className="fs-amount">
      <span aria-hidden="true">KES</span>
      <input aria-label={label} inputMode="decimal" placeholder="0" value={shown}
        onFocus={() => setFocus(true)} onBlur={() => setFocus(false)}
        onChange={e => onChange(e.target.value.replace(/[^\d.]/g, '').replace(/(\..*)\./g, '$1').replace(/(\.\d\d).+/, '$1'))} />
    </span>
  );
}
