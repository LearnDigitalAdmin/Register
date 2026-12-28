/**
 * School payout account (Paystack subaccount): banks and M-PESA Till only.
 * 1. The admin asks for a code; it is sent to the school's admin number and is bound to the exact account details entered.
 * 2. With the right code a NEW subaccount is created, so every change starts unverified on Paystack.
 * 3. Samuhia verifies it on the Paystack dashboard. Paystack has no webhook for that, so the scheduler (and "Check now")
 *    read the flag and switch the school to `verified`, which is what PAY checks before taking any money.
 */
import { onCall, CallableRequest, HttpsError } from "firebase-functions/https";
import * as crypto from "crypto";
import axios from "axios";
import { FieldValue } from "firebase-admin/firestore";
import { deskDb as db, requireSchoolAdmin, writeAudit } from "../deskStore";
import { sendHostPinnacleSms, normalizeSmsPhone } from "../smsSender";
import { REGISTER_SECRETS_BUNDLE, bundleSecret } from "./secrets";

const PAYSTACK = bundleSecret("PAYSTACK_SECRET_KEY");
const PEPPER = bundleSecret("OTP_PEPPER");
const PAYSTACK_API = "https://api.paystack.co";
const OPTS = { region: "africa-south1", memory: "256MiB" as const, timeoutSeconds: 60, maxInstances: 10, secrets: [REGISTER_SECRETS_BUNDLE] };
const HOUR = 3_600_000;
const LIMIT = { ttl: 10 * 60_000, cooldown: 60_000, perHour: 5, attempts: 5, changesPerDay: 3, recheck: 30_000 };
const TILL = "MPTILL";
const C = { settlement: "schoolSettlement", settings: "schoolFeeSettings", otp: "settlementOtp", schools: "schools" } as const;

type Req = CallableRequest<Record<string, unknown>>;
type Admin = Awaited<ReturnType<typeof requireSchoolAdmin>>;
interface Bank { name: string; code: string; type: string }
interface Details { bankCode: string; accountNumber: string; accountName: string }
export interface SettlementRecord { subaccountCode?: string; status?: string; accountLast4?: string; otpVerifiedAt?: number; checkedAt?: number; changeLog?: number[] }

const bad = (msg: string): never => { throw new HttpsError("invalid-argument", msg); };
const headers = () => ({ Authorization: `Bearer ${PAYSTACK.value()}`, "Content-Type": "application/json" });

/** Banks and M-PESA Till. Paybill, M-PESA wallet and Airtel Money are not accepted. */
export const allowedBank = (b: { code: string; type: string }): boolean => b.code === TILL || !b.type.startsWith("mobile_money");

let cache: { at: number; rows: Bank[] } | null = null;
async function banks(): Promise<Bank[]> {
  if (cache && Date.now() - cache.at < HOUR) return cache.rows;
  try {
    const res = await axios.get(`${PAYSTACK_API}/bank`, { params: { country: "kenya", perPage: 100 }, headers: headers(), timeout: 15_000 });
    const rows: Bank[] = (Array.isArray(res.data?.data) ? res.data.data : [])
      .filter((b: { active?: boolean }) => b.active !== false)
      .map((b: { name: string; code: string; type?: string }) => ({ name: String(b.name), code: String(b.code), type: String(b.type ?? "") }))
      .filter(allowedBank);
    if (!rows.length) throw new Error("empty bank list");
    cache = { at: Date.now(), rows };
    return rows;
  } catch { throw new HttpsError("unavailable", "We couldn't load the list of banks. Please try again."); }
}

