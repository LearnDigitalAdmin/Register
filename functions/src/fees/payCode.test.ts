import { test } from "node:test";
import assert from "node:assert/strict";
import { generatePayCode, checkPayCode, formatPayCode } from "./payCode";

test("generated codes pass their own check, in any common typing style", () => {
  for (let i = 0; i < 500; i++) {
    const c = generatePayCode();
    assert.equal(c.length, 6);
    assert.deepEqual(checkPayCode(c), { ok: true, code: c });
    assert.deepEqual(checkPayCode(formatPayCode(c).toLowerCase()), { ok: true, code: c });
    assert.deepEqual(checkPayCode(`sy ${c.slice(0, 3)} ${c.slice(3)}`), { ok: true, code: c });
  }
});

test("every single-character mistake and every neighbour swap is caught", () => {
  const A = "23456789ABCDEFGHJKLMNPQRSTUWXYZ";
  for (let n = 0; n < 60; n++) {
    const c = generatePayCode();
    for (let i = 0; i < 6; i++) for (const ch of A) if (ch !== c[i]) assert.equal(checkPayCode(c.slice(0, i) + ch + c.slice(i + 1)).ok, false);
    for (let i = 0; i < 5; i++) if (c[i] !== c[i + 1]) assert.equal(checkPayCode(c.slice(0, i) + c[i + 1] + c[i] + c.slice(i + 2)).ok, false);
  }
});

test("clear reasons for empty, wrong-format and wrong-check input", () => {
  assert.deepEqual(checkPayCode(""), { ok: false, reason: "empty" });
  assert.deepEqual(checkPayCode(undefined), { ok: false, reason: "empty" });
  assert.deepEqual(checkPayCode("SY-12345"), { ok: false, reason: "format" });   // 1 and 0 never appear in codes
  assert.deepEqual(checkPayCode("ABCDE"), { ok: false, reason: "format" });
});
