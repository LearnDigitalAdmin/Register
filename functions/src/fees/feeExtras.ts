/**
 * Fees, phase 4: white-label branding and logo, payment requests and structure SMS (both executed by PAY over a signed channel),
 * and the trigger that gives students who join (or change) a class their fees automatically.
 */
import * as crypto from "crypto";
import axios from "axios";
import { onCall, CallableRequest, HttpsError } from "firebase-functions/https";
import { onDocumentWritten } from "firebase-functions/firestore";
import { deskDb as db, requireSchoolAdmin, writeAudit } from "../deskStore";
import { REGISTER_SECRETS_BUNDLE, bundleSecret } from "./secrets";
import { StructureDoc, StudentDoc, applyStudent } from "./feeCallables";
import { Override, TERM_KEY } from "./feeData";
import { levelOf } from "../shared/classLevels";
import { STAFF_COL, logActivity, requireFinance } from "../finance/access";

const REGION = "africa-south1";
const OPTS = { region: REGION, memory: "256MiB" as const, timeoutSeconds: 30, maxInstances: 10 };
type Req = CallableRequest<Record<string, unknown>>;
const bad = (msg: string): never => { throw new HttpsError("invalid-argument", msg); };
const txt = (v: unknown, max: number, what: string, optional = true): string => {
  const s = typeof v === "string" ? v.trim() : "";
  if (!s && !optional) bad(`${what} is required.`);
  if (s.length > max) bad(`${what} must be at most ${max} characters.`);
  return s;
};

// ───────────────────────────────────────────────────────────────────────────── branding (white label)
export const MAX_LOGO_BYTES = 500 * 1024;

/** The image type is decided from the file's own first bytes, never from what the browser claims. SVG is refused (it can carry scripts). */
export function sniffImage(buf: Buffer): "image/png" | "image/jpeg" | "image/webp" | null {
  if (buf.length > 12 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (buf.length > 12 && buf.subarray(0, 4).toString("ascii") === "RIFF" && buf.subarray(8, 12).toString("ascii") === "WEBP") return "image/webp";
  return null;
}

/**
 * A 30-minute link to PAY's signing page, where the school admin (or the signing bursar) sets their own signature; only the admin gets the stamp (SMS code
 * on their registered number). PAY reads the session from this database; only the hash of the token is stored.
 */
export const createSigningLink = onCall(OPTS, async (request: Req) => {
  const caller = await requireFinance(request.auth);
  const isAdmin = caller.role === "schoolAdmin";
  if (!isAdmin && (await db.collection(STAFF_COL).doc(caller.schoolId).get()).get("signerUid") !== caller.uid) bad("Ask your school admin to allow you to sign.");
  const user = (await db.collection("users").doc(caller.uid).get()).data() ?? {};
  const digits = String([user.phone].flat()[0] ?? "").replace(/\D/g, "").replace(/^0/, "254");
  if (!/^254[17]\d{8}$/.test(digits)) bad("Add a Kenyan mobile number to your profile first.");
  const token = "r" + crypto.randomBytes(24).toString("base64url");
  await db.collection("signSessions").doc(crypto.createHash("sha256").update(token).digest("hex")).create({
    type: "setup", org: `school:${caller.schoolId}`, canEditStamp: isAdmin, exp: Date.now() + 30 * 60_000,
    signer: { uid: caller.uid, name: String(user.name ?? user.fullName ?? ""), phone: `+${digits}`, canStamp: isAdmin },
  });
  return { url: `https://pay.samuhia.co.ke/sign/${token}` };
});

export const saveSchoolBranding = onCall(OPTS, async (request: Req) => {
  const caller = await requireSchoolAdmin(request.auth);
  const d = request.data ?? {};
  const accent = typeof d.accent === "string" && /^#[0-9a-fA-F]{6}$/.test(d.accent) ? d.accent : bad("Choose a valid colour.");
  const email = txt(d.email, 80, "Email");
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) bad("That email address does not look right.");
  const phone = txt(d.phone, 30, "Phone");
  if (phone && !/^[0-9+()\s-]+$/.test(phone)) bad("The phone number can only contain digits, spaces and + ( ) -.");
  const ref = db.collection("schoolBranding").doc(caller.schoolId);
  await ref.set({
    schoolId: caller.schoolId, displayName: txt(d.displayName, 80, "School name"), tagline: txt(d.tagline, 100, "Tagline"), address: txt(d.address, 120, "Address"),
    phone, email, accent, footerNote: txt(d.footerNote, 160, "Footer note"), updatedAt: Date.now(), updatedBy: caller.uid,
  }, { merge: true });
  await writeAudit({ source: "customer", action: "branding_saved", entityCode: caller.schoolId, actorUid: caller.uid, outcome: "ok" });
  return { ok: true };
});

