/**
 * School accounting rules shared by the app and Cloud Functions (byte-identical copies, see sync.test.ts):
 * vote heads and payment priority, ledger periods and prices, and the billed / collected / owed summaries.
 * Pure: no Firestore. Money is integer cents.
 */
import { levelOf } from './classLevels';

// ───────────────────────────────────────────────────────────── vote heads and payment priority
export interface FeeHead { id: string; name: string }
/** term_first: clear the oldest term, and inside a term follow the head order. head_first: follow the head order across all terms. */
export type PriorityMode = 'term_first' | 'head_first';
/** `active` turns true once the school saves a priority. Until then payments go to the oldest due item, as before. */
export interface FeePolicy { heads: FeeHead[]; mode: PriorityMode; active: boolean }
export const MAX_HEADS = 40;
export const EMPTY_POLICY: FeePolicy = { heads: [], mode: 'term_first', active: false };

export const normHeadName = (s: string): string => s.trim().replace(/\s+/g, ' ').toLowerCase();

export function findHead(heads: readonly FeeHead[], c: { name: string; headId?: string }): FeeHead | undefined {
  return (c.headId ? heads.find(h => h.id === c.headId) : undefined) ?? heads.find(h => normHeadName(h.name) === normHeadName(c.name));
}

export function newHeadId(name: string, taken: readonly FeeHead[]): string {
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 20) || 'head';
  let id = base;
  for (let n = 2; taken.some(h => h.id === id); n++) id = `${base}-${n}`;
  return id;
}

/** Appends a head for every name that has none. Existing heads keep their id and place. */
export function addHeads(heads: readonly FeeHead[], names: readonly string[]): FeeHead[] {
  const out = [...heads];
  for (const raw of names) {
    const name = raw.trim().replace(/\s+/g, ' ');
    if (!name || out.length >= MAX_HEADS || out.some(h => normHeadName(h.name) === normHeadName(name))) continue;
    out.push({ id: newHeadId(name, out), name });
  }
  return out;
}

/** Lower is paid first. Items without a head come after the listed heads. */
export function rankFor(mode: PriorityMode, termKey: string, headIndex: number): number {
  const term = Number(termKey.slice(0, 4)) * 10 + Number(termKey.slice(-1)) || 0;
  const head = headIndex < 0 ? 999 : headIndex;
  return mode === 'head_first' ? head * 100_000 + term : term * 1000 + head;
}

/** Returns copies of the charges tagged with their head and, when a priority is active, their payment rank. */
export function stampCharges<T extends { name: string; termKey: string; headId?: string; rank?: number }>(policy: FeePolicy, charges: Record<string, T>): Record<string, T> {
  const out: Record<string, T> = {};
  for (const [id, c] of Object.entries(charges)) {
    const head = findHead(policy.heads, c);
    const next = { ...c };
    if (head) next.headId = head.id;
    if (policy.active) next.rank = rankFor(policy.mode, c.termKey, head ? policy.heads.indexOf(head) : -1);
    else delete next.rank;
    out[id] = next;
  }
  return out;
}

// ───────────────────────────────────────────────────────────── school calendar and ledger periods
export type LedgerKind = 'monthly' | 'termly' | 'annual';
export const LEDGER_PRICE_KES: Record<LedgerKind, number> = { monthly: 200, termly: 500, annual: 2500 };
export type TermId = 'T1' | 'T2' | 'T3';
export const TERM_IDS: TermId[] = ['T1', 'T2', 'T3'];
export type Terms = Record<TermId, { start: string; end: string }>;
export interface LedgerPeriod { kind: LedgerKind; year: number; term?: TermId; month?: number; key: string; label: string; from: string; to: string }

const ISO = /^\d{4}-\d{2}-\d{2}$/;
export function termsError(terms: Partial<Terms> | undefined, year: number): string | null {
  let previousEnd = '';
  for (const t of TERM_IDS) {
    const d = terms?.[t];
    const label = `Term ${t.slice(1)}`;
    if (!d || !ISO.test(d.start) || !ISO.test(d.end)) return `Enter the opening and closing dates for ${label}.`;
    if (!d.start.startsWith(`${year}-`) || !d.end.startsWith(`${year}-`)) return `${label} must fall inside ${year}.`;
    if (d.end <= d.start) return `${label} must close after it opens.`;
    if (d.start <= previousEnd) return `${label} must open after the previous term closes.`;
    previousEnd = d.end;
  }
  return null;
}

