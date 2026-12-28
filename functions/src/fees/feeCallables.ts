/**
 * Shule Yangu fees: admin-only callables. Every one derives the school from the caller's own profile (requireSchoolAdmin),
 * never from the request, and validates every input on the server. Fee data is written ONLY here (and by PAY when a payment
 * settles); Firestore rules deny all client writes to these collections.
 */
import { onCall, CallableRequest, HttpsError } from "firebase-functions/https";
import axios from "axios";
import { deskDb as db, requireSchoolAdmin, writeAudit, DESK_COLLECTIONS, isAlreadyExists } from "../deskStore";
import { connectedAgentCodes } from "../deskAgents";
import { DESK_TOP_CODE, OutboxSupportItem } from "../deskContract";
import { sendHostPinnacleSms, normalizeSmsPhone } from "../smsSender";
import { REGISTER_SECRETS_BUNDLE, bundleSecret } from "./secrets";
import { reservePayCode } from "./payCode";
import { classesOfLevel, levelOf } from "../shared/classLevels";
import { Charge, CustomItem, Override, StructureItem, TERM_KEY, classKey, desiredCharges, dueAtFromIso, reconcileTerm, validateItems } from "./feeData";

const REGION = "africa-south1";
const PAYSTACK = bundleSecret("PAYSTACK_SECRET_KEY");
const PAYSTACK_API = "https://api.paystack.co";
const HOLD_MS = 24 * 60 * 60 * 1000;
const MAX_SETTLEMENT_CHANGES_PER_DAY = 3;
const C = {
  settings: "schoolFeeSettings", settlement: "schoolSettlement", structures: "feeStructures", overrides: "feeOverrides", accounts: "studentAccounts",
  config: "platform_config", students: "students", classStructures: "classStructures",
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

/** Posts a note into the school's own Desk requests so its attached Desk agents see it (same outbox the Desk sweeper pulls). */
async function postDeskNote(schoolId: string, schoolName: string, supportAgents: Parameters<typeof connectedAgentCodes>[0], subject: string, message: string, idSuffix: string, requester: { name: string; phone: string }): Promise<void> {
  const agents = connectedAgentCodes(supportAgents);
  const item: OutboxSupportItem = {
    kind: "support", status: "new", entityCode: schoolId, entityName: schoolName, requesterName: requester.name, requesterPhone: requester.phone,
    category: "payments", subject: subject.slice(0, 120), message: message.slice(0, 1900), targetDeskCodes: agents.length ? agents : [DESK_TOP_CODE], createdAt: Date.now(),
  };
  try { await db.collection(DESK_COLLECTIONS.requests).doc(`${schoolId}_${idSuffix}`).create(item as unknown as Record<string, unknown>); } catch (e) { if (!isAlreadyExists(e)) throw e; }
}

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

// ───────────────────────────────────────────────────────────────────────────────────────── settlement account
let banksCache: { at: number; rows: Array<{ name: string; code: string; type: string }> } | null = null;
export const listFeeBanks = onCall({ ...OPTS, secrets: [REGISTER_SECRETS_BUNDLE] }, async (request: Req) => {
  await requireSchoolAdmin(request.auth);
  if (banksCache && Date.now() - banksCache.at < 3_600_000) return { banks: banksCache.rows };
  try {
    const res = await axios.get(`${PAYSTACK_API}/bank`, { params: { country: "kenya", perPage: 100 }, headers: { Authorization: `Bearer ${PAYSTACK.value()}` }, timeout: 15_000 });
    const rows = (Array.isArray(res.data?.data) ? res.data.data : []).filter((b: { active?: boolean }) => b.active !== false)
      .map((b: { name: string; code: string; type?: string }) => ({ name: String(b.name), code: String(b.code), type: String(b.type ?? "bank") }));
    banksCache = { at: Date.now(), rows };
    return { banks: rows };
  } catch { throw new HttpsError("unavailable", "We couldn't load the list of banks. Please try again."); }
});

/**
 * Creates or updates the school's Paystack subaccount (settlement destination). The account starts as `pending`: nothing can be
 * collected until Samuhia Desk verifies that the account belongs to the school AND a 24-hour hold has passed. Any later change
 * puts it back to pending, alerts the school's phone and raises a Desk request.
 */
export const saveSettlementAccount = onCall(
  { ...OPTS, secrets: [REGISTER_SECRETS_BUNDLE] },
  async (request: Req) => {
    const caller = await requireSchoolAdmin(request.auth);
    // Changing where fee money is paid needs a fresh sign-in.
    if (Date.now() / 1000 - Number((request.auth as any)?.token?.auth_time || 0) > 1800) {
      throw new HttpsError("failed-precondition", "For your security, sign out and sign in again before changing the payout account.");
    }
    const bankCode = str(request.data?.bankCode, 2, 20, "Bank");
    if (!/^[A-Za-z0-9_-]+$/.test(bankCode)) bad("Choose a bank from the list.");
    const accountNumber = str(request.data?.accountNumber, 4, 20, "Account number").replace(/\s+/g, "");
    if (!/^\d{4,20}$/.test(accountNumber)) bad("The account number must contain digits only.");
    const accountName = str(request.data?.accountName, 3, 80, "Account name");
    if (!/^[\p{L}\p{N} .,&'()\/-]+$/u.test(accountName)) bad("The account name has characters we can't accept.");

    const ref = db.collection(C.settlement).doc(caller.schoolId);
    const prev = (await ref.get()).data() as { subaccountCode?: string; changeLog?: number[] } | undefined;
    const now = Date.now();
    const recent = (prev?.changeLog ?? []).filter(t => now - t < HOLD_MS);
    if (recent.length >= MAX_SETTLEMENT_CHANGES_PER_DAY) throw new HttpsError("resource-exhausted", "The settlement account was changed too many times today. Please try again tomorrow.");

    const body = { business_name: accountName, settlement_bank: bankCode, account_number: accountNumber, percentage_charge: 0, description: `Shule Yangu fees: ${caller.school.name} (${caller.schoolId})`.slice(0, 120) };
    let subaccountCode = prev?.subaccountCode;
    try {
      const headers = { Authorization: `Bearer ${PAYSTACK.value()}`, "Content-Type": "application/json" };
      const res = subaccountCode
        ? await axios.put(`${PAYSTACK_API}/subaccount/${encodeURIComponent(subaccountCode)}`, body, { headers, timeout: 20_000 })
        : await axios.post(`${PAYSTACK_API}/subaccount`, body, { headers, timeout: 20_000 });
      const code = res.data?.data?.subaccount_code;
      if (!res.data?.status || typeof code !== "string" || !code.startsWith("ACCT_")) throw new Error(res.data?.message || "no subaccount code");
      subaccountCode = code;
    } catch (e) {
      const msg = (e as { response?: { data?: { message?: string } } })?.response?.data?.message || "";
      await writeAudit({ source: "customer", action: "settlement_save_failed", entityCode: caller.schoolId, actorUid: caller.uid, outcome: "error", errorCode: "paystack" });
      throw new HttpsError("failed-precondition", `We couldn't verify those account details${msg ? `: ${String(msg).slice(0, 100)}` : ""}. Please check them and try again.`);
    }

    const last4 = accountNumber.slice(-4);
    const holdUntil = now + HOLD_MS;
    await ref.set({ subaccountCode, bankCode, accountLast4: last4, accountName, status: "pending", changedAt: now, changedBy: caller.uid, holdUntil, verifiedAt: null, verifiedBy: null, changeLog: [...recent, now].slice(-5) });
    await db.collection(C.settings).doc(caller.schoolId).set({ settlementView: { status: "pending", bankCode, accountLast4: last4, accountName, holdUntil, changedAt: now } }, { merge: true });
    await postDeskNote(caller.schoolId, caller.school.name, caller.school.supportAgents,
      "[SETTLEMENT] Verify school payout account",
      `The school set or changed its fee payout account.\nAccount name given: ${accountName}\nBank code: ${bankCode}, account ending ${last4}.\nPlease confirm this account belongs to ${caller.school.name} (for example with the school's registration or a bank/Paybill confirmation), then reply here. Fee collection stays OFF until it is verified and a 24-hour hold has passed.`,
      `settle_${now}`, { name: caller.displayName, phone: caller.phone });
    try {
      const to = normalizeSmsPhone(caller.school.adminPhone || caller.school.phone || caller.phone || "");
      if (to) await sendHostPinnacleSms({ mobile: to, message: `Shule Yangu: the fee payout account for ${caller.school.name} was just changed (account ending ${last4}). Fees are on hold for 24 hours. If this was not you, contact Samuhia Desk immediately.`.slice(0, 300) });
    } catch (e) { console.warn("settlement alert SMS failed", e); }
    await writeAudit({ source: "customer", action: "settlement_saved", entityCode: caller.schoolId, actorUid: caller.uid, outcome: "ok", details: { bankCode, last4, created: !prev?.subaccountCode } });
    return { ok: true, status: "pending", holdUntil };
  },
);

/** Samuhia staff only (uids listed in platform_config/staff). Verifies or rejects a school's payout account. */
export const reviewSettlement = onCall(OPTS, async (request: Req) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "Sign in required.");
  const staff = (await db.collection(C.config).doc("staff").get()).data() as { uids?: string[] } | undefined;
  if (!staff?.uids?.includes(request.auth.uid)) throw new HttpsError("permission-denied", "Not allowed.");
  const schoolId = str(request.data?.schoolId, 3, 32, "School");
  if (!/^[A-Za-z0-9_-]+$/.test(schoolId)) bad("Invalid school.");
  const decision = request.data?.decision;
  if (decision !== "verify" && decision !== "reject") bad("Decision must be verify or reject.");
  const ref = db.collection(C.settlement).doc(schoolId);
  const cur = (await ref.get()).data() as { status?: string } | undefined;
  if (!cur) throw new HttpsError("not-found", "That school has no settlement account.");
  const now = Date.now();
  const status = decision === "verify" ? "verified" : "rejected";
  await ref.update({ status, verifiedAt: decision === "verify" ? now : null, verifiedBy: request.auth.uid, reviewNote: typeof request.data?.note === "string" ? request.data.note.slice(0, 300) : "" });
  await db.collection(C.settings).doc(schoolId).set({ settlementView: { status } }, { merge: true });
  await writeAudit({ source: "customer", action: `settlement_${status}`, entityCode: schoolId, actorUid: request.auth.uid, outcome: "ok" });
  return { ok: true, status };
});

// ───────────────────────────────────────────────────────────────────────────────────────── fee structures
export const saveFeeStructure = onCall({ ...OPTS, memory: "512MiB", timeoutSeconds: 120 }, async (request: Req) => {
  const caller = await requireSchoolAdmin(request.auth);
  const termKey = termKeyOf(request.data?.termKey);
  const classCode = await requireClass(caller.schoolId, request.data?.classCode);
  let items: StructureItem[]; let dueAt: number;
  try { items = validateItems(request.data?.items); dueAt = dueAtFromIso(request.data?.dueDate); } catch (e) { return bad((e as Error).message); }
  const id = `${caller.schoolId}_${termKey}_${classKey(classCode)}`;
  const now = Date.now();
  const sref = db.collection(C.structures).doc(id);
  const wasPublished = !!((await sref.get()).data() as { publishedAt?: number | null } | undefined)?.publishedAt;
  await sref.set({ schoolId: caller.schoolId, termKey, classCode, items, dueAt, updatedAt: now, updatedBy: caller.uid, publishedAt: wasPublished ? now : null });
  // A structure that is already live stays live: edits reach every student in the class straight away (paid money is never touched).
  if (wasPublished) await publishStructureDoc(caller.schoolId, sref, { schoolId: caller.schoolId, termKey, classCode, items, dueAt }, termKey, now);
  await writeAudit({ source: "customer", action: "fee_structure_saved", entityCode: caller.schoolId, actorUid: caller.uid, outcome: "ok", details: { termKey, classCode, items: items.length } });
  return { ok: true, id, live: wasPublished };
});

export interface StructureDoc { schoolId: string; termKey: string; classCode: string; items: StructureItem[]; dueAt: number }
export interface StudentDoc { name?: string; admissionNo?: string; classCode?: string; archived?: boolean }

/** Merge one term for one student into their account, in a transaction (PAY credits the same document when a payment settles). */
export async function applyStudent(schoolId: string, termKey: string, studentId: string, st: StudentDoc, structure: StructureDoc | null, override: Override | undefined, now: number): Promise<void> {
  const aref = db.collection(C.accounts).doc(`${schoolId}_${studentId}`);
  const items = structure?.items ?? [];
  const desired = desiredCharges(termKey, items, structure?.dueAt ?? now, override);
  await db.runTransaction(async tx => {
    const snap = await tx.get(aref);
    const acc = (snap.data() ?? {}) as { charges?: Record<string, Charge>; creditMinor?: number; paidMinor?: number };
    const r = reconcileTerm(acc.charges, termKey, desired, acc.creditMinor ?? 0);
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
  for (let i = 0; i < roster.length; i += 10) {
    await Promise.all(roster.slice(i, i + 10).map(d => applyStudent(schoolId, termKey, d.id, d.data() as StudentDoc, s, ovBy.get(`${schoolId}_${d.id}`), now)));
  }
  await ref.update({ publishedAt: now, publishedCount: roster.length });
  return roster.length;
}

export const publishFees = onCall({ ...OPTS, memory: "512MiB", timeoutSeconds: 300 }, async (request: Req) => {
  const caller = await requireSchoolAdmin(request.auth);
  const termKey = termKeyOf(request.data?.termKey);
  const only = request.data?.classCode === undefined || request.data?.classCode === null ? null : await requireClass(caller.schoolId, request.data.classCode);
  let q = db.collection(C.structures).where("schoolId", "==", caller.schoolId).where("termKey", "==", termKey);
  if (only) q = q.where("classCode", "==", only);
  const structures = (await q.get()).docs;
  if (!structures.length) throw new HttpsError("failed-precondition", "Save the fee structure for that term first.");
  const now = Date.now();
  let students = 0;
  for (const sd of structures) students += await publishStructureDoc(caller.schoolId, sd.ref, sd.data() as StructureDoc, termKey, now);
  await writeAudit({ source: "customer", action: "fees_published", entityCode: caller.schoolId, actorUid: caller.uid, outcome: "ok", details: { termKey, classes: structures.length, students } });
  return { ok: true, classes: structures.length, students };
});

/** Per-student change: adjust or waive a class item, or add a custom item. Applied to that student's account straight away. */
export const saveStudentFeeOverride = onCall(OPTS, async (request: Req) => {
  const caller = await requireSchoolAdmin(request.auth);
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
  await writeAudit({ source: "customer", action: "fee_override_saved", entityCode: caller.schoolId, actorUid: caller.uid, outcome: "ok", details: { studentId, termKey, action: String(action) } });
  return { ok: true };
});
