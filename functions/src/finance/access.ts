/**
 * Who may work with a school's money: its admin, or one of at most two bursars the admin approved. The list of approved
 * bursars (`schoolStaff/{schoolId}`) is written only by manageBursar, so a profile alone never grants access.
 */
import { HttpsError } from "firebase-functions/https";
import { deskDb as db, writeAudit, type SchoolRecord } from "../deskStore";
import { EMPTY_POLICY, FeePolicy, addHeads } from "../shared/feeBooks";

export const STAFF_COL = "schoolStaff";
export const HEADS_COL = "feeHeads";
export const MAX_BURSARS = 2;

export interface FinanceCaller { uid: string; name: string; role: "schoolAdmin" | "bursar"; schoolId: string; school: SchoolRecord }

export async function requireFinance(auth: { uid: string } | undefined): Promise<FinanceCaller> {
  if (!auth) throw new HttpsError("unauthenticated", "Sign in required.");
  const user = (await db.collection("users").doc(auth.uid).get()).data() as { role?: string; schoolId?: string; displayName?: string } | undefined;
  const denied = new HttpsError("permission-denied", "Only the school admin or an approved bursar can do this.");
  if (!user?.schoolId) throw denied;
  const snap = await db.collection("schools").doc(user.schoolId).get();
  if (!snap.exists) throw denied;
  const school = { id: snap.id, ...(snap.data() as Omit<SchoolRecord, "id">) };
  const base = { uid: auth.uid, name: user.displayName || "School staff", schoolId: user.schoolId, school };
  if (user.role === "schoolAdmin" && school.adminUid === auth.uid) return { ...base, role: "schoolAdmin" };
  if (user.role === "bursar") {
    const uids = (await db.collection(STAFF_COL).doc(user.schoolId).get()).get("bursarUids") as string[] | undefined;
    if (uids?.includes(auth.uid)) return { ...base, role: "bursar" };
  }
  throw denied;
}

/** The school's own activity trail (read by the admin and bursars in the app), plus the platform audit row. */
export async function logActivity(c: FinanceCaller, action: string, summary: string, details: Record<string, unknown> = {}): Promise<void> {
  await db.collection("feeActivity").add({ schoolId: c.schoolId, actorUid: c.uid, actorName: c.name, role: c.role, action, summary: summary.slice(0, 300), at: Date.now() })
    .catch((e) => console.error("feeActivity", action, (e as Error).message));
  await writeAudit({ source: "customer", action: `fee_${action}`, entityCode: c.schoolId, actorUid: c.uid, outcome: "ok", details });
}

export async function loadPolicy(schoolId: string): Promise<FeePolicy> {
  const d = (await db.collection(HEADS_COL).doc(schoolId).get()).data() as Partial<FeePolicy> | undefined;
  return d ? { heads: d.heads ?? [], mode: d.mode ?? "term_first", active: !!d.active } : EMPTY_POLICY;
}

/** Makes sure every item name is a vote head, so it can be tracked and ranked school-wide. */
export async function ensureHeads(schoolId: string, names: string[]): Promise<FeePolicy> {
  const ref = db.collection(HEADS_COL).doc(schoolId);
  return db.runTransaction(async (tx) => {
    const d = (await tx.get(ref)).data() as Partial<FeePolicy> | undefined;
    const policy: FeePolicy = { heads: d?.heads ?? [], mode: d?.mode ?? "term_first", active: !!d?.active };
    const heads = addHeads(policy.heads, names);
    if (heads.length !== policy.heads.length) tx.set(ref, { schoolId, heads, mode: policy.mode, active: policy.active, updatedAt: Date.now() });
    return { ...policy, heads };
  });
}
