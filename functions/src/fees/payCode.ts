/**
 * Shule Yangu pay code: what a parent types to pay a school (e.g. "SY-7K4M2Q"). It is generated, never typed in by the school,
 * so it is unique by construction (reserved in one Firestore transaction), and it carries a check character so a mistyped code
 * is rejected instantly instead of reaching the wrong school.
 *
 * The school's own identity (its KNEC code / document id) stays internal. 31-character alphabet (a prime, so every single-character
 * mistake and every swap of two neighbours changes the check): no 0, 1, I, O, V.
 */
import { randomInt } from "node:crypto";
import type { Firestore } from "firebase-admin/firestore";

export const PAY_CODE_PREFIX = "SY";
const ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUWXYZ"; // 31 characters
const BODY_LEN = 5;

export const SCHOOL_CODES_COLLECTION = "schoolCodes";

const checkChar = (body: string): string => {
  let sum = 0;
  for (let i = 0; i < body.length; i++) sum += (i + 1) * ALPHABET.indexOf(body[i]);
  return ALPHABET[sum % ALPHABET.length];
};

export function generatePayCode(rand: (n: number) => number = randomInt): string {
  let body = "";
  for (let i = 0; i < BODY_LEN; i++) body += ALPHABET[rand(ALPHABET.length)];
  return body + checkChar(body);
}

export const formatPayCode = (code: string): string => `${PAY_CODE_PREFIX}-${code}`;

export type PayCodeCheck = { ok: true; code: string } | { ok: false; reason: "empty" | "format" | "checksum" };

/** Accepts "sy-7k4m2q", "SY 7K4M2Q", "7K4M2Q". Returns the bare 6-character code when valid. */
export function checkPayCode(raw: unknown): PayCodeCheck {
  if (typeof raw !== "string" || !raw.trim()) return { ok: false, reason: "empty" };
  let s = raw.toUpperCase().replace(/[\s\-_.]/g, "");
  if (s.startsWith(PAY_CODE_PREFIX) && s.length === BODY_LEN + 3) s = s.slice(PAY_CODE_PREFIX.length);
  if (s.length !== BODY_LEN + 1 || [...s].some(c => !ALPHABET.includes(c))) return { ok: false, reason: "format" };
  return checkChar(s.slice(0, BODY_LEN)) === s[BODY_LEN] ? { ok: true, code: s } : { ok: false, reason: "checksum" };
}

/**
 * Reserves a fresh code for a school inside a transaction: the code document is created only if absent, so two schools can
 * never hold the same code even under concurrent sign-ups. Returns the bare code.
 */
export async function reservePayCode(db: Firestore, schoolId: string, rand: (n: number) => number = randomInt): Promise<string> {
  for (let attempt = 0; attempt < 12; attempt++) {
    const code = generatePayCode(rand);
    const ref = db.collection(SCHOOL_CODES_COLLECTION).doc(code);
    const won = await db.runTransaction(async tx => {
      if ((await tx.get(ref)).exists) return false;
      tx.create(ref, { schoolId, createdAt: Date.now() });
      return true;
    });
    if (won) return code;
  }
  throw new Error("Could not reserve a unique pay code. Please try again.");
}