export const saveSchoolLogo = onCall({ ...OPTS, memory: "512MiB" }, async (request: Req) => {
  const caller = await requireSchoolAdmin(request.auth);
  const b64 = typeof request.data?.base64 === "string" ? request.data.base64 : "";
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(b64) || b64.length > Math.ceil(MAX_LOGO_BYTES * 4 / 3) + 8) bad("The logo must be a PNG, JPG or WebP image of at most 500 KB.");
  const buf = Buffer.from(b64, "base64");
  if (buf.length > MAX_LOGO_BYTES) bad("The logo is larger than 500 KB. Please use a smaller image.");
  const mime = sniffImage(buf);
  if (!mime) bad("The logo must be a PNG, JPG or WebP image.");
  await db.collection("schoolLogos").doc(caller.schoolId).set({ schoolId: caller.schoolId, mime, b64: buf.toString("base64"), bytes: buf.length, updatedAt: Date.now(), updatedBy: caller.uid });
  await db.collection("schoolBranding").doc(caller.schoolId).set({ hasLogo: true, schoolId: caller.schoolId }, { merge: true });
  await writeAudit({ source: "customer", action: "logo_saved", entityCode: caller.schoolId, actorUid: caller.uid, outcome: "ok", details: { bytes: buf.length, mime } });
  return { ok: true };
});

export const removeSchoolLogo = onCall(OPTS, async (request: Req) => {
  const caller = await requireSchoolAdmin(request.auth);
  await db.collection("schoolLogos").doc(caller.schoolId).delete();
  await db.collection("schoolBranding").doc(caller.schoolId).set({ hasLogo: false, schoolId: caller.schoolId }, { merge: true });
  return { ok: true };
});

// ───────────────────────────────────────────────────────────────────────────── calls into PAY (signed)
const SF_KEY = bundleSecret("SCHOOLFEE_API_KEY");
const SF_URL = bundleSecret("SCHOOLFEE_API_URL");

export async function callPay(action: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
  const key = SF_KEY.value(), url = SF_URL.value();
  if (!key || !url) throw new HttpsError("failed-precondition", "Payments are not connected yet. Please contact Samuhia Desk.");
  const raw = JSON.stringify({ action, ...body });
  const ts = Date.now();
  const sig = crypto.createHmac("sha256", key).update(`${ts}.${raw}`).digest("hex");
  try {
    const res = await axios.post(url, raw, { headers: { "Content-Type": "application/json", "x-sf-ts": String(ts), "x-sf-sig": sig }, timeout: 45_000, validateStatus: () => true });
    if (res.status >= 500 || res.status === 401 || res.status === 503) throw new Error(`pay ${res.status}`);
    return res.data as Record<string, unknown>;
  } catch (e) {
    console.error("callPay", action, (e as Error).message);
    throw new HttpsError("unavailable", "We couldn't reach the payment service. Please try again in a moment.");
  }
}

