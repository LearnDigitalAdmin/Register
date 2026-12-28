// Phone sign-up / sign-in with our own SMS (HostPinnacle, our sender ID) and Firebase custom tokens. Same design as PAY:
// only a keyed hash of the code is stored, it lives 5 minutes, allows 5 guesses, and sending is rate limited.
import * as admin from "firebase-admin";
import * as crypto from "crypto";
import { onCall, HttpsError } from "firebase-functions/https";
import { REGISTER_SECRETS_BUNDLE, bundleSecret } from "../fees/secrets";
import { sendHostPinnacleSms } from "../smsSender";

const OTP_PEPPER = bundleSecret("OTP_PEPPER");
const OPTS = { region: "africa-south1", cors: true, maxInstances: 10, secrets: [REGISTER_SECRETS_BUNDLE] };
const HOUR = 3_600_000;
const LIMIT = { ttl: 5 * 60_000, cooldown: 60_000, attempts: 5, perPhone: 5, perIp: 20, perDay: 2000 };

const hmac = (v: string) => crypto.createHmac("sha256", OTP_PEPPER.value()).update(v).digest("hex");
function cleanPhone(raw: unknown): string {
  const p = String(raw ?? "").replace(/[\s()-]/g, "").replace(/^(\+?254|0)/, "");
  if (!/^[17]\d{8}$/.test(p)) throw new HttpsError("invalid-argument", "Enter a valid Kenyan mobile number, for example 0712 345 678.");
  return `+254${p}`;
}

export const sendPhoneOtp = onCall(OPTS, async (req) => {
  const phone = cleanPhone(req.data?.phone);
  const db = admin.firestore();
  const now = Date.now();
  const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, "0");
  const ip = String(req.rawRequest?.ip || "unknown");
  const ch = db.collection("authOtp").doc(`ph_${hmac(phone)}`);
  const ipRef = db.collection("authOtp").doc(`ip_${hmac(ip).slice(0, 32)}_${Math.floor(now / HOUR)}`);
  const day = db.collection("authOtp").doc(`day_${new Date(now).toISOString().slice(0, 10)}`);

  await db.runTransaction(async (tx) => {
    const [c, i, d] = await Promise.all([tx.get(ch), tx.get(ipRef), tx.get(day)]);
    const fresh = now - (c.get("windowStart") || 0) < HOUR;
    const count = fresh ? c.get("windowCount") || 0 : 0;
    if (now - (c.get("lastSentAt") || 0) < LIMIT.cooldown) throw new HttpsError("resource-exhausted", "Please wait a minute before asking for another code.");
    if (count >= LIMIT.perPhone || (i.get("count") || 0) >= LIMIT.perIp) throw new HttpsError("resource-exhausted", "Too many codes requested. Please try again in an hour.");
    if ((d.get("count") || 0) >= LIMIT.perDay) throw new HttpsError("unavailable", "Verification is temporarily unavailable.");
    tx.set(ch, { codeHash: hmac(`${phone}:${code}`), expiresAt: now + LIMIT.ttl, attempts: 0, lastSentAt: now, windowStart: fresh ? c.get("windowStart") : now, windowCount: count + 1 });
    tx.set(ipRef, { count: admin.firestore.FieldValue.increment(1) }, { merge: true });
    tx.set(day, { count: admin.firestore.FieldValue.increment(1) }, { merge: true });
  });

  const sent = await sendHostPinnacleSms({ mobile: phone.slice(1), duplicateCheck: false,
    message: `Your Shule Yangu code is ${code}. It expires in 5 minutes. Never share this code.` });
  if (!sent.success) {
    await ch.set({ codeHash: null, lastSentAt: 0 }, { merge: true });
    throw new HttpsError("unavailable", "We could not send the SMS. Please try again.");
  }
  return { ok: true };
});

/** mode: "login" (existing phone account), "signup" (new account) or "link" (add a verified phone to the signed-in account). */
export const verifyPhoneOtp = onCall(OPTS, async (req) => {
  const phone = cleanPhone(req.data?.phone);
  const code = String(req.data?.code ?? "").replace(/\D/g, "");
  const mode = String(req.data?.mode);
  if (code.length !== 6 || !["login", "signup", "link"].includes(mode)) throw new HttpsError("invalid-argument", "Enter the 6-digit code.");
  if (mode === "link" && !req.auth) throw new HttpsError("unauthenticated", "Sign in first.");

  const db = admin.firestore();
  const ch = db.collection("authOtp").doc(`ph_${hmac(phone)}`);
  // The result is returned, not thrown, so a wrong guess is still counted.
  const ok = await db.runTransaction(async (tx) => {
    const c = await tx.get(ch);
    const hash = c.get("codeHash");
    if (!hash || c.get("expiresAt") < Date.now() || c.get("attempts") >= LIMIT.attempts) return false;
    const match = crypto.timingSafeEqual(Buffer.from(hmac(`${phone}:${code}`), "hex"), Buffer.from(String(hash), "hex"));
    tx.update(ch, match ? { codeHash: null } : { attempts: (c.get("attempts") || 0) + 1 });
    return match;
  });
  if (!ok) throw new HttpsError("permission-denied", "That code is wrong or has expired.");

  const auth = admin.auth();
  const existing = await auth.getUserByPhoneNumber(phone).catch((e) => { if (e.code === "auth/user-not-found") return null; throw e; });

  if (mode === "link") {
    if (existing && existing.uid !== req.auth!.uid) throw new HttpsError("already-exists", "That number already belongs to another account.");
    await auth.updateUser(req.auth!.uid, { phoneNumber: phone });
    return { token: null };
  }
  // Only numbers proven by a code are linked to accounts, so a number typed wrongly at signup never grants access.
  if (mode === "login" && !existing) throw new HttpsError("not-found", "This number is not verified on any account. Sign in with your email, then verify your phone.");
  if (mode === "signup" && existing && (await db.doc(`users/${existing.uid}`).get()).exists) {
    throw new HttpsError("already-exists", "An account already uses this number. Sign in instead.");
  }
  const uid = existing?.uid ?? (await auth.createUser({ phoneNumber: phone })).uid;
  return { token: await auth.createCustomToken(uid) };
});
