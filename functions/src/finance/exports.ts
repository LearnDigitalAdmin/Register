/**
 * Paid ledger downloads: monthly KES 200, termly KES 500, annual KES 2,500, by M-PESA prompt through Paystack. The charge is
 * confirmed by asking Paystack directly, never by trusting the browser. Once a period is paid it can be downloaded again freely.
 */
import { randomBytes } from "node:crypto";
import axios from "axios";
import { onCall, CallableRequest, HttpsError } from "firebase-functions/https";
import { deskDb as db } from "../deskStore";
import { REGISTER_SECRETS_BUNDLE, bundleSecret } from "../fees/secrets";
import { normalizeSmsPhone } from "../smsSender";
import { LEDGER_PRICE_KES, LedgerKind, LedgerPeriod, ReportAccount, TermId, Terms, ledgerPeriod } from "../shared/feeBooks";
import { loadPolicy, logActivity, requireFinance } from "./access";
import { LedgerPayment, LedgerReceipt, buildLedger } from "./exportData";

const PAYSTACK = bundleSecret("PAYSTACK_SECRET_KEY");
const API = "https://api.paystack.co";
const OPTS = { region: "africa-south1", memory: "512MiB" as const, timeoutSeconds: 120, maxInstances: 10, secrets: [REGISTER_SECRETS_BUNDLE] };
const PENDING_WINDOW = 3 * 60_000;
const MAX_ROWS = 20_000;
const headers = () => ({ Authorization: `Bearer ${PAYSTACK.value()}`, "Content-Type": "application/json" });

type Req = CallableRequest<Record<string, unknown>>;
interface ExportDoc { schoolId: string; status: string; priceKes: number; refs?: string[]; lastRequestAt?: number }

async function readPeriod(schoolId: string, d: Record<string, unknown>): Promise<LedgerPeriod> {
  const kind = String(d.kind) as LedgerKind;
  if (!(kind in LEDGER_PRICE_KES)) throw new HttpsError("invalid-argument", "Choose monthly, termly or annual.");
  const year = Number(d.year);
  const terms = kind === "termly" ? ((await db.collection("termDates").doc(`${schoolId}_${year}`).get()).get("terms") as Terms | undefined) : undefined;
  let period: LedgerPeriod;
  try { period = ledgerPeriod(kind, year, { month: Number(d.month), term: d.term as TermId }, terms); }
  catch (e) { throw new HttpsError("failed-precondition", (e as Error).message); }
  if (period.from > new Date(Date.now() + 3 * 3_600_000).toISOString().slice(0, 10)) throw new HttpsError("failed-precondition", "That period has not started yet.");
  return period;
}

/** Marks the export paid if Paystack confirms any of its charges for the full price. */
async function confirmPaid(ref: FirebaseFirestore.DocumentReference, doc: ExportDoc): Promise<boolean> {
  if (doc.status === "paid") return true;
  for (const reference of [...(doc.refs ?? [])].reverse()) {
    try {
      const res = await axios.get(`${API}/transaction/verify/${encodeURIComponent(reference)}`, { headers: headers(), timeout: 15_000 });
      const t = res.data?.data;
      if (res.data?.status === true && t?.status === "success" && t.reference === reference && t.currency === "KES" && Number(t.amount) >= doc.priceKes * 100) {
        await ref.update({ status: "paid", paidReference: reference, paidAt: Date.now() });
        return true;
      }
    } catch (e) { console.warn("ledger verify", reference, (e as Error).message); }
  }
  return false;
}

