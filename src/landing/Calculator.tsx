import { useState, type ReactNode } from 'react';
import { feeEstimate, smsEstimate, tokenRate } from './pricing';

const kes = (n: number) => `KES ${n.toLocaleString('en-KE', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;
const whole = (v: string, max: number) => Math.min(max, Math.max(0, Math.floor(Number(v) || 0)));

function Field({ label, hint, value, max, onChange }: { label: string; hint?: string; value: number; max: number; onChange: (n: number) => void }) {
  return (
    <label className="sy-field">
      <span>{label}</span>
      <input type="number" inputMode="numeric" min={0} max={max} value={value || ''} placeholder="0" onChange={e => onChange(whole(e.target.value, max))} />
      {hint && <small>{hint}</small>}
    </label>
  );
}
const Line = ({ k, children }: { k: string; children: ReactNode }) => <div className="sy-line"><span>{k}</span><b>{children}</b></div>;

export default function Calculator() {
  const [tab, setTab] = useState<'sms' | 'fees'>('sms');
  const [students, setStudents] = useState(250);
  const [alerts, setAlerts] = useState(12);
  const [days, setDays] = useState(20);
  const [broadcasts, setBroadcasts] = useState(2);
  const [parts, setParts] = useState(1);
  const [payments, setPayments] = useState(200);
  const [average, setAverage] = useState(5000);
  const [share, setShare] = useState(100);
  const [receipts, setReceipts] = useState(true);

  const sms = smsEstimate({ students, alertsPerDay: alerts, days, broadcasts, parts });
  const fee = feeEstimate({ students, payments, averageKes: average, parentSharePct: share, receipts });

  return (
    <div className="sy-calc">
      <div className="sy-calc-tabs" role="tablist" aria-label="What to estimate">
        <button role="tab" aria-selected={tab === 'sms'} onClick={() => setTab('sms')}>SMS to parents</button>
        <button role="tab" aria-selected={tab === 'fees'} onClick={() => setTab('fees')}>Fee payments</button>
      </div>
      <div className="sy-calc-body">
        <div className="sy-inputs">
          <Field label="Students in your school" value={students} max={20000} onChange={setStudents} hint={`Your token price: ${kes(tokenRate(students))}`} />
          {tab === 'sms' ? (
            <>
              <Field label="Absent or late per day" value={alerts} max={20000} onChange={setAlerts} hint="One SMS to one parent each" />
              <Field label="School days per month" value={days} max={31} onChange={setDays} />
              <Field label="Whole-school messages per month" value={broadcasts} max={60} onChange={setBroadcasts} />
              <label className="sy-field"><span>Message length</span>
                <select value={parts} onChange={e => setParts(Number(e.target.value))}><option value={1}>Short, up to 140 characters</option><option value={2}>Medium, 141 to 280</option><option value={3}>Long, 281 to 400</option></select>
              </label>
            </>
          ) : (
            <>
              <Field label="Online payments per month" value={payments} max={100000} onChange={setPayments} />
              <Field label="Average payment (KES)" value={average} max={10000000} onChange={setAverage} />
              <label className="sy-field sy-wide"><span>Who covers the transaction cost? Parents carry {share}%, school {100 - share}%</span>
                <input type="range" min={0} max={100} step={5} value={share} onChange={e => setShare(Number(e.target.value))} />
                <span className="sy-presets">{[[100, 'Parents pay'], [50, 'Split it'], [0, 'School pays']].map(([v, l]) => <button key={l} type="button" aria-pressed={share === v} onClick={() => setShare(v as number)}>{l}</button>)}</span>
              </label>
              <label className="sy-check sy-wide"><input type="checkbox" checked={receipts} onChange={e => setReceipts(e.target.checked)} />SMS a receipt for every payment</label>
            </>
          )}
        </div>
        <div className="sy-result" aria-live="polite">
          {tab === 'sms' ? (
            <>
              <p>Estimated SMS cost per month</p>
              <strong>{kes(Math.ceil(sms.kes))}</strong>
              <Line k="Tokens used">{sms.tokens.toLocaleString('en-KE')}</Line>
              <Line k="Per student, per month">{students ? kes(Math.round((sms.kes / students) * 100) / 100) : kes(0)}</Line>
              <Line k="Per term (3 months)">{kes(Math.ceil(sms.kes * 3))}</Line>
              <small>Your first 50 tokens are free. Tokens do not expire.</small>
            </>
          ) : fee ? (
            <>
              <p>On a {kes(fee.one.feeMinor / 100)} fee payment</p>
              <strong>Parent pays {kes(fee.one.chargeMinor / 100)}</strong>
              <Line k="School receives">{kes(fee.one.schoolNetMinor / 100)}</Line>
              <Line k="Transaction cost">{kes(fee.one.costMinor / 100)}</Line>
              <h4>Each month</h4>
              <Line k="Fees paid online">{kes(fee.collected)}</Line>
              <Line k="Parents add">{kes(fee.parentExtra)}</Line>
              <Line k="School’s share of cost">{kes(fee.schoolCost)}</Line>
              <Line k="School receives">{kes(fee.schoolGets)}</Line>
              {receipts && <Line k={`Receipt SMS, about ${fee.receiptTokens.toLocaleString('en-KE')} tokens`}>{kes(Math.ceil(fee.receiptKes))}</Line>}
              <small>An estimate: 1.5% Paystack charge on what the parent pays, plus 0.25% service fee (at most KES 200). Cash and bank payments you record yourself carry no transaction cost.</small>
            </>
          ) : <p>Enter an average payment from KES 100 to KES 10,000,000.</p>}
        </div>
      </div>
    </div>
  );
}
