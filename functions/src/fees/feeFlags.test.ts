import { test } from "node:test";
import assert from "node:assert/strict";
import { buildDeskItems, flagId } from "./feeFlags";

const NOW = Date.UTC(2026, 11, 20, 9, 0, 0);
const input = {
  kind: "pay_code_not_unique" as const, payCodeEntered: "SY-7K4M2Q", admissionNoEntered: "1042", payerPhone: "+254712345678",
  schools: [
    { schoolId: "11111111", name: "Greenfield Primary", supportAgents: { "COG-0007": { addedAt: 1 } } },
    { schoolId: "22222222", name: "Greenfields Academy" },
  ], now: NOW,
};

test("one desk request per school, in the Desk contract's shape, to that school's own agents (top desk if none)", () => {
  const items = buildDeskItems("abc", input);
  assert.equal(items.length, 2);
  assert.deepEqual(items[0].item.targetDeskCodes, ["COG-0007"]);
  assert.deepEqual(items[1].item.targetDeskCodes, ["COG-0000"]);
  for (const { item } of items) {
    assert.equal(item.kind, "support"); assert.equal(item.status, "new"); assert.equal(item.category, "payments");
    assert.ok(item.subject.startsWith("[FEE FLAG]") && item.subject.length <= 120 && item.message.length <= 2000);
  }
});

test("a school's request never contains the other school's name, code or the payer's full number", () => {
  const [a, b] = buildDeskItems("abc", input);
  assert.ok(!a.item.message.includes("Greenfields Academy") && !a.item.message.includes("22222222"));
  assert.ok(!b.item.message.includes("Greenfield Primary") && !b.item.message.includes("11111111"));
  assert.ok(!a.item.message.includes("254712345678") && a.item.message.includes("5678"));
});

test("the same problem on the same day gets the same id; another day or another payer does not", () => {
  const id = flagId(input, NOW);
  assert.equal(flagId(input, NOW + 3_600_000), id);
  assert.notEqual(flagId(input, NOW + 86_400_000), id);
  assert.notEqual(flagId({ ...input, payerPhone: "+254700000000" }, NOW), id);
});
