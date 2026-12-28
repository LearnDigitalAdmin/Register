/** The bursar (or admin) orders the vote heads: it decides what a part-payment clears first. */
import { onCall, CallableRequest, HttpsError } from "firebase-functions/https";
import { deskDb as db } from "../deskStore";
import { Charge, StructureItem } from "../fees/feeData";
import { FeeHead, FeePolicy, MAX_HEADS, findHead, newHeadId, normHeadName, stampCharges } from "../shared/feeBooks";
import { HEADS_COL, loadPolicy, logActivity, requireFinance } from "./access";

export const saveFeePolicy = onCall({ region: "africa-south1", memory: "512MiB", timeoutSeconds: 540, maxInstances: 3 }, async (request: CallableRequest<{ heads?: unknown; mode?: unknown }>) => {
  const caller = await requireFinance(request.auth);
  const bad = (m: string): never => { throw new HttpsError("invalid-argument", m); };
  const mode = request.data?.mode === "head_first" ? "head_first" : request.data?.mode === "term_first" ? "term_first" : bad("Choose how payments are applied.");
  const raw = Array.isArray(request.data?.heads) ? (request.data!.heads as Partial<FeeHead>[]) : bad("Add at least one vote head.");
  if (!raw.length || raw.length > MAX_HEADS) bad(`List between 1 and ${MAX_HEADS} vote heads.`);

  const current = await loadPolicy(caller.schoolId);
  const heads: FeeHead[] = [];
  for (const h of raw) {
    const name = typeof h?.name === "string" ? h.name.trim().replace(/\s+/g, " ") : "";
    if (name.length < 2 || name.length > 60) bad("Each vote head needs a name of 2 to 60 characters.");
    if (heads.some((x) => normHeadName(x.name) === normHeadName(name))) bad(`"${name}" is listed twice.`);
    const known = current.heads.find((x) => x.id === h.id);
    if (known && !heads.some((x) => x.id === known.id)) heads.push({ id: known.id, name });
    else heads.push({ id: newHeadId(name, [...current.heads, ...heads]), name });
  }
  // Heads are never dropped: money already recorded against them must stay traceable.
  for (const h of current.heads) if (!heads.some((x) => x.id === h.id)) heads.push(h);
  const policy: FeePolicy = { heads: heads.slice(0, MAX_HEADS), mode, active: true };
  await db.collection(HEADS_COL).doc(caller.schoolId).set({ schoolId: caller.schoolId, ...policy, updatedAt: Date.now(), updatedBy: caller.uid });

  // Tag saved structures and every student account, so the new order applies from the next payment. Paid money does not move.
  const structures = (await db.collection("feeStructures").where("schoolId", "==", caller.schoolId).get()).docs;
  for (const s of structures) {
    const items = ((s.get("items") as StructureItem[] | undefined) ?? []).map((it) => {
      // Match on the old names first, so a renamed head keeps its items; the item then takes the new name.
      const headId = it.headId ?? findHead(current.heads, it)?.id;
      const head = findHead(policy.heads, { name: it.name, headId });
      return head ? { ...it, headId: head.id, name: head.name } : it;
    });
    await s.ref.update({ items });
  }
  const accounts = (await db.collection("studentAccounts").where("schoolId", "==", caller.schoolId).select().get()).docs;
  for (let i = 0; i < accounts.length; i += 20) {
    await Promise.all(accounts.slice(i, i + 20).map((a) => db.runTransaction(async (tx) => {
      const charges = (await tx.get(a.ref)).get("charges") as Record<string, Charge> | undefined;
      if (charges) tx.update(a.ref, { charges: stampCharges(policy, stampCharges(current, charges)) });
    })));
  }
  await logActivity(caller, "priority_saved", `Payment priority: ${policy.heads.map((h) => h.name).join(" > ")}`, { mode, accounts: accounts.length });
  return { ok: true, accounts: accounts.length };
});
