/**
 * Shule Yangu fees. Every callable derives the school from the caller's own profile (school admin, or an approved bursar for
 * the accounting ones),
 * never from the request, and validates every input on the server. Fee data is written ONLY here (and by PAY when a payment
 * settles); Firestore rules deny all client writes to these collections.
 */
import { onCall, CallableRequest, HttpsError } from "firebase-functions/https";
import { deskDb as db, requireSchoolAdmin, writeAudit } from "../deskStore";
import { reservePayCode } from "./payCode";
import { classesOfLevel, levelOf } from "../shared/classLevels";
import { ensureHeads, loadPolicy, logActivity, requireFinance } from "../finance/access";
import { FeePolicy, findHead } from "../shared/feeBooks";
import { Charge, CustomItem, Override, StructureItem, TERM_KEY, classKey, desiredCharges, dueAtFromIso, reconcileTerm, validateItems } from "./feeData";

const REGION = "africa-south1";
const C = {
  settings: "schoolFeeSettings", structures: "feeStructures", overrides: "feeOverrides", accounts: "studentAccounts",
  students: "students", classStructures: "classStructures",
} as const;
const OPTS = { region: REGION, memory: "256MiB" as const, timeoutSeconds: 30, maxInstances: 10 };

type Req = CallableRequest<Record<string, unknown>>;
const bad = (msg: string): never => { throw new HttpsError("invalid-argument", msg); };
const str = (v: unknown, min: number, max: number, what: string): string => {
  const s = typeof v === "string" ? v.trim() : "";
  if (s.length < min || s.length > max) bad(`${what} must be ${min} to ${max} characters.`);
  return s;
};

interface Structure { classes: string[]; levels: string[] }
async function loadStructure(schoolId: string): Promise<Structure> {
  const cs = (await db.collection(C.classStructures).doc(schoolId).get()).data() as { classes?: string[]; levels?: string[] } | undefined;
  return { classes: cs?.classes ?? [], levels: cs?.levels ?? [] };
}
/** A class (a stream such as "Grade 6B") or a whole level ("Grade 6", every stream). */
async function requireClass(schoolId: string, classCode: unknown): Promise<string> {
  const code = str(classCode, 1, 40, "Class");
  const cs = await loadStructure(schoolId);
  if (!cs.classes.includes(code) && !cs.levels.includes(code)) bad("That class is not part of your school.");
  return code;
}
/** The structure a student follows for a term: their own stream's if it exists, otherwise their level's. */
export async function structureKeyFor(schoolId: string, termKey: string, classCode: string, cs?: Structure): Promise<string[]> {
  const s = cs ?? await loadStructure(schoolId);
  const lv = levelOf(classCode, s.levels);
  return [`${schoolId}_${termKey}_${classKey(classCode)}`, ...(lv && lv !== classCode ? [`${schoolId}_${termKey}_${classKey(lv)}`] : [])];
}
const termKeyOf = (v: unknown): string => (typeof v === "string" && TERM_KEY.test(v) ? v : bad("Choose a valid term."));

// ───────────────────────────────────────────────────────────────────────────────────────── cost sharing
/** The school chooses who carries the transaction cost. Required and explicit: no default is ever assumed. */
export const saveFeeSettings = onCall(OPTS, async (request: Req) => {
  const caller = await requireSchoolAdmin(request.auth);
  const pct = request.data?.parentSharePct;
  if (typeof pct !== "number" || !Number.isInteger(pct) || pct < 0 || pct > 100) bad("Choose who pays the transaction cost.");
  const ref = db.collection(C.settings).doc(caller.schoolId);
  const prev = (await ref.get()).data() as { payCode?: string; costChosenAt?: number } | undefined;
  const payCode = prev?.payCode || await reservePayCode(db, caller.schoolId);
  const now = Date.now();
  await ref.set({ parentSharePct: pct, payCode, costChosenAt: prev?.costChosenAt ?? now, updatedAt: now, updatedBy: caller.uid }, { merge: true });
  // Lets parents find the school by name in the Pay app (name + pay code only; nothing else is exposed).
  await db.collection("feeSchoolIndex").doc(caller.schoolId).set({ schoolId: caller.schoolId, name: caller.school.name, nameLower: caller.school.name.toLowerCase().trim(), payCode, updatedAt: now });
  await writeAudit({ source: "customer", action: "fee_cost_share_saved", entityCode: caller.schoolId, actorUid: caller.uid, outcome: "ok", details: { parentSharePct: pct } });
  return { ok: true, payCode };
});