export const requestLedgerExport = onCall(OPTS, async (request: Req) => {
  const caller = await requireFinance(request.auth);
  const period = await readPeriod(caller.schoolId, request.data ?? {});
  const ref = db.collection("ledgerExports").doc(`${caller.schoolId}_${period.key}`);
  const existing = (await ref.get()).data() as ExportDoc | undefined;
  if (existing && await confirmPaid(ref, existing)) return { ok: true, paid: true };

  const phone = normalizeSmsPhone(String(request.data?.phone ?? ""));
  if (!/^254[17]\d{8}$/.test(phone)) throw new HttpsError("invalid-argument", "Enter a valid M-PESA number, for example 0712 345 678.");
  const priceKes = LEDGER_PRICE_KES[period.kind];
  const reference = `LDG_${caller.schoolId}_${Date.now().toString(36)}${randomBytes(3).toString("hex")}`;
  const now = Date.now();
  await db.runTransaction(async (tx) => {
    const cur = (await tx.get(ref)).data() as ExportDoc | undefined;
    if (cur?.status === "paid") throw new HttpsError("already-exists", "This ledger is already paid for.");
    if (cur?.status === "pending" && now - Number(cur.lastRequestAt) < PENDING_WINDOW) {
      throw new HttpsError("resource-exhausted", "A payment prompt is already waiting. Finish it on the phone, or wait 3 minutes.");
    }
    tx.set(ref, {
      schoolId: caller.schoolId, key: period.key, kind: period.kind, label: period.label, priceKes, status: "pending",
      refs: [...(cur?.refs ?? []), reference].slice(-6), requestedBy: caller.uid, lastRequestAt: now,
    });
  });
  try {
    const res = await axios.post(`${API}/charge`, {
      email: `ledger.${caller.schoolId}@samuhia.co.ke`, amount: priceKes * 100, currency: "KES", reference,
      mobile_money: { phone: `+${phone}`, provider: "mpesa" },
      metadata: { chargeType: "ledger_export", schoolId: caller.schoolId, period: period.key },
    }, { headers: headers(), timeout: 30_000 });
    if (!res.data?.status) throw new Error(res.data?.message || "refused");
    await logActivity(caller, "ledger_requested", `Requested ${period.label} ledger (KES ${priceKes})`, { reference });
    return { ok: true, paid: false, displayText: String(res.data.data?.display_text || "Check your phone for the M-PESA prompt") };
  } catch (e) {
    await ref.update({ status: "failed" });
    const msg = (e as { response?: { data?: { message?: string } } })?.response?.data?.message || (e as Error).message;
    throw new HttpsError("unavailable", `The payment could not be started: ${String(msg).slice(0, 80)}`);
  }
});

export const getLedgerExport = onCall({ ...OPTS, memory: "1GiB" }, async (request: Req) => {
  const caller = await requireFinance(request.auth);
  const period = await readPeriod(caller.schoolId, request.data ?? {});
  const ref = db.collection("ledgerExports").doc(`${caller.schoolId}_${period.key}`);
  const doc = (await ref.get()).data() as ExportDoc | undefined;
  if (!doc || !await confirmPaid(ref, doc)) return { ok: true, paid: false };

  const [accounts, payments, policy, structure] = await Promise.all([
    db.collection("studentAccounts").where("schoolId", "==", caller.schoolId).limit(MAX_ROWS).get(),
    db.collection("feePayments").where("schoolId", "==", caller.schoolId).where("dayKey", ">=", period.from).where("dayKey", "<=", period.to).limit(MAX_ROWS + 1).get(),
    loadPolicy(caller.schoolId),
    db.collection("classStructures").doc(caller.schoolId).get(),
  ]);
  if (payments.size > MAX_ROWS) throw new HttpsError("resource-exhausted", "This period is too large for one file. Download it month by month.");
  const rows = payments.docs.map((d) => ({ id: d.id, ...(d.data() as LedgerPayment) })).filter((p) => p.status === "success" || p.status === "voided");
  const receipts = new Map<string, LedgerReceipt>();
  const posted = rows.filter((p) => p.status === "success" && p.receiptNo);
  for (let i = 0; i < posted.length; i += 300) {
    const got = await db.getAll(...posted.slice(i, i + 300).map((p) => db.collection("feeReceipts").doc(p.receiptNo!)));
    for (const r of got) if (r.exists) receipts.set(r.id, r.data() as LedgerReceipt);
  }
  const sheets = buildLedger({
    schoolName: caller.school.name, period, preparedBy: caller.name, now: Date.now(), heads: policy.heads,
    levels: (structure.get("levels") as string[] | undefined) ?? [], accounts: accounts.docs.map((d) => d.data() as ReportAccount), payments: rows, receipts,
  });
  await logActivity(caller, "ledger_downloaded", `Downloaded ${period.label} ledger`);
  return { ok: true, paid: true, fileName: `ledger-${caller.schoolId}-${period.key}.xlsx`, sheets };
});

/** Scheduler job: confirm prompts that were approved after the browser stopped waiting. Nothing pending means no Paystack calls. */
export async function syncPendingExports(): Promise<void> {
  const snap = await db.collection("ledgerExports").where("status", "==", "pending").limit(50).get();
  for (const d of snap.docs) {
    const doc = d.data() as ExportDoc;
    if (!await confirmPaid(d.ref, doc) && Date.now() - Number(doc.lastRequestAt) > 3_600_000) await d.ref.update({ status: "unpaid" });
  }
}