async function readDetails(data: Record<string, unknown> | undefined): Promise<Details & { bankName: string }> {
  const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  const bankCode = text(data?.bankCode);
  const accountNumber = text(data?.accountNumber).replace(/\s+/g, "");
  const accountName = text(data?.accountName);
  const bank = (await banks()).find((b) => b.code === bankCode) ?? bad("Choose a bank or M-PESA Till from the list.");
  if (bankCode === TILL ? !/^\d{5,8}$/.test(accountNumber) : !/^\d{4,20}$/.test(accountNumber)) {
    bad(bankCode === TILL ? "A Till number has 5 to 8 digits." : "The account number must contain 4 to 20 digits.");
  }
  if (accountName.length < 3 || accountName.length > 80 || !/^[\p{L}\p{N} .,&'()\/-]+$/u.test(accountName)) bad("Enter the account name as registered (3 to 80 characters).");
  return { bankCode, accountNumber, accountName, bankName: bank.name };
}

/** Admin of the school, signed in within the last 30 minutes. */
async function requireFreshAdmin(request: Req): Promise<Admin> {
  const caller = await requireSchoolAdmin(request.auth);
  const authTime = Number((request.auth?.token as { auth_time?: number } | undefined)?.auth_time || 0);
  if (Date.now() / 1000 - authTime > 1800) throw new HttpsError("failed-precondition", "For your security, sign out and sign in again before changing the payout account.");
  return caller;
}

/** Only `schools.adminPhone` is trusted: Firestore rules stop it being edited from the app. */
function adminMobile(caller: Admin): string {
  const phone = normalizeSmsPhone(caller.school.adminPhone || "");
  if (!/^254[17]\d{8}$/.test(phone)) throw new HttpsError("failed-precondition", "Your school has no valid admin phone number. Please contact Samuhia to add it.");
  return phone;
}

const changesToday = (log: number[] | undefined, now: number) => (log ?? []).filter((t) => now - t < 24 * HOUR);
async function requireChangeAllowed(schoolId: string, now: number): Promise<number[]> {
  const prev = (await db.collection(C.settlement).doc(schoolId).get()).data() as SettlementRecord | undefined;
  const recent = changesToday(prev?.changeLog, now);
  if (recent.length >= LIMIT.changesPerDay) throw new HttpsError("resource-exhausted", "The payout account was changed too many times today. Please try again tomorrow.");
  return recent;
}

const hmac = (v: string) => crypto.createHmac("sha256", PEPPER.value()).update(v).digest("hex");
const codeHash = (schoolId: string, code: string, d: Details) => hmac(JSON.stringify(["settlement", schoolId, code, d.bankCode, d.accountNumber, d.accountName]));

export const listFeeBanks = onCall(OPTS, async (request: Req) => {
  await requireSchoolAdmin(request.auth);
  return { banks: await banks() };
});

export const requestSettlementOtp = onCall(OPTS, async (request: Req) => {
  const caller = await requireFreshAdmin(request);
  const d = await readDetails(request.data);
  const phone = adminMobile(caller);
  const now = Date.now();
  await requireChangeAllowed(caller.schoolId, now);
  const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, "0");
  const ref = db.collection(C.otp).doc(caller.schoolId);
  await db.runTransaction(async (tx) => {
    const c = await tx.get(ref);
    const fresh = now - (c.get("windowStart") || 0) < HOUR;
    const count = fresh ? c.get("windowCount") || 0 : 0;
    if (now - (c.get("lastSentAt") || 0) < LIMIT.cooldown) throw new HttpsError("resource-exhausted", "Please wait a minute before asking for another code.");
    if (count >= LIMIT.perHour) throw new HttpsError("resource-exhausted", "Too many codes requested. Please try again in an hour.");
    tx.set(ref, { codeHash: codeHash(caller.schoolId, code, d), uid: caller.uid, expiresAt: now + LIMIT.ttl, attempts: 0, lastSentAt: now, windowStart: fresh ? c.get("windowStart") : now, windowCount: count + 1 });
  });
  const sent = await sendHostPinnacleSms({ mobile: phone, duplicateCheck: false,
    message: `Shule Yangu code ${code} changes the fee payout account to ${d.bankName.slice(0, 30)} ending ${d.accountNumber.slice(-4)}. Never share it. Not you? Change your password now.` });
  if (!sent.success) {
    await ref.set({ codeHash: null, lastSentAt: 0 }, { merge: true });
    throw new HttpsError("unavailable", "We could not send the SMS. Please try again.");
  }
  return { ok: true, sentTo: `••• ${phone.slice(-3)}` };
});

export const saveSettlementAccount = onCall(OPTS, async (request: Req) => {
  const caller = await requireFreshAdmin(request);
  const d = await readDetails(request.data);
  const code = String(request.data?.code ?? "").replace(/\D/g, "");
  if (code.length !== 6) bad("Enter the 6-digit code.");
  const now = Date.now();
  const recent = await requireChangeAllowed(caller.schoolId, now);

  const otp = db.collection(C.otp).doc(caller.schoolId);
  // Returned, not thrown, so a wrong guess is still counted. A right code is used up immediately.
  const ok = await db.runTransaction(async (tx) => {
    const c = await tx.get(otp);
    const hash = c.get("codeHash");
    if (!hash || c.get("uid") !== caller.uid || c.get("expiresAt") < Date.now() || c.get("attempts") >= LIMIT.attempts) return false;
    const match = crypto.timingSafeEqual(Buffer.from(codeHash(caller.schoolId, code, d), "hex"), Buffer.from(String(hash), "hex"));
    tx.update(otp, match ? { codeHash: null } : { attempts: FieldValue.increment(1) });
    return match;
  });
  if (!ok) throw new HttpsError("permission-denied", "That code is wrong or has expired, or the account details changed after it was sent.");

  // Always a new subaccount: editing one could keep its old "verified" flag for a different account.
  let subaccountCode = "";
  try {
    const res = await axios.post(`${PAYSTACK_API}/subaccount`, {
      business_name: d.accountName, settlement_bank: d.bankCode, account_number: d.accountNumber, percentage_charge: 0,
      description: `Shule Yangu fees: ${caller.school.name} (${caller.schoolId})`.slice(0, 120),
    }, { headers: headers(), timeout: 20_000 });
    subaccountCode = String(res.data?.data?.subaccount_code ?? "");
    if (!res.data?.status || !subaccountCode.startsWith("ACCT_")) throw new Error(res.data?.message || "no subaccount code");
  } catch (e) {
    const msg = (e as { response?: { data?: { message?: string } } })?.response?.data?.message || "";
    await writeAudit({ source: "customer", action: "settlement_save_failed", entityCode: caller.schoolId, actorUid: caller.uid, outcome: "error", errorCode: "paystack" });
    throw new HttpsError("failed-precondition", `Paystack did not accept those account details${msg ? `: ${String(msg).slice(0, 100)}` : ""}. Please check them and request a new code.`);
  }

  const last4 = d.accountNumber.slice(-4);
  const batch = db.batch();
  batch.set(db.collection(C.settlement).doc(caller.schoolId), {
    subaccountCode, bankCode: d.bankCode, accountLast4: last4, accountName: d.accountName, status: "pending",
    changedAt: now, changedBy: caller.uid, otpVerifiedAt: now, checkedAt: 0, holdUntil: null, verifiedAt: null, verifiedBy: null, changeLog: [...recent, now].slice(-5),
  });
  batch.set(db.collection(C.settings).doc(caller.schoolId), { settlementView: { status: "pending", bankCode: d.bankCode, accountLast4: last4, accountName: d.accountName, holdUntil: null, changedAt: now } }, { merge: true });
  await batch.commit();
  await writeAudit({ source: "customer", action: "settlement_saved", entityCode: caller.schoolId, actorUid: caller.uid, outcome: "ok", details: { bankCode: d.bankCode, last4 } });
  return { ok: true, status: "pending" };
});

/** Reads Paystack's flag for one pending account and switches collection on once it is verified. */
async function syncSettlement(schoolId: string, rec: SettlementRecord): Promise<"verified" | "pending"> {
  const ref = db.collection(C.settlement).doc(schoolId);
  // Only accounts confirmed by SMS code qualify: each of those has its own, freshly created subaccount.
  if (!rec.subaccountCode || !rec.otpVerifiedAt) return "pending";
  const res = await axios.get(`${PAYSTACK_API}/subaccount/${encodeURIComponent(rec.subaccountCode)}`, { headers: headers(), timeout: 15_000 });
  const sub = res.data?.data as { is_verified?: unknown; active?: unknown } | undefined;
  const verified = !!sub?.is_verified && sub.active !== false && sub.active !== 0;
  const switched = await db.runTransaction(async (tx) => {
    const cur = (await tx.get(ref)).data() as SettlementRecord | undefined;
    if (cur?.status !== "pending" || cur.subaccountCode !== rec.subaccountCode) return false; // changed meanwhile
    const now = Date.now();
    tx.update(ref, verified ? { status: "verified", verifiedAt: now, verifiedBy: "paystack", holdUntil: null, checkedAt: now } : { checkedAt: now });
    if (verified) tx.set(db.collection(C.settings).doc(schoolId), { settlementView: { status: "verified", holdUntil: null } }, { merge: true });
    return verified;
  });
  if (!switched) return "pending";
  await writeAudit({ source: "customer", action: "settlement_verified", entityCode: schoolId, outcome: "ok" });
  try {
    const [school, settings] = await db.getAll(db.collection(C.schools).doc(schoolId), db.collection(C.settings).doc(schoolId));
    const phone = normalizeSmsPhone(String(school.get("adminPhone") || ""));
    const next = Number.isInteger(settings.get("parentSharePct")) ? "Fee payments are now ON." : "Now choose who pays the transaction cost to switch fee payments on.";
    if (phone) await sendHostPinnacleSms({ mobile: phone, message: `Shule Yangu: the payout account ending ${rec.accountLast4} is verified. ${next}` });
  } catch (e) { console.warn("settlement verified SMS failed", e); }
  return "verified";
}

/** The "Check now" button. */
export const checkSettlementStatus = onCall(OPTS, async (request: Req) => {
  const caller = await requireSchoolAdmin(request.auth);
  const rec = (await db.collection(C.settlement).doc(caller.schoolId).get()).data() as SettlementRecord | undefined;
  if (!rec) throw new HttpsError("not-found", "Add your payout account first.");
  if (rec.status !== "pending") return { ok: true, status: rec.status };
  if (Date.now() - (rec.checkedAt ?? 0) < LIMIT.recheck) return { ok: true, status: "pending" };
  try { return { ok: true, status: await syncSettlement(caller.schoolId, rec) }; }
  catch { throw new HttpsError("unavailable", "We couldn't reach Paystack. Please try again shortly."); }
});

/** Scheduler job: the longest-unchecked pending accounts first. No pending accounts means no Paystack calls. */
export async function syncPendingSettlements(): Promise<void> {
  const snap = await db.collection(C.settlement).where("status", "==", "pending").limit(500).get();
  const due = snap.docs.map((d) => ({ id: d.id, rec: d.data() as SettlementRecord }))
    .filter((x) => x.rec.otpVerifiedAt)
    .sort((a, b) => (a.rec.checkedAt ?? 0) - (b.rec.checkedAt ?? 0))
    .slice(0, 30);
  for (let i = 0; i < due.length; i += 5) {
    await Promise.all(due.slice(i, i + 5).map((x) => syncSettlement(x.id, x.rec).catch((e) => console.error(`settlement check failed for ${x.id}:`, (e as Error).message))));
  }
}