/** The school admin asks a parent to pay: PAY sends an M-PESA prompt to the number given. Amount defaults to the full balance. */
export const adminRequestFeePayment = onCall({ ...OPTS, secrets: [REGISTER_SECRETS_BUNDLE], timeoutSeconds: 60 }, async (request: Req) => {
  const caller = await requireFinance(request.auth);
  const studentId = txt(request.data?.studentId, 64, "Student", false);
  const st = (await db.collection("students").doc(studentId).get()).data() as (StudentDoc & { schoolId?: string }) | undefined;
  if (!st || st.schoolId !== caller.schoolId || st.archived) throw new HttpsError("not-found", "Student not found.");
  const amountMinor = request.data?.amountMinor;
  if (amountMinor !== undefined && amountMinor !== null && (typeof amountMinor !== "number" || !Number.isSafeInteger(amountMinor))) bad("Enter a valid amount.");
  const r = await callPay("adminPay", { schoolId: caller.schoolId, studentId, payPhone: txt(request.data?.payPhone, 20, "Phone", false), amountMinor });
  if (!r.ok) throw new HttpsError("failed-precondition", String(r.message ?? "The payment could not be started."));
  await logActivity(caller, "payment_requested", `Sent an M-PESA request for ${st.name ?? studentId}`, { studentId });
  return { ok: true, reference: r.reference, displayText: r.displayText, chargeMinor: r.chargeMinor, parentExtraMinor: r.parentExtraMinor };
});

/** Texts every parent in a class the fee structure as a short link. Costs the school 3 message tokens per SMS segment per parent. */
export const sendFeeStructureSms = onCall({ ...OPTS, secrets: [REGISTER_SECRETS_BUNDLE], timeoutSeconds: 120, memory: "512MiB" }, async (request: Req) => {
  const caller = await requireFinance(request.auth);
  const termKey = typeof request.data?.termKey === "string" && TERM_KEY.test(request.data.termKey) ? request.data.termKey : bad("Choose a valid term.");
  const classCode = txt(request.data?.classCode, 40, "Class", false);
  const r = await callPay("adminStructureSms", { schoolId: caller.schoolId, classCode, termKey, requestedBy: caller.uid });
  if (!r.ok) throw new HttpsError(r.code === "TOKENS" ? "resource-exhausted" : "failed-precondition", String(r.message ?? "Could not send."));
  await logActivity(caller, "structure_sms", `Texted ${classCode} fee structure to ${r.recipients} parents`, { termKey, classCode });
  return { ok: true, recipients: r.recipients, tokens: r.tokens };
});

// ───────────────────────────────────────────────────────────────────────────── late joiners, fully automatic
/**
 * When a student is added to a class (or moved to another class, or un-archived), every fee structure already published for that
 * class is applied to their account. No admin action needed. Edits to unrelated student fields return immediately.
 */
export const autoApplyFees = onDocumentWritten({ document: "students/{studentId}", region: REGION, memory: "256MiB", maxInstances: 20, timeoutSeconds: 60 }, async (event) => {
  const after = event.data?.after;
  if (!after || !after.exists) return;
  const a = after.data() as StudentDoc & { schoolId?: string };
  if (a.archived || !a.schoolId || !a.classCode) return;
  const b = event.data?.before.exists ? (event.data.before.data() as StudentDoc) : undefined;
  if (b && !b.archived && b.classCode === a.classCode) return;     // nothing relevant changed
  // Every published structure for this student's stream or level, one per term (the stream's own beats the level's).
  const cs = (await db.collection("classStructures").doc(a.schoolId).get()).data() as { levels?: string[] } | undefined;
  const lv = levelOf(a.classCode, cs?.levels ?? []);
  const wanted = [a.classCode, ...(lv && lv !== a.classCode ? [lv] : [])];
  const docs = (await db.collection("feeStructures").where("schoolId", "==", a.schoolId).where("classCode", "in", wanted).limit(40).get()).docs
    .filter(d => (d.data() as { publishedAt?: number | null }).publishedAt);
  if (!docs.length) return;
  const byTerm = new Map<string, StructureDoc>();
  for (const d of docs) { const s = d.data() as StructureDoc; if (!byTerm.has(s.termKey) || s.classCode === a.classCode) byTerm.set(s.termKey, s); }
  const ov = (await db.collection("feeOverrides").doc(`${a.schoolId}_${event.params.studentId}`).get()).data() as Override | undefined;
  const now = Date.now();
  for (const s of byTerm.values()) await applyStudent(a.schoolId, s.termKey, event.params.studentId, a, s, ov, now);
});