const dayBefore = (iso: string): string => new Date(Date.parse(`${iso}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/**
 * A term's ledger runs from its opening day to the day before the next term opens (Term 1 from 1 January, Term 3 to
 * 31 December), so fees paid during holidays are never lost and the three terms always add up to the year.
 */
export function ledgerPeriod(kind: LedgerKind, year: number, pick: { month?: number; term?: TermId }, terms?: Partial<Terms>): LedgerPeriod {
  if (!Number.isInteger(year) || year < 2024 || year > 2100) throw new Error('Choose a valid year.');
  if (kind === 'annual') return { kind, year, key: `A-${year}`, label: `Year ${year}`, from: `${year}-01-01`, to: `${year}-12-31` };
  if (kind === 'monthly') {
    const m = pick.month ?? 0;
    if (!Number.isInteger(m) || m < 1 || m > 12) throw new Error('Choose a month.');
    const mm = String(m).padStart(2, '0');
    const last = new Date(Date.UTC(year, m, 0)).getUTCDate();
    return { kind, year, month: m, key: `M-${year}-${mm}`, label: `${MONTHS[m - 1]} ${year}`, from: `${year}-${mm}-01`, to: `${year}-${mm}-${last}` };
  }
  if (kind !== 'termly' || !pick.term || !TERM_IDS.includes(pick.term)) throw new Error('Choose a term.');
  const bad = termsError(terms, year);
  if (bad) throw new Error(bad);
  const t = terms as Terms;
  const from = pick.term === 'T1' ? `${year}-01-01` : t[pick.term].start;
  const to = pick.term === 'T1' ? dayBefore(t.T2.start) : pick.term === 'T2' ? dayBefore(t.T3.start) : `${year}-12-31`;
  return { kind, year, term: pick.term, key: `T-${year}-${pick.term}`, label: `Term ${pick.term.slice(1)} ${year}`, from, to };
}

// ───────────────────────────────────────────────────────────── summaries
export interface ReportCharge { name: string; termKey: string; amountMinor: number; paidMinor: number; balanceMinor: number; headId?: string }
export interface ReportAccount { studentId: string; studentName: string; admissionNo: string; classCode: string; charges?: Record<string, ReportCharge> }
export type GroupBy = 'head' | 'class' | 'level' | 'student';
export interface ReportFilter { year?: string; term?: TermId; headKey?: string; classCode?: string; level?: string }
export interface ReportRow { key: string; label: string; students: number; billedMinor: number; paidMinor: number; balanceMinor: number }

export const headKeyOf = (heads: readonly FeeHead[], c: { name: string; headId?: string }): string => findHead(heads, c)?.id ?? `n:${normHeadName(c.name)}`;

export function summarise(accounts: readonly ReportAccount[], heads: readonly FeeHead[], levels: readonly string[], groupBy: GroupBy, f: ReportFilter = {}): { rows: ReportRow[]; total: ReportRow } {
  const rows = new Map<string, ReportRow & { ids: Set<string> }>();
  const total = { key: 'total', label: 'Total', students: 0, billedMinor: 0, paidMinor: 0, balanceMinor: 0 };
  const everyone = new Set<string>();
  for (const a of accounts) {
    const level = levelOf(a.classCode, levels) ?? a.classCode;
    if ((f.classCode && a.classCode !== f.classCode) || (f.level && level !== f.level)) continue;
    for (const c of Object.values(a.charges ?? {})) {
      const [year, term] = c.termKey.split('_');
      const headKey = headKeyOf(heads, c);
      if ((f.year && year !== f.year) || (f.term && term !== f.term) || (f.headKey && headKey !== f.headKey)) continue;
      const key = groupBy === 'head' ? headKey : groupBy === 'class' ? a.classCode : groupBy === 'level' ? level : a.studentId;
      const label = groupBy === 'head' ? findHead(heads, c)?.name ?? c.name : groupBy === 'student' ? `${a.studentName} (${a.admissionNo})` : key;
      const r = rows.get(key) ?? { key, label, students: 0, billedMinor: 0, paidMinor: 0, balanceMinor: 0, ids: new Set<string>() };
      r.ids.add(a.studentId); everyone.add(a.studentId);
      for (const x of [r, total]) { x.billedMinor += c.amountMinor; x.paidMinor += c.paidMinor; x.balanceMinor += c.balanceMinor; }
      rows.set(key, r);
    }
  }
  total.students = everyone.size;
  return {
    rows: [...rows.values()].map(({ ids, ...r }) => ({ ...r, students: ids.size })).sort((a, b) => b.balanceMinor - a.balanceMinor || a.label.localeCompare(b.label)),
    total,
  };
}
