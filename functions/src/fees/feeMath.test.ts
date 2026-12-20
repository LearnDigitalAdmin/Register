import { test } from "node:test";
import assert from "node:assert/strict";
import { quote, DEFAULT_RATES, FeeMathError, serviceFeeMinor, previewTable } from "./feeMath";

const KES = (n: number) => Math.round(n * 100);

test("parent pays all, KES 10,000: parent pays 10,178, school gets exactly 10,000, we keep ~25", () => {
  const q = quote(KES(10_000), 100);
  assert.equal(q.serviceFeeMinor, KES(25));
  assert.equal(q.chargeMinor, KES(10_178));
  assert.equal(q.schoolNetMinor, KES(10_000));
  assert.equal(q.paystackFeeMinor, 15_267);          // 1.5% of 10,178.00, the whole amount charged
  assert.equal(q.platformNetMinor, 2_533);           // 25.33: our 25 plus the rounding gap
});

test("school pays all: parent pays the fee only; school gets fee minus Paystack and our fee", () => {
  const q = quote(KES(10_000), 0);
  assert.equal(q.parentExtraMinor, 0);
  assert.equal(q.chargeMinor, KES(10_000));
  assert.equal(q.schoolNetMinor, KES(10_000) - KES(150) - KES(25));
  assert.equal(q.platformNetMinor, KES(25));
});

test("split 50/50, KES 10,000: parent pays 10,089; our net is exactly the service fee", () => {
  const q = quote(KES(10_000), 50);
  assert.equal(q.parentExtraMinor, KES(89));
  assert.equal(q.platformNetMinor, KES(25));
  assert.equal(q.schoolNetMinor + q.platformNetMinor + q.paystackFeeMinor, q.chargeMinor);
});

test("any split percentage works, not just 50", () => {
  for (const pct of [10, 25, 30, 70, 90]) {
    const q = quote(KES(10_000), pct);
    assert.equal(q.platformNetMinor, KES(25), `pct ${pct}`);
    assert.ok(q.schoolNetMinor < KES(10_000) && q.schoolNetMinor > KES(9_825), `pct ${pct}`);
  }
});

test("service fee is capped at KES 200 from KES 80,000 up", () => {
  assert.equal(serviceFeeMinor(KES(79_999)), Math.round(KES(79_999) * 25 / 10_000));
  assert.equal(serviceFeeMinor(KES(80_000)), KES(200));
  assert.equal(serviceFeeMinor(KES(500_000)), KES(200));
});

test("money always adds up exactly and we never lose more than a cent, over a wide sweep", () => {
  for (const fee of [100, 5_000, 99_999, KES(1), KES(250), KES(1_234.56), KES(7_800), KES(15_500), KES(79_999), KES(120_000), KES(2_000_000)]) {
    for (const pct of [0, 1, 25, 33, 50, 67, 99, 100]) {
      let q;
      try { q = quote(fee, pct); } catch (e) { assert.ok(e instanceof FeeMathError); continue; }
      assert.equal(q.schoolNetMinor + q.platformNetMinor + q.paystackFeeMinor, q.chargeMinor, `sum ${fee}/${pct}`);
      assert.ok(q.schoolNetMinor <= fee && q.schoolNetMinor > 0, `school ${fee}/${pct}`);
      assert.ok(q.platformNetMinor >= q.serviceFeeMinor - 1, `platform ${fee}/${pct}`);
      assert.equal(q.parentExtraMinor % 100, 0, "whole shillings");
      assert.equal(q.splitChargeMinor, q.chargeMinor - q.schoolNetMinor);
    }
  }
});

test("rates come from settings: a 1.6% Paystack rate changes the quote", () => {
  const a = quote(KES(10_000), 100);
  const b = quote(KES(10_000), 100, { ...DEFAULT_RATES, paystackBps: 160 });
  assert.ok(b.chargeMinor > a.chargeMinor);
  assert.equal(b.schoolNetMinor, KES(10_000));
});

test("rejects bad input instead of guessing", () => {
  assert.throws(() => quote(50, 50), FeeMathError);
  assert.throws(() => quote(1.5, 50), FeeMathError);
  assert.throws(() => quote(KES(1_000), 101), FeeMathError);
  assert.throws(() => quote(KES(1_000), 33.3), FeeMathError);
  assert.throws(() => quote(KES(1_000), 50, { paystackBps: -1, serviceBps: 25, serviceCapMinor: 1 }), FeeMathError);
});

test("preview table lists parent-pays, the school's own split, and school-pays", () => {
  const t = previewTable(KES(10_000), 30);
  assert.deepEqual(t.map(r => r.quote.parentSharePct), [100, 30, 0]);
  assert.equal(previewTable(KES(10_000), null).length, 2);
});
