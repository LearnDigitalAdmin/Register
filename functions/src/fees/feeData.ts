/**
 * Pure fee-data rules: what a student should be charged for a term, and how that is merged into the student's account without
 * ever losing a payment. All amounts are integer cents. No Firestore here, so every rule is unit-tested.
 */
import { allocatePayment } from "./ledger";
import { FeePolicy, EMPTY_POLICY, stampCharges } from "../shared/feeBooks";

export interface StructureItem { id: string; name: string; amountMinor: number; headId?: string }
export interface Charge { name: string; termKey: string; amountMinor: number; paidMinor: number; balanceMinor: number; dueAt: number; source: "class" | "student"; headId?: string; rank?: number; settled?: boolean }
export interface CustomItem { termKey: string; name: string; amountMinor: number; dueAt: number }
export interface Override {
  /** `${termKey}|${itemId}` -> amount in cents for THIS student (0 waives the item). */
  adjust?: Record<string, number>;
  /** Extra items for this student only, keyed by their id. */
  custom?: Record<string, CustomItem>;
}

export const TERM_KEY = /^\d{4}_T[1-3]$/;
export const classKey = (classCode: string): string => classCode.trim().replace(/\s+/g, "-");
export const chargeId = (termKey: string, itemId: string): string => `${termKey}:${itemId}`;

export function validateItems(items: unknown): StructureItem[] {
  if (!Array.isArray(items) || items.length === 0 || items.length > 30) throw new Error("Add between 1 and 30 fee items.");
  const seen = new Set<string>();
  return items.map((raw, i) => {
    const it = raw as Partial<StructureItem>;
    const name = typeof it.name === "string" ? it.name.trim() : "";
    if (name.length < 2 || name.length > 60) throw new Error("Each fee item needs a name of 2 to 60 characters.");
    if (!Number.isSafeInteger(it.amountMinor) || (it.amountMinor as number) < 100 || (it.amountMinor as number) > 1_000_000_000) throw new Error(`"${name}": amount must be between KES 1 and KES 10,000,000.`);
    const id = typeof it.id === "string" && /^[A-Za-z0-9_-]{1,24}$/.test(it.id) ? it.id : `i${i + 1}`;
    if (seen.has(id)) throw new Error("Fee item ids must be unique.");
    seen.add(id);
    return { id, name, amountMinor: it.amountMinor as number };
  });
}

/** What the student should owe for ONE term: the class items with this student's adjustments, plus their custom items. */
export function desiredCharges(termKey: string, items: StructureItem[], classDueAt: number, override?: Override): Record<string, Omit<Charge, "paidMinor" | "balanceMinor">> {
  const out: Record<string, Omit<Charge, "paidMinor" | "balanceMinor">> = {};
  for (const it of items) {
    const adj = override?.adjust?.[`${termKey}|${it.id}`];
    const amount = adj === undefined ? it.amountMinor : adj;
    if (!Number.isSafeInteger(amount) || amount < 0) continue;
    if (amount === 0) continue; // waived
    out[chargeId(termKey, it.id)] = { name: it.name, termKey, amountMinor: amount, dueAt: classDueAt, source: adj === undefined ? "class" : "student", ...(it.headId ? { headId: it.headId } : {}) };
  }
  for (const [id, c] of Object.entries(override?.custom ?? {})) {
    if (c.termKey !== termKey || !Number.isSafeInteger(c.amountMinor) || c.amountMinor <= 0) continue;
    out[chargeId(termKey, `c_${id}`)] = { name: c.name, termKey, amountMinor: c.amountMinor, dueAt: c.dueAt || classDueAt, source: "student" };
  }
  return out;
}

export interface Reconciled { charges: Record<string, Charge>; creditMinor: number; owedMinor: number }

/**
 * Merge one term's desired charges into the account.
 *  - new item: added with nothing paid
 *  - changed amount: balance = new amount - paid; if the new amount is below what was already paid, the excess becomes credit
 *  - item no longer wanted: removed if nothing was paid; otherwise kept as a settled record of what was paid
 * Credit is then applied to what is still owed, oldest first. Other terms are never touched.
 */
