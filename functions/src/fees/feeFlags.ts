/**
 * Fee flags: when a payment cannot be tied to exactly one school and one student, or the payer's confirmation fails, NO
 * payment is started. A flag is written (server-only `fee_flags`) and one Desk request per school involved is added to that
 * school's own `desk_requests` outbox, so the school's attached Desk agents review it through the existing Desk flow.
 * Each school's request only describes its own side: no other school's details are ever copied into it.
 */
import { createHash } from "node:crypto";
import type { Firestore } from "firebase-admin/firestore";
import { OutboxSupportItem, DESK_TOP_CODE } from "../deskContract";
import { connectedAgentCodes } from "../deskAgents";
import { DESK_COLLECTIONS, isAlreadyExists, writeAudit } from "../deskStore";

export const FEE_FLAGS_COLLECTION = "fee_flags";

export type FeeFlagKind = "pay_code_not_unique" | "student_not_unique" | "confirmation_failed" | "school_code_claimed";

const KIND_TEXT: Record<FeeFlagKind, { subject: string; what: string }> = {
  pay_code_not_unique: { subject: "School code matches more than one school", what: "A payer entered a school code that could point to more than one school." },
  student_not_unique: { subject: "Admission number matches more than one student", what: "A payer entered an admission number that matches more than one student." },
  confirmation_failed: { subject: "Payer could not confirm the student", what: "A payer could not confirm the student's name after two attempts." },
  school_code_claimed: { subject: "School code already claimed by another account", what: "A sign-up tried to use a school code that already belongs to another school." },
};

export interface FlagSchool { schoolId: string; name: string; supportAgents?: Record<string, { addedAt?: number } | undefined> }

export interface FeeFlagInput {
  kind: FeeFlagKind;
  payCodeEntered?: string;
  admissionNoEntered?: string;
  payerPhone?: string;
  schools: FlagSchool[];
  now?: number;
}

const maskPhone = (p?: string): string => (p ? `phone ending ${p.replace(/\D/g, "").slice(-4) || "unknown"}` : "phone unknown");
const clip = (s: string, n: number): string => (s.length > n ? s.slice(0, n - 1) + "…" : s);

/** Same problem on the same day gives the same id, so a payer retrying never creates a pile of duplicate flags. */
export function flagId(input: Pick<FeeFlagInput, "kind" | "payCodeEntered" | "admissionNoEntered" | "payerPhone">, now: number): string {
  const day = new Date(now).toISOString().slice(0, 10);
  const key = [input.kind, input.payCodeEntered ?? "", input.admissionNoEntered ?? "", (input.payerPhone ?? "").replace(/\D/g, ""), day].join("|");
  return createHash("sha1").update(key).digest("hex").slice(0, 20);
}

export function buildDeskItems(id: string, input: FeeFlagInput): Array<{ docId: string; item: OutboxSupportItem }> {
  const now = input.now ?? Date.now();
  const t = KIND_TEXT[input.kind];
  return input.schools.map(s => {
    const agents = connectedAgentCodes(s.supportAgents as never);
    const message = clip([
      t.what,
      `Code entered: ${input.payCodeEntered || "n/a"}. Admission number entered: ${input.admissionNoEntered || "n/a"}. Payer: ${maskPhone(input.payerPhone)}.`,
      "No payment was started and no money has moved. Please verify with the school and the payer which student this is for, then reply here. Flag reference: " + id + ".",
    ].join("\n"), 1900);
    const item: OutboxSupportItem = {
      kind: "support", status: "new", entityCode: s.schoolId, entityName: s.name,
      requesterName: "Shule Yangu (automatic)", requesterPhone: "", category: "payments",
      subject: clip(`[FEE FLAG] ${t.subject}`, 120), message,
      targetDeskCodes: agents.length ? agents : [DESK_TOP_CODE], createdAt: now,
    };
    return { docId: `${s.schoolId}_flag_${id}`, item };
  });
}

/** Writes the server-only flag plus one Desk request per school. Safe to call twice with the same input. */
export async function raiseFeeFlag(db: Firestore, input: FeeFlagInput): Promise<{ id: string; created: boolean }> {
  const now = input.now ?? Date.now();
  const id = flagId(input, now);
  let created = true;
  try {
    await db.collection(FEE_FLAGS_COLLECTION).doc(id).create({
      kind: input.kind, status: "open", payCodeEntered: input.payCodeEntered ?? null, admissionNoEntered: input.admissionNoEntered ?? null,
      payerPhone: input.payerPhone ?? null, schoolIds: input.schools.map(s => s.schoolId), createdAt: now,
    });
  } catch (err) {
    if (!isAlreadyExists(err)) throw err;
    created = false;
  }
  for (const { docId, item } of buildDeskItems(id, { ...input, now })) {
    try {
      await db.collection(DESK_COLLECTIONS.requests).doc(docId).create(item as unknown as Record<string, unknown>);
    } catch (err) {
      if (!isAlreadyExists(err)) throw err;
    }
  }
  for (const s of input.schools) {
    await writeAudit({ source: "customer", action: "fee_flag_raised", entityCode: s.schoolId, outcome: "ok", details: { flagId: id, kind: input.kind } });
  }
  return { id, created };
}