// ───────────────────────────────────────────────────────────────────────────────────────── fee structures
export const saveFeeStructure = onCall({ ...OPTS, memory: "512MiB", timeoutSeconds: 120 }, async (request: Req) => {
  const caller = await requireFinance(request.auth);
  const termKey = termKeyOf(request.data?.termKey);
  const classCode = await requireClass(caller.schoolId, request.data?.classCode);
  let items: StructureItem[]; let dueAt: number;
  try { items = validateItems(request.data?.items); dueAt = dueAtFromIso(request.data?.dueDate); } catch (e) { return bad((e as Error).message); }
  const id = `${caller.schoolId}_${termKey}_${classKey(classCode)}`;
  const policy = await ensureHeads(caller.schoolId, items.map(i => i.name));
  items = items.map(it => { const head = findHead(policy.heads, it); return head ? { ...it, headId: head.id } : it; });
  const now = Date.now();
  const sref = db.collection(C.structures).doc(id);
  const wasPublished = !!((await sref.get()).data() as { publishedAt?: number | null } | undefined)?.publishedAt;
  await sref.set({ schoolId: caller.schoolId, termKey, classCode, items, dueAt, updatedAt: now, updatedBy: caller.uid, publishedAt: wasPublished ? now : null });
  // A structure that is already live stays live: edits reach every student in the class straight away (paid money is never touched).
  if (wasPublished) await publishStructureDoc(caller.schoolId, sref, { schoolId: caller.schoolId, termKey, classCode, items, dueAt }, termKey, now);
  await logActivity(caller, "structure_saved", `Saved ${classCode} fees for ${termKey.replace("_", " ")}`, { termKey, classCode, items: items.length });
  return { ok: true, id, live: wasPublished };
});

export interface StructureDoc { schoolId: string; termKey: string; classCode: string; items: StructureItem[]; dueAt: number }
export interface StudentDoc { name?: string; admissionNo?: string; classCode?: string; archived?: boolean }

/** Merge one term for one student into their account, in a transaction (PAY credits the same document when a payment settles). */
export async function applyStudent(schoolId: string, termKey: string, studentId: string, st: StudentDoc, structure: StructureDoc | null, override: Override | undefined, now: number, policy?: FeePolicy): Promise<void> {
  const rules = policy ?? await loadPolicy(schoolId);
  const aref = db.collection(C.accounts).doc(`${schoolId}_${studentId}`);
  const items = structure?.items ?? [];
  const desired = desiredCharges(termKey, items, structure?.dueAt ?? now, override);
  await db.runTransaction(async tx => {
    const snap = await tx.get(aref);
    const acc = (snap.data() ?? {}) as { charges?: Record<string, Charge>; creditMinor?: number; paidMinor?: number };
    const r = reconcileTerm(acc.charges, termKey, desired, acc.creditMinor ?? 0, rules);
    const fields = { schoolId, studentId, studentName: st.name ?? "", admissionNo: st.admissionNo ?? "", classCode: st.classCode ?? "", charges: r.charges, owedMinor: r.owedMinor, creditMinor: r.creditMinor, updatedAt: now };
    if (snap.exists) tx.update(aref, fields); else tx.set(aref, { ...fields, paidMinor: 0 });
  });
}

/** Applies one saved class structure to every active student in that class and stamps it published. Returns the student count. */
export async function publishStructureDoc(schoolId: string, ref: FirebaseFirestore.DocumentReference, s: StructureDoc, termKey: string, now: number): Promise<number> {
  const cs = await loadStructure(schoolId);
  let targets = [s.classCode];
  if (cs.levels.includes(s.classCode)) {
    // A level structure covers every stream under it, except streams that have their own structure for this term.
    const own = new Set((await db.collection(C.structures).where("schoolId", "==", schoolId).where("termKey", "==", termKey).get()).docs.map(d => (d.data() as StructureDoc).classCode));
    targets = classesOfLevel(s.classCode, cs.classes, cs.levels).filter(c => c === s.classCode || !own.has(c));
  }
  const roster: FirebaseFirestore.QueryDocumentSnapshot[] = [];
  for (let k = 0; k < targets.length; k += 30) {
    const part = await db.collection(C.students).where("schoolId", "==", schoolId).where("classCode", "in", targets.slice(k, k + 30)).limit(2000).get();
    roster.push(...part.docs.filter(d => !(d.data() as StudentDoc).archived));
  }
  const ovs = roster.length ? await db.getAll(...roster.map(d => db.collection(C.overrides).doc(`${schoolId}_${d.id}`))) : [];
  const ovBy = new Map(ovs.map(o => [o.id, o.data() as Override | undefined]));
  const policy = await loadPolicy(schoolId);
  for (let i = 0; i < roster.length; i += 10) {
    await Promise.all(roster.slice(i, i + 10).map(d => applyStudent(schoolId, termKey, d.id, d.data() as StudentDoc, s, ovBy.get(`${schoolId}_${d.id}`), now, policy)));
  }
  await ref.update({ publishedAt: now, publishedCount: roster.length });
  return roster.length;
}

