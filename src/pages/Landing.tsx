import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import ContactUs from '../components/ContactUs';
import Calculator from '../landing/Calculator';
import { FAQ } from '../landing/faq';
import '../landing/landing.css';
import { FREE_TOKENS_PER_SCHOOL } from '../shared/freeTokens';
import { LEDGER_PRICE_KES } from '../shared/feeBooks';

/** What a school pays, shown as a fee slip: the page's argument in one glance. */
const SLIP: [string, string][] = [
  ['Setting up your school', 'KES 0'], ['Any number of students and teachers', 'KES 0'], ['Daily register and reports', 'KES 0'],
  ['Fee structures, accounts, receipts', 'KES 0'], ['Two bursar logins', 'KES 0'],
];
const PEOPLE: { who: string; line: string; does: string[] }[] = [
  { who: 'Teachers', line: 'The register takes a minute.', does: ['Tap present, absent, late or excused', 'Parents of absent or late learners get an SMS', 'Weekly and termly reports build themselves', 'See fee balances for your own class'] },
  { who: 'Parents', line: 'No app to install.', does: ['SMS the same day a child is absent', 'Pay fees by M-PESA prompt', 'Check balances and receipts on WhatsApp', 'Receipts that can be verified'] },
  { who: 'Bursars', line: 'Every shilling has a place.', does: ['Choose what a part-payment clears first', 'Record cash, bank and cheque payments', 'Track by fee item, class, stream or student', 'Download Excel ledgers'] },
  { who: 'School admins', line: 'You stay in control.', does: ['Approve who handles money', 'Your logo, stamp and signature on documents', 'Import students from Excel', 'Schedule messages ahead of time'] },
];
const scrollTo = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth' });

export default function Landing() {
  const navigate = useNavigate();
  const [contact, setContact] = useState(false);
  const start = () => navigate('/signup');

  return (
    <div className="sy">
      <header className="sy-nav">
        <a className="sy-brand" href="/"><img src="/icons/sy/icon-72.png" alt="" width="32" height="32" /><span>Shule Yangu<small>by MyRegister</small></span></a>
        <nav aria-label="Sections">
          {[['people', 'What you get'], ['calculator', 'Calculator'], ['pricing', 'Pricing'], ['faq', 'Questions']].map(([id, label]) => <a key={id} href={`#${id}`} onClick={e => { e.preventDefault(); scrollTo(id); }}>{label}</a>)}
        </nav>
        <div className="sy-actions">
          <button className="sy-ghost" onClick={() => navigate('/login')}>Sign in</button>
          <button className="sy-solid" onClick={start}>Start free</button>
        </div>
      </header>

      <main>
        <section className="sy-hero">
          <div>
            <h1>Run your school’s register and fees for <em>free.</em></h1>
            <p>Attendance, parent messages, M-PESA fee collection, receipts and accounts in one place. No subscription and no charge per student.</p>
            <div className="sy-cta">
              <button className="sy-solid" onClick={start}>Register your school free</button>
              <button className="sy-ghost" onClick={() => scrollTo('calculator')}>Work out your costs</button>
            </div>
            <p className="sy-note">{FREE_TOKENS_PER_SCHOOL} free SMS tokens when you join. For CBC and 8-4-4 schools.</p>
          </div>
          <div className="sy-slip" aria-label="What a school pays">
            <h2>What your school pays</h2>
            {SLIP.map(([k, v]) => <div key={k} className="sy-line"><span>{k}</span><b>{v}</b></div>)}
            <h3>Only when you use it</h3>
            <div className="sy-line"><span>SMS to parents</span><b>from KES 0.40</b></div>
            <div className="sy-line"><span>Fee paid online</span><b>1.5% + 0.25%</b></div>
            <div className="sy-line"><span>Excel ledger download</span><b>from KES {LEDGER_PRICE_KES.monthly}</b></div>
          </div>
        </section>

        <section id="people" className="sy-sec">
          <h2>One system for everyone who keeps a school running</h2>
          <div className="sy-people">
            {PEOPLE.map(p => (
              <article key={p.who}><h3>{p.who}</h3><p>{p.line}</p><ul>{p.does.map(d => <li key={d}>{d}</li>)}</ul></article>
            ))}
          </div>
        </section>

        <section id="calculator" className="sy-sec sy-dark">
          <h2>See what you would actually spend</h2>
          <p className="sy-lead">Put in your own numbers. Decide who covers the cost of online fee payments and watch what parents pay and what the school receives.</p>
          <Calculator />
        </section>

        <section id="pricing" className="sy-sec">
          <h2>The only three things that cost money</h2>
          <div className="sy-table-wrap"><table>
            <thead><tr><th>What</th><th>Price</th><th>Who pays</th></tr></thead>
            <tbody>
              <tr><td>SMS, 1 token per 140-character part (receipts: 3 tokens per part)</td><td>KES 0.70 a token up to 100 students, 0.50 up to 300, 0.40 above</td><td>School, topped up by M-PESA</td></tr>
              <tr><td>Fee paid online by M-PESA</td><td>Paystack 1.5% of the amount paid, plus 0.25% service fee (at most KES 200)</td><td>Parents, school or both. You choose.</td></tr>
              <tr><td>Excel ledger download (optional)</td><td>Monthly KES {LEDGER_PRICE_KES.monthly}, termly KES {LEDGER_PRICE_KES.termly}, annual KES {LEDGER_PRICE_KES.annual.toLocaleString('en-KE')}</td><td>School, by M-PESA</td></tr>
            </tbody>
          </table></div>
        </section>

        <section id="faq" className="sy-sec">
          <h2>Questions schools ask</h2>
          <div className="sy-faq">{FAQ.map(([q, a]) => <details key={q}><summary>{q}</summary><p>{a}</p></details>)}</div>
        </section>

        <section className="sy-sec sy-dark sy-end">
          <h2>Start with tomorrow’s register</h2>
          <p className="sy-lead">Create your school with its KNEC code, add your learners and mark. Turn fees on when you are ready.</p>
          <div className="sy-cta">
            <button className="sy-solid" onClick={start}>Register your school free</button>
            <button className="sy-ghost" onClick={() => setContact(true)}>Talk to us</button>
          </div>
        </section>
      </main>

      <footer className="sy-foot">
        <span>© 2026 Samuhia. Shule Yangu by MyRegister.</span>
        <span><a href="mailto:info@samuhia.co.ke">info@samuhia.co.ke</a><button onClick={() => setContact(true)}>Contact us</button><button onClick={() => navigate('/login')}>Sign in</button></span>
      </footer>
      <ContactUs isOpen={contact} onClose={() => setContact(false)} />
    </div>
  );
}
