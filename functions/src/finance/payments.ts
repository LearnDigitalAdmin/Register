/**
 * Payments received outside Paystack (cash, bank, cheque, direct M-PESA), receipt re-sends and voids. Receipts use the same
 * records PAY writes for online payments, so balances, ledgers, parent portals and receipt verification treat both alike.
 */
import { randomInt } from "node:crypto";
import { onCall, CallableRequest, HttpsError } from "firebase-functions/https";
import { deskDb as db } from "../deskStore";
import { REGISTER_SECRETS_BUNDLE } from "../fees/secrets";
import { callPay } from "../fees/feeExtras";
import { allocatePayment } from "../fees/ledger";
import { Charge, reversePayment } from "../fees/feeData";
import { normalizeSmsPhone } from "../smsSender";
import { FinanceCaller, logActivity, requireFinance } from "./access";

const OPTS = { region: "africa-south1", memory: "256MiB" as const, timeoutSeconds: 60, maxInstances: 10, secrets: [REGISTER_SECRETS_BUNDLE] };
export const METHODS: Record<string, string> = { cash: "Cash", bank: "Bank deposit", cheque: "Cheque", mpesa: "M-PESA (direct)", other: "Other" };
const DAY = 86_400_000;
const VOID_WINDOW = DAY;
const RESEND_GAP = 10 * 60_000;
const MAX_RESENDS = 5;
const ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUWXYZ";
const rand = (n: number): string => Array.from({ length: n }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");

type Req = CallableRequest<Record<string, unknown>>;
const bad = (m: string): never => { throw new HttpsError("invalid-argument", m); };
const text = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
const kes = (minor: number): string => `KES ${(minor / 100).toLocaleString("en-KE")}`;
const eatDay = (ms: number): string => new Date(ms + 3 * 3_600_000).toISOString().slice(0, 10);

interface Account { charges?: Record<string, Charge>; creditMinor?: number; paidMinor?: number }

/** Best effort: PAY also picks queued notifications up every 10 minutes, so a failure here only delays the SMS. */
async function sendNow(schoolId: string, notificationId: string): Promise<boolean> {
  try { return (await callPay("adminNotify", { schoolId, notificationId })).ok === true; }
  catch { return false; }
}

export const recordManualPayment = onCall(OPTS, async (request: Req) => {
  const caller = await requireFinance(request.auth);
  const d = request.data ?? {};
  const studentId = text(d.studentId);
  const amount = d.amountMinor;
  const method = text(d.method);
  const externalRef = text(d.externalRef).toUpperCase().replace(/\s+/g, "");
  const note = text(d.note);
  const requestId = text(d.requestId);
  const paidOn = text(d.paidOn);
  const now = Date.now();
  if (!/^[A-Za-z0-9_-]{3,64}$/.test(studentId)) bad("Choose a student.");
  if (typeof amount !== "number" || !Number.isSafeInteger(amount) || amount < 100 || amount > 1_000_000_000) bad("Enter an amount between KES 1 and KES 10,000,000.");
  const paid = amount as number;
  if (!METHODS[method]) bad("Choose how the money was paid.");
  if (method !== "cash" && !/^[A-Z0-9/.-]{3,40}$/.test(externalRef)) bad("Enter the slip, cheque or transaction number (3 to 40 letters and numbers).");
  if (externalRef && !/^[A-Z0-9/.-]{3,40}$/.test(externalRef)) bad("The reference can only contain letters, numbers, / . and -.");
  if (note.length > 160) bad("Keep the note under 160 characters.");
  if (!/^[A-Za-z0-9-]{8,40}$/.test(requestId)) bad("Please reopen the form and try again.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(paidOn) || paidOn > eatDay(now) || paidOn < eatDay(now - 366 * DAY)) bad("The payment date must be today or within the past year.");
  const paidAt = paidOn === eatDay(now) ? now : Date.parse(`${paidOn}T12:00:00+03:00`);
  if (!Number.isFinite(paidAt)) bad("Enter a valid payment date.");

  const stSnap = await db.collection("students").doc(studentId).get();
  const st = stSnap.data() as { schoolId?: string; name?: string; admissionNo?: string; classCode?: string; parentPhone?: string; parentWhatsApp?: string } | undefined;
  if (!st || st.schoolId !== caller.schoolId) throw new HttpsError("not-found", "Student not found.");

  const reference = `MAN_${caller.schoolId}_${requestId}`;
  const pref = db.collection("feePayments").doc(reference);
  const aref = db.collection("studentAccounts").doc(`${caller.schoolId}_${studentId}`);
  const xref = externalRef && method !== "cash" ? db.collection("feeExternalRefs").doc(`${caller.schoolId}_${method}_${externalRef.replace(/\//g, "~")}`) : null;
  const receiptNo = `SYR-${eatDay(now).slice(2, 4)}${eatDay(now).slice(5, 7)}-${rand(6)}`;
  const sendReceipt = d.sendReceipt === true;

  const result = await db.runTransaction(async (tx) => {
    const [p, a, x] = await Promise.all([tx.get(pref), tx.get(aref), xref ? tx.get(xref) : null]);
    if (p.exists) return { receiptNo: String(p.get("receiptNo")), repeat: true };
    if (x?.exists) throw new HttpsError("already-exists", `That reference is already recorded on receipt ${String(x.get("receiptNo"))}.`);
    const acc = (a.data() ?? {}) as Account;
    const charges: Record<string, Charge> = JSON.parse(JSON.stringify(acc.charges ?? {}));
    // The bursar may direct this payment to one item first; the rest follows the school's priority.
    const first = text(d.chargeId);
    const r = allocatePayment(Object.entries(charges).map(([id, c]) => ({ id, dueAt: c.dueAt, rank: id === first ? -1 : c.rank, balanceMinor: c.balanceMinor })), paid);
    for (const al of r.allocations) { charges[al.itemId].paidMinor += al.appliedMinor; charges[al.itemId].balanceMinor = al.remainingMinor; }
    const owedMinor = Object.values(charges).reduce((n, c) => n + Math.max(0, c.balanceMinor), 0);
    const fields = { charges, owedMinor, creditMinor: (acc.creditMinor ?? 0) + r.creditMinor, paidMinor: (acc.paidMinor ?? 0) + r.totalAppliedMinor, lastPaymentAt: now };
    if (a.exists) tx.update(aref, fields);
    else tx.set(aref, { ...fields, schoolId: caller.schoolId, studentId, studentName: st.name ?? "", admissionNo: st.admissionNo ?? "", classCode: st.classCode ?? "", updatedAt: now });
    const dayKey = eatDay(paidAt), monthKey = dayKey.slice(0, 7);
    tx.create(pref, {
      reference, schoolId: caller.schoolId, studentId, status: "success", initiatedBy: "manual", method, externalRef, note, payerPhone: "",
      feeMinor: paid, chargeMinor: paid, receiptNo, createdAt: now, paidAt, dayKey, monthKey, recordedBy: caller.uid, recordedByName: caller.name,
    });
    tx.create(db.collection("feeReceipts").doc(receiptNo), {
      receiptNo, verifyCode: rand(8), reference, schoolId: caller.schoolId, schoolName: caller.school.name, studentId,
      studentName: st.name ?? "", admissionNo: st.admissionNo ?? "", classCode: st.classCode ?? "", amountMinor: paid, parentExtraMinor: 0, chargedMinor: paid,
      allocations: r.allocations.map((al) => ({ itemId: al.itemId, name: charges[al.itemId].name, appliedMinor: al.appliedMinor })),
      creditAddedMinor: r.creditMinor, balanceAfterMinor: owedMinor, payerPhoneLast4: "",
      methodLabel: `${METHODS[method]}${externalRef ? ` ${externalRef}` : ""}`, paidAt, dayKey, monthKey,
    });
    if (xref) tx.create(xref, { schoolId: caller.schoolId, receiptNo, reference, createdAt: now });
    if (sendReceipt) {
      const phone = normalizeSmsPhone(st.parentPhone || st.parentWhatsApp || "");
      tx.create(db.collection("feeNotifications").doc(reference), {
        kind: "receipt", status: "queued", to: phone ? `+${phone}` : "", receiptNo, schoolId: caller.schoolId, studentId, createdAt: now,
      });
    }
    return { receiptNo, repeat: false };
  });

  let smsSent = false;
  if (!result.repeat) {
    await logActivity(caller, "manual_payment", `${METHODS[method]} ${kes(paid)} for ${st.name ?? studentId}, receipt ${result.receiptNo}`, { studentId, reference });
    if (sendReceipt) smsSent = await sendNow(caller.schoolId, reference);
  }
  return { ok: true, reference, receiptNo: result.receiptNo, smsSent };
});

async function ownPayment(caller: FinanceCaller, raw: unknown) {
  const reference = text(raw);
  if (!/^(MAN|SFP)_[A-Za-z0-9_-]{4,80}$/.test(reference)) bad("Choose a payment.");
  const ref = db.collection("feePayments").doc(reference);
  const data = (await ref.get()).data();
  if (!data || data.schoolId !== caller.schoolId) throw new HttpsError("not-found", "Payment not found.");
  return { ref, reference, data };
}

/** Texts the receipt link to the parent again. PAY charges the school's message tokens as for any receipt. */
export const sendFeeReceipt = onCall(OPTS, async (request: Req) => {
  const caller = await requireFinance(request.auth);
  const { ref, reference, data } = await ownPayment(caller, request.data?.reference);
  if (data.status !== "success" || !data.receiptNo) throw new HttpsError("failed-precondition", "There is no receipt for this payment.");
  const now = Date.now();
  const n = await db.runTransaction(async (tx) => {
    const p = await tx.get(ref);
    const count = Number(p.get("resends") ?? 0);
    if (count >= MAX_RESENDS) throw new HttpsError("resource-exhausted", "This receipt has been re-sent the maximum number of times.");
    if (now - Number(p.get("resentAt") ?? 0) < RESEND_GAP) throw new HttpsError("resource-exhausted", "This receipt was just sent. Wait 10 minutes before sending it again.");
    tx.update(ref, { resends: count + 1, resentAt: now });
    tx.create(db.collection("feeNotifications").doc(`${reference}_r${count + 1}`), {
      kind: "receipt", status: "queued", adminAlert: false, to: String(data.payerPhone || ""), receiptNo: data.receiptNo,
      schoolId: caller.schoolId, studentId: data.studentId, createdAt: now,
    });
    return count + 1;
  });
  const smsSent = await sendNow(caller.schoolId, `${reference}_r${n}`);
  await logActivity(caller, "receipt_sent", `Re-sent receipt ${data.receiptNo}`, { reference });
  return { ok: true, smsSent };
});

/** Only manually recorded payments can be voided. A bursar may void their own entry for 24 hours; after that the admin does. */
export const voidFeePayment = onCall(OPTS, async (request: Req) => {
  const caller = await requireFinance(request.auth);
  const reason = text(request.data?.reason);
  if (reason.length < 5 || reason.length > 200) bad("Give the reason in 5 to 200 characters.");
  const { ref, reference } = await ownPayment(caller, request.data?.reference);
  const now = Date.now();
  const voided = await db.runTransaction(async (tx) => {
    const p = (await tx.get(ref)).data()!;
    if (p.initiatedBy !== "manual") throw new HttpsError("failed-precondition", "Online payments cannot be voided. The money has already moved.");
    if (p.status !== "success") throw new HttpsError("failed-precondition", "This payment is already voided.");
    if (caller.role === "bursar" && (p.recordedBy !== caller.uid || now - Number(p.createdAt) > VOID_WINDOW)) {
      throw new HttpsError("permission-denied", "Ask the school admin to void this payment.");
    }
    const aref = db.collection("studentAccounts").doc(`${caller.schoolId}_${p.studentId}`);
    const rref = db.collection("feeReceipts").doc(String(p.receiptNo));
    const nref = db.collection("feeNotifications").doc(reference);
    const [a, r, n] = await Promise.all([tx.get(aref), tx.get(rref), tx.get(nref)]);
    const acc = (a.data() ?? {}) as Account;
    const out = reversePayment(acc.charges ?? {}, acc.creditMinor ?? 0, Number(p.feeMinor), r.get("allocations") ?? []);
    tx.update(aref, {
      charges: out.charges, owedMinor: out.owedMinor, creditMinor: out.creditMinor,
      paidMinor: Math.max(0, (acc.paidMinor ?? 0) - (Number(p.feeMinor) - out.creditTakenMinor)),
    });
    tx.update(ref, { status: "voided", voidedAt: now, voidedBy: caller.uid, voidedByName: caller.name, voidReason: reason });
    // Keep the receipt as evidence, but take it out of the live set so it no longer verifies or shows to parents.
    tx.set(db.collection("feeVoids").doc(reference), { ...(r.data() ?? {}), schoolId: caller.schoolId, voidedAt: now, voidReason: reason });
    tx.delete(rref);
    if (p.externalRef && p.method !== "cash") tx.delete(db.collection("feeExternalRefs").doc(`${caller.schoolId}_${p.method}_${String(p.externalRef).replace(/\//g, "~")}`));
    if (n.exists && n.get("status") !== "sent") tx.update(nref, { status: "cancelled" });
    return { receiptNo: String(p.receiptNo), amount: Number(p.feeMinor) };
  });
  await logActivity(caller, "payment_voided", `Voided ${voided.receiptNo} (${kes(voided.amount)}): ${reason}`, { reference });
  return { ok: true };
});
