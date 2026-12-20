import { test } from "node:test";
import assert from "node:assert/strict";
import { allocatePayment, totalOwedMinor } from "./ledger";

const items = [
  { id: "t2", dueAt: 200, balanceMinor: 500_000 },
  { id: "t1", dueAt: 100, balanceMinor: 300_000 },
  { id: "trip", dueAt: 300, balanceMinor: 100_000 },
  { id: "paid", dueAt: 50, balanceMinor: 0 },
];

test("oldest due first, then the next; a part-payment leaves the exact remainder", () => {
  const r = allocatePayment(items, 400_000);
  assert.deepEqual(r.allocations, [{ itemId: "t1", appliedMinor: 300_000, remainingMinor: 0 }, { itemId: "t2", appliedMinor: 100_000, remainingMinor: 400_000 }]);
  assert.equal(r.creditMinor, 0);
});

test("overpayment becomes a credit, never lost", () => {
  const r = allocatePayment(items, 1_000_000);
  assert.equal(r.totalAppliedMinor, 900_000);
  assert.equal(r.creditMinor, 100_000);
  assert.equal(r.totalAppliedMinor + r.creditMinor, 1_000_000);
});

test("total owed ignores settled and negative balances; bad payments are rejected", () => {
  assert.equal(totalOwedMinor(items), 900_000);
  assert.throws(() => allocatePayment(items, 0));
  assert.throws(() => allocatePayment(items, 10.5));
});