export function reconcileTerm(current: Record<string, Charge> | undefined, termKey: string, wanted: Record<string, Omit<Charge, "paidMinor" | "balanceMinor">>, creditMinor = 0, policy: FeePolicy = EMPTY_POLICY): Reconciled {
  const existing = stampCharges(policy, current ?? {});
  const desired = stampCharges(policy, wanted);
  const charges: Record<string, Charge> = {};
  let credit = creditMinor;
  for (const [id, c] of Object.entries(existing)) {
    if (c.termKey !== termKey) { charges[id] = c; continue; }
    const want = desired[id];
    if (!want) {
      if (c.paidMinor > 0) charges[id] = { ...c, amountMinor: c.paidMinor, balanceMinor: 0, settled: true };
      continue;
    }
    let paid = c.paidMinor;
    if (paid > want.amountMinor) { credit += paid - want.amountMinor; paid = want.amountMinor; }
    const tag = !want.headId && c.headId ? { headId: c.headId, ...(c.rank === undefined ? {} : { rank: c.rank }) } : {};
    charges[id] = { ...want, ...tag, paidMinor: paid, balanceMinor: want.amountMinor - paid };
  }
  for (const [id, want] of Object.entries(desired)) if (!charges[id]) charges[id] = { ...want, paidMinor: 0, balanceMinor: want.amountMinor };

  if (credit > 0) {
    const open = Object.entries(charges).map(([id, c]) => ({ id, dueAt: c.dueAt, rank: c.rank, balanceMinor: c.balanceMinor })).filter(i => i.balanceMinor > 0);
    if (open.length) {
      const r = allocatePayment(open, credit);
      for (const a of r.allocations) { charges[a.itemId].paidMinor += a.appliedMinor; charges[a.itemId].balanceMinor = a.remainingMinor; }
      credit = r.creditMinor;
    }
  }
  const owedMinor = Object.values(charges).reduce((n, c) => n + Math.max(0, c.balanceMinor), 0);
  return { charges, creditMinor: credit, owedMinor };
}

/**
 * Takes a voided payment back off the account. It unwinds the items the receipt names, then unused credit, and finally
 * (when that money has since been moved onto other items) whatever would have been paid last.
 */
export function reversePayment(current: Record<string, Charge>, creditMinor: number, amountMinor: number, allocations: { itemId: string; appliedMinor: number }[]): Reconciled & { creditTakenMinor: number } {
  const charges: Record<string, Charge> = JSON.parse(JSON.stringify(current));
  let left = amountMinor;
  const take = (c: Charge, max: number): void => { const n = Math.min(left, max, c.paidMinor); c.paidMinor -= n; left -= n; };
  for (const a of allocations) if (charges[a.itemId]) take(charges[a.itemId], a.appliedMinor);
  const creditTakenMinor = Math.min(creditMinor, left);
  left -= creditTakenMinor;
  for (const c of Object.values(charges).sort((a, b) => (b.rank ?? 0) - (a.rank ?? 0) || b.dueAt - a.dueAt)) take(c, left);
  for (const [id, c] of Object.entries(charges)) {
    if (c.settled) { if (c.paidMinor === 0) delete charges[id]; else c.amountMinor = c.paidMinor; }
    if (charges[id]) c.balanceMinor = Math.max(0, c.amountMinor - c.paidMinor);
  }
  const owedMinor = Object.values(charges).reduce((n, c) => n + c.balanceMinor, 0);
  return { charges, creditMinor: creditMinor - creditTakenMinor, creditTakenMinor, owedMinor };
}

export function dueAtFromIso(iso: unknown): number {
  if (typeof iso !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) throw new Error("Enter the due date as a valid date.");
  const t = Date.parse(`${iso}T23:59:59+03:00`);
  if (!Number.isFinite(t)) throw new Error("Enter the due date as a valid date.");
  return t;
}