export const publishFees = onCall({ ...OPTS, memory: "512MiB", timeoutSeconds: 300 }, async (request: Req) => {
  const caller = await requireFinance(request.auth);
  const termKey = termKeyOf(request.data?.termKey);
  const only = request.data?.classCode === undefined || request.data?.classCode === null ? null : await requireClass(caller.schoolId, request.data.classCode);
  let q = db.collection(C.structures).where("schoolId", "==", caller.schoolId).where("termKey", "==", termKey);
  if (only) q = q.where("classCode", "==", only);
  const structures = (await q.get()).docs;
  if (!structures.length) throw new HttpsError("failed-precondition", "Save the fee structure for that term first.");
  const now = Date.now();
  let students = 0;
  for (const sd of structures) students += await publishStructureDoc(caller.schoolId, sd.ref, sd.data() as StructureDoc, termKey, now);
  await logActivity(caller, "fees_published", `Published ${termKey.replace("_", " ")} fees to ${students} students`, { termKey, classes: structures.length, students });
  return { ok: true, classes: structures.length, students };
});

/** Per-student change: adjust or waive a class item, or add a custom item. Applied to that student's account straight away. */
export const saveStudentFeeOverride = onCall(OPTS, async (request: Req) => {
  const caller = await requireFinance(request.auth);
  const termKey = termKeyOf(request.data?.termKey);
  const studentId = str(request.data?.studentId, 3, 64, "Student");
  const stSnap = await db.collection(C.students).doc(studentId).get();
  const st = stSnap.data() as (StudentDoc & { schoolId?: string }) | undefined;
  if (!st || st.schoolId !== caller.schoolId || st.archived) throw new HttpsError("not-found", "Student not found.");
  const action = request.data?.action;
  const oref = db.collection(C.overrides).doc(`${caller.schoolId}_${studentId}`);
  const now = Date.now();
  const cur = ((await oref.get()).data() ?? {}) as Override;
  const next: Override = { adjust: { ...(cur.adjust ?? {}) }, custom: { ...(cur.custom ?? {}) } };
  const amount = request.data?.amountMinor;
  const money = (v: unknown, min: number): number => (typeof v === "number" && Number.isSafeInteger(v) && v >= min && v <= 1_000_000_000 ? v : bad("Enter a valid amount."));
  if (action === "adjust") {
    const itemId = str(request.data?.itemId, 1, 24, "Item");
    if (!/^[A-Za-z0-9_-]+$/.test(itemId)) bad("Invalid item.");
    next.adjust![`${termKey}|${itemId}`] = money(amount, 0);   // 0 waives the item for this student
  } else if (action === "clear") {
    delete next.adjust![`${termKey}|${str(request.data?.itemId, 1, 24, "Item")}`];
  } else if (action === "custom_add") {
    const id = `${now.toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
    next.custom![id] = { termKey, name: str(request.data?.name, 2, 60, "Name"), amountMinor: money(amount, 100), dueAt: dueAtFromIso(request.data?.dueDate) } satisfies CustomItem;
    await ensureHeads(caller.schoolId, [next.custom![id].name]);
  } else if (action === "custom_remove") {
    delete next.custom![str(request.data?.customId, 1, 24, "Item")];
  } else bad("Unknown action.");
  await oref.set({ schoolId: caller.schoolId, studentId, adjust: next.adjust, custom: next.custom, updatedAt: now, updatedBy: caller.uid });
  let found: StructureDoc | null = null;
  for (const key of await structureKeyFor(caller.schoolId, termKey, st.classCode ?? "")) {
    const snap = await db.collection(C.structures).doc(key).get();
    if (snap.exists) { found = snap.data() as StructureDoc; break; }
  }
  await applyStudent(caller.schoolId, termKey, studentId, st, found, next, now);
  await logActivity(caller, "override_saved", `${String(action).replace("_", " ")} for ${st.name ?? studentId}, ${termKey.replace("_", " ")}`, { studentId, termKey, action: String(action) });
  return { ok: true };
});
