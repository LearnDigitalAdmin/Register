import { test } from "node:test";
import assert from "node:assert/strict";
import { Charge, reconcileTerm, reversePayment } from "../fees/feeData";
import { allocatePayment } from "../fees/ledger";
import { FeePolicy, addHeads, ledgerPeriod, summarise, termsError } from "../shared/feeBooks";
import { buildLedger } from "./exportData";

const heads = addHeads([], ["Food", "Tuition"]);
const policy = (mode: FeePolicy["mode"], active = true): FeePolicy => ({ heads, mode, active });
const want = (name: string, termKey: string, amountMinor: number, dueAt: number) => ({ name, termKey, amountMinor, dueAt, source: "class" as const });
const account = (p: FeePolicy) => {
  const t1 = reconcileTerm({}, "2026_T1", { a: want("Tuition", "2026_T1", 1000, 1), b: want("Food", "2026_T1", 500, 2) }, 0, p).charges;
  return reconcileTerm(t1, "2026_T2", { c: want("Food", "2026_T2", 300, 3) }, 0, p).charges;
};
const order = (p: FeePolicy) => allocatePayment(Object.entries(account(p)).map(([id, c]) => ({ id, ...c })), 1800).allocations.map((x) => x.itemId);

test("payment order follows the school's priority", () => {
  assert.deepEqual(order(policy("term_first", false)), ["a", "b", "c"]); // no priority saved: oldest due first, as before
  assert.deepEqual(order(policy("term_first")), ["b", "a", "c"]);
  assert.deepEqual(order(policy("head_first")), ["b", "c", "a"]);
});

test("voiding restores balances, including money since moved as credit", () => {
  const before = account(policy("term_first"));
  const paid: Record<string, Charge> = JSON.parse(JSON.stringify(before));
  paid.b.paidMinor = 500; paid.b.balanceMinor = 0; paid.a.paidMinor = 200; paid.a.balanceMinor = 800;
  const back = reversePayment(paid, 100, 800, [{ itemId: "b", appliedMinor: 500 }, { itemId: "a", appliedMinor: 200 }]);
  assert.equal(back.owedMinor, 1800);
  assert.equal(back.creditMinor, 0);
  const moved = reversePayment(paid, 0, 500, [{ itemId: "gone", appliedMinor: 500 }]);
  assert.equal(Object.values(moved.charges).reduce((n, c) => n + c.paidMinor, 0), 200);
});

test("term ledgers cover the whole year without gaps", () => {
  const terms = { T1: { start: "2026-01-05", end: "2026-04-03" }, T2: { start: "2026-04-27", end: "2026-07-31" }, T3: { start: "2026-08-24", end: "2026-10-23" } };
  assert.equal(termsError(terms, 2026), null);
  const [a, b, c] = (["T1", "T2", "T3"] as const).map((term) => ledgerPeriod("termly", 2026, { term }, terms));
  assert.deepEqual([a.from, a.to, b.from, b.to, c.from, c.to], ["2026-01-01", "2026-04-26", "2026-04-27", "2026-08-23", "2026-08-24", "2026-12-31"]);
  assert.equal(ledgerPeriod("monthly", 2028, { month: 2 }).to, "2028-02-29");
  assert.throws(() => ledgerPeriod("termly", 2026, { term: "T1" }, {}));
});

test("ledger cash book splits receipts by vote head, excludes voids, and summaries agree", () => {
  const charges = account(policy("term_first"));
  charges.b.paidMinor = 500; charges.b.balanceMinor = 0;
  const accounts = [{ studentId: "s", studentName: "Amina", admissionNo: "1", classCode: "Grade 4", charges }];
  const pay = (status: string, receiptNo: string) => ({ status, feeMinor: 500, dayKey: "2026-02-01", receiptNo, studentId: "s", method: "cash" });
  const sheets = buildLedger({
    schoolName: "S", period: ledgerPeriod("annual", 2026, {}), preparedBy: "B", now: 0, heads, levels: ["Grade 4"], accounts,
    payments: [pay("success", "R1"), pay("voided", "R2")], receipts: new Map([["R1", { allocations: [{ itemId: "b", name: "Food", appliedMinor: 500 }] }]]),
  });
  const book = sheets.find((s) => s.name === "Cash book")!.rows;
  assert.deepEqual(book[0].slice(7, 10), ["Amount (KES)", "Food", "Advance / credit"]);
  assert.deepEqual(book.at(-1)!.slice(7, 10), [5, 5, 0]);
  const total = summarise(accounts, heads, ["Grade 4"], "head").total;
  assert.deepEqual([total.billedMinor, total.paidMinor, total.balanceMinor, total.students], [1800, 500, 1300, 1]);
});
