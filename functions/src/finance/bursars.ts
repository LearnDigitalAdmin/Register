/** The school admin approves, rejects or removes bursars. Never more than two at a time. */
import { onCall, CallableRequest, HttpsError } from "firebase-functions/https";
import { deskDb as db, requireSchoolAdmin } from "../deskStore";
import { MAX_BURSARS, STAFF_COL, logActivity } from "./access";

export const manageBursar = onCall({ region: "africa-south1", memory: "256MiB", timeoutSeconds: 30, maxInstances: 5 }, async (request: CallableRequest<{ uid?: string; action?: string }>) => {
  const admin = await requireSchoolAdmin(request.auth);
  const uid = String(request.data?.uid ?? "");
  const action = String(request.data?.action ?? "");
  if (!/^[A-Za-z0-9]{6,128}$/.test(uid) || !["approve", "reject", "remove"].includes(action)) throw new HttpsError("invalid-argument", "Choose a bursar and what to do.");

  const userRef = db.collection("users").doc(uid);
  const staffRef = db.collection(STAFF_COL).doc(admin.schoolId);
  const name = await db.runTransaction(async (tx) => {
    const [u, s] = await Promise.all([tx.get(userRef), tx.get(staffRef)]);
    const user = u.data() as { role?: string; schoolId?: string; displayName?: string } | undefined;
    if (user?.role !== "bursar" || user.schoolId !== admin.schoolId) throw new HttpsError("not-found", "That bursar request was not found.");
    const others = ((s.get("bursarUids") as string[] | undefined) ?? []).filter((x) => x !== uid);
    if (action === "approve" && others.length >= MAX_BURSARS) {
      throw new HttpsError("failed-precondition", `A school can have at most ${MAX_BURSARS} bursars. Remove one first.`);
    }
    const bursarUids = action === "approve" ? [...others, uid] : others;
    tx.set(staffRef, { schoolId: admin.schoolId, bursarUids, updatedAt: Date.now(), updatedBy: admin.uid });
    tx.update(userRef, { bursarStatus: action === "approve" ? "active" : action === "reject" ? "rejected" : "removed" });
    return user.displayName || "Bursar";
  });
  await logActivity({ uid: admin.uid, name: admin.displayName, role: "schoolAdmin", schoolId: admin.schoolId, school: admin.school },
    `bursar_${action}`, `${action === "approve" ? "Approved" : action === "reject" ? "Rejected" : "Removed"} bursar ${name}`, { bursarUid: uid });
  return { ok: true };
});
