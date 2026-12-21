import { test } from "node:test";
import assert from "node:assert/strict";
import { desiredCharges, reconcileTerm, validateItems, classKey, dueAtFromIso, Charge } from "./feeData";

const KES = (n: number) => Math.round(n * 100);
const items = validateItems([{ name: "Tuition", amountMinor: KES(7000) }, { name: "Transport", amountMinor: KES(3000) }]);

test("items are validated and get stable ids", () => {
  assert.deepEqual(items.map(i => i.id), ["i1", "i2"]);
  assert.throws(() => validateItems([]));
  assert.throws(() => validateItems([{ name: "x", amountMinor: KES(10) }]));
  assert.throws(() => validateItems([{ name: "Tuition", amountMinor: 50 }]));
  assert.throws(() => validateItems([{ id: "a", name: "Tuition", amountMinor: 500 }, { id: "a", name: "Trip", amountMinor: 500 }]));
});

test("class items, student adjustments (waive / change) and custom items", () => {
  const d = desiredCharges("2027_T1", items, 100, { adjust: { "2027_T1|i2": 0, "2027_T1|i1": KES(5000) }, custom: { x1: { termKey: "2027_T1", name: "Trip", amountMinor: KES(800), dueAt: 50 } } });
  assert.deepEqual(Object.keys(d).sort(), ["2027_T1:c_x1", "2027_T1:i1"]);
  assert.equal(d["2027_T1:i1"].amountMinor, KES(5000)); assert.equal(d["2027_T1:i1"].source, "student");
  assert.equal(d["2027_T1:c_x1"].dueAt, 50);
});

test("first publish creates charges; republishing changes nothing", () => {
  const d = desiredCharges("2027_T1", items, 100);
  const a = reconcileTerm(undefined, "2027_T1", d);
  assert.equal(a.owedMinor, KES(10000));
  const b = reconcileTerm(a.charges, "2027_T1", d, a.creditMinor);
  assert.deepEqual(b, a);
});

test("a fee raised after part-payment keeps what was paid; a fee cut below what was paid becomes credit and is applied", () => {
  const d = desiredCharges("2027_T1", items, 100);
  const a = reconcileTerm(undefined, "2027_T1", d);
  a.charges["2027_T1:i1"].paidMinor = KES(7000); a.charges["2027_T1:i1"].balanceMinor = 0;
  const up = reconcileTerm(a.charges, "2027_T1", desiredCharges("2027_T1", [{ ...items[0], amountMinor: KES(8000) }, items[1]], 100));
  assert.equal(up.charges["2027_T1:i1"].balanceMinor, KES(1000)); assert.equal(up.owedMinor, KES(4000));
  const down = reconcileTerm(a.charges, "2027_T1", desiredCharges("2027_T1", [{ ...items[0], amountMinor: KES(6000) }, items[1]], 100));
  assert.equal(down.charges["2027_T1:i1"].balanceMinor, 0);
  assert.equal(down.charges["2027_T1:i2"].paidMinor, KES(1000));   // the KES 1,000 excess was applied to the next item
  assert.equal(down.creditMinor, 0); assert.equal(down.owedMinor, KES(2000));
});

test("removing an item deletes it if unpaid and keeps a settled record if paid; other terms are untouched", () => {
  const d = desiredCharges("2027_T1", items, 100);
  const a = reconcileTerm(undefined, "2027_T1", d);
  const other: Record<string, Charge> = { ...a.charges, "2027_T2:i1": { name: "Tuition", termKey: "2027_T2", amountMinor: KES(7000), paidMinor: 0, balanceMinor: KES(7000), dueAt: 900, source: "class" } };
  other["2027_T1:i1"].paidMinor = KES(2000); other["2027_T1:i1"].balanceMinor = KES(5000);
  const r = reconcileTerm(other, "2027_T1", {});
  assert.equal(r.charges["2027_T1:i1"].amountMinor, KES(2000)); assert.equal(r.charges["2027_T1:i1"].balanceMinor, 0);
  assert.equal(r.charges["2027_T1:i2"], undefined);
  assert.deepEqual(r.charges["2027_T2:i1"], other["2027_T2:i1"]);
});

test("helpers", () => {
  assert.equal(classKey(" Grade  4A "), "Grade-4A");
  assert.ok(dueAtFromIso("2027-02-28") > Date.parse("2027-02-28T12:00:00Z"));
  assert.throws(() => dueAtFromIso("28/02/2027"));
});
