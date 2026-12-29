import { onCall, CallableRequest, HttpsError } from "firebase-functions/https";
import { REGISTER_SECRETS_BUNDLE, bundleSecret } from "./fees/secrets";
import * as admin from "firebase-admin";
import axios from "axios";
import { planDeskSms, releaseDeskSms, type DeskSmsPlan } from "./deskCommission";
import { sendHostPinnacleSms, normalizeSmsPhone as sharedNormalizeSmsPhone, sanitizeSmsText as sharedSanitizeSmsText, containsLink as sharedContainsLink } from "./smsSender";

export { registerScheduler } from "./scheduler";
export { scanSchoolForConflicts, onStudentWrittenCheckConflicts } from "./conflicts";
export { createScheduledMessage, editScheduledMessage, stopScheduledMessage, rescheduleCompletedMessage, deleteScheduledMessage, resetSchedulesForNewAcademicYear } from "./scheduleManagement";
export { allocateTokensToTeachers } from "./tokenAllocation";
export { recheckInsufficientSchedulesOnTopUp } from "./insufficientTokensRecheck";
export { saveFeeSettings, saveFeeStructure, publishFees, saveStudentFeeOverride } from "./fees/feeCallables";
export { listFeeBanks, requestSettlementOtp, saveSettlementAccount, checkSettlementStatus } from "./fees/settlement";
export { createSigningLink, saveSchoolBranding, saveSchoolLogo, removeSchoolLogo, adminRequestFeePayment, sendFeeStructureSms, autoApplyFees } from "./fees/feeExtras";

if (!admin.apps.length) {
  admin.initializeApp();
}


const db = admin.firestore();


const PAYSTACK_SECRET_KEY = bundleSecret('PAYSTACK_SECRET_KEY');
const PAYSTACK_API_BASE = "https://api.paystack.co";



// ─── Config ───────────────────────────────────────────────────────────────────
// sendHostPinnacleSms, normalizeSmsPhone, sanitizeSmsText, and containsLink now
// live in ./smsSender.ts (shared with registerReminders.ts and scheduledMessagesPoller.ts).
// Local aliases below keep the rest of this file's code unchanged.
const normalizeSmsPhone = sharedNormalizeSmsPhone;
const sanitizeSmsText = sharedSanitizeSmsText;
const containsLink = sharedContainsLink;
 
// ─── Types ────────────────────────────────────────────────────────────────────
// SmsSendOptions/SmsSendResult now live in ./smsSender.ts.
 
interface SendSmsRequest {
  /** Single phone number or array of phone numbers. */
  phone:           string | string[];
  message:         string;
  senderId?:       string;
  duplicateCheck?: boolean;
  schoolId:        string;
  schoolName:      string;
  kind?:           "tokenWarning";
}
 
 
// ─── Utils ────────────────────────────────────────────────────────────────────
// normalizeSmsPhone, sanitizeSmsText, containsLink, and sendHostPinnacleSms are now
// imported from ./smsSender.ts (aliased above) — this file no longer keeps its own copy.
 
// ─── Cloud Function ───────────────────────────────────────────────────────────
 
export const sendSms = onCall(
  {
    timeoutSeconds: 30,
    memory:         "256MiB",
    maxInstances:   10,
    region:         "africa-south1",
    cors:           true,
    secrets:        [REGISTER_SECRETS_BUNDLE],
  },
  async (request: CallableRequest<SendSmsRequest>) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "User must be authenticated.");
    const userId = request.auth.uid;
    const { phone, message, schoolId, schoolName, kind } = request.data;

    const userRef = db.doc(`users/${userId}`);
    const user = (await userRef.get()).data();
    if (!user || !schoolId || user.schoolId !== schoolId || user.pendingClass === true || !["schoolAdmin", "teacherAdmin"].includes(user.role)) {
      throw new HttpsError("permission-denied", "You can only send messages for your own school.");
    }
    if (user.role === "schoolAdmin" && (await db.doc(`schools/${schoolId}`).get()).get("adminUid") !== userId) {
      throw new HttpsError("permission-denied", "You can only send messages for your own school.");
    }

    const warning = kind === "tokenWarning";
    let raw: string[];
    let text: string;
    if (warning) {
      // Free, so fixed wording, to the sender's own number, once a day.
      const day = db.doc(`smsWarnings/${userId}_${new Date().toISOString().slice(0, 10)}`);
      await day.create({ at: Date.now() }).catch(() => { throw new HttpsError("resource-exhausted", "Warning already sent today."); });
      raw = [String(user.phone || "")];
      text = "Shule Yangu: your register was saved but parents were NOT notified because you are out of SMS tokens. Please top up.";
    } else {
      raw = Array.isArray(phone) ? phone : [phone];
      text = sanitizeSmsText(String(message || ""));
    }

    const numbers = [...new Set(raw.map((p) => normalizeSmsPhone(String(p || ""))).filter((p) => /^254[17]\d{8}$/.test(p)))];
    if (!numbers.length || numbers.length > 3000 || !text) throw new HttpsError("invalid-argument", "A valid phone number and message are required.");
    if (containsLink(text)) throw new HttpsError("invalid-argument", "Links are not allowed in parent messages. Remove any URLs and try again.");

    // Charge first, in a transaction, so parallel sends cannot spend the same tokens. Refunded if the provider refuses.
    const cost = warning ? 0 : Math.ceil(text.length / 140) * numbers.length;
    await db.runTransaction(async (tx) => {
      const balance = (await tx.get(userRef)).get("messageTokens") || 0;
      if (balance < cost) throw new HttpsError("failed-precondition", `Insufficient tokens. Need ${cost}, available ${balance}.`);
      if (cost) tx.update(userRef, { messageTokens: balance - cost });
    });

    const reference = `SMS_${userId}_${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
    const logRef = db.collection("sms-logs").doc(reference);
    await logRef.set({
      reference, userId, schoolId, schoolName: schoolName || null, phones: numbers, recipientCount: numbers.length,
      message: text, tokensUsed: cost, status: "pending", createdAt: admin.firestore.FieldValue.serverTimestamp(),
    });

    const result = await sendHostPinnacleSms({ mobile: numbers.join(","), message: text });
    await logRef.update({ status: result.success ? "sent" : "failed", raw: result.raw ?? null, error: result.error ?? null });
    if (!result.success) {
      if (cost) await userRef.update({ messageTokens: admin.firestore.FieldValue.increment(cost) });
      console.error(`SMS failed [${reference}]:`, result.error);
      throw new HttpsError("internal", "SMS delivery failed. Your tokens were not charged.");
    }
    return { success: true, message: `SMS sent to ${numbers.length} recipient(s).`, reference, recipientCount: numbers.length, tokensUsed: cost };
  },
);


interface ChargeSmsTopUpRequest {
  phone:    string;   // customer M-Pesa phone
  tokens:   number;   // tokens being purchased
  amountKes: number;  // KES amount (client should derive from tier, but we re-validate server-side)
  tier:     'small' | 'medium' | 'large';
  userId:   string;
  schoolId: string;
  schoolName: string;
}
 
/**
 * KES rate per token (must mirror frontend types.ts)
 */
const KES_RATE_PER_TOKEN: Record<'small'|'medium'|'large', number> = {
  small:  0.7,
  medium: 0.5,
  large:  0.4,
};
 
export const chargeSmsTopUp = onCall({
  timeoutSeconds: 60,
  memory: "512MiB",
  maxInstances: 10,
  region: "africa-south1",
  cors: true,
  secrets: [REGISTER_SECRETS_BUNDLE],
}, async (request: CallableRequest<ChargeSmsTopUpRequest>) => {
  try {
    if (!request.auth) {
      throw new HttpsError("unauthenticated", "User must be authenticated");
    }

    const userId = request.auth.uid;
    const email = request.auth.token.email || `${userId}@myregister.co.ke`; // fallback to userId;
 
    const { phone, tokens, schoolId, schoolName } = request.data;
    if (!Number.isInteger(tokens) || tokens < 1 || tokens > 100000 || typeof schoolId !== "string" || !schoolId) {
      throw new HttpsError("invalid-argument", "Choose a whole number of tokens.");
    }
    // Never trust a client's price tier. Same thresholds as getSmsTier in the app.
    const enrolled = (await db.collection("students").where("schoolId", "==", schoolId).count().get()).data().count;
    const tier: "small" | "medium" | "large" = enrolled <= 100 ? "small" : enrolled <= 300 ? "medium" : "large";
 
    // Server-side re-derive amount so the client can't fake a lower price
    const expectedKes = Math.round(tokens * KES_RATE_PER_TOKEN[tier] * 100) / 100;
    const amountKes   = expectedKes; // ignore whatever the client sent
 
    if (!phone || !tokens || tokens < 1 || !tier || !userId || !schoolId) {
      throw new HttpsError("invalid-argument", "phone, tokens, tier, userId, and schoolId are required");
    }
 
    // Normalise phone to +254XXXXXXXXX
    let formattedPhone = phone.replace(/[\s\-]/g, '');
    if (formattedPhone.startsWith('+254')) {
      // already good
    } else if (formattedPhone.startsWith('254')) {
      formattedPhone = '+' + formattedPhone;
    } else if (formattedPhone.startsWith('0')) {
      formattedPhone = '+254' + formattedPhone.substring(1);
    } else if (formattedPhone.startsWith('7') || formattedPhone.startsWith('1')) {
      formattedPhone = '+254' + formattedPhone;
    }
 
    // The buyer must belong to the school the tokens are bought for. Besides stopping a top-up (and its desk commission)
    // being attributed to someone else's school, this is what makes `school:<schoolId>` a trustworthy desk entity key.
    const buyer = await db.collection("users").doc(userId).get();
    if (!buyer.exists || buyer.get("schoolId") !== schoolId) {
      throw new HttpsError("permission-denied", "You can only buy SMS tokens for your own school");
    }

    const amountInCents = Math.round(amountKes * 100);
    const reference     = `SMS_${userId}_${Date.now()}`;

    // Desk commission for a school a desk agent owns. Fails open: null means "plain charge", exactly as before.
    const deskPlan: DeskSmsPlan | null = await planDeskSms({ schoolId, reference, tier, tokens });

    const chargePayload = {
      email:    email,   // Paystack requires an email
      amount:   amountInCents,
      currency: "KES",
      mobile_money: {
        phone:    formattedPhone,
        provider: "mpesa",
      },
      reference,
      ...(deskPlan ? { split_code: deskPlan.splitCode } : {}),
      metadata: {
        chargeType:  "sms_topup",
        targetProject: "project2",            // ← tells webhook to settle in project 2
        userId,
        schoolId,
        schoolName,
        tokens,
        tier,
        amountKes,
        phone: formattedPhone,
      },
    };
 
    console.log("SMS top-up charge request:", JSON.stringify(chargePayload, null, 2));
 
    let paystackResponse;
    try {
      paystackResponse = await axios.post(
        `${PAYSTACK_API_BASE}/charge`,
        chargePayload,
        {
          headers: {
            Authorization: `Bearer ${PAYSTACK_SECRET_KEY.value()}`,
            "Content-Type": "application/json",
          },
        }
      );
      if (!paystackResponse.data.status) {
        throw new HttpsError("internal", `Paystack error: ${paystackResponse.data.message}`);
      }
    } catch (chargeError) {
      // The charge never started: free a first-purchase reservation taken for it.
      if (deskPlan) await releaseDeskSms({ schoolId, reference });
      throw chargeError;
    }

    const txData = paystackResponse.data.data;
 
    // Write a pending record to project-2 Firestore
    await db.collection("sms-topup-transactions").doc(reference).set({
      reference,
      userId,
      schoolId,
      schoolName,
      tokens,
      tier,
      amountKes,
      phone: formattedPhone,
      // PAY's webhook reads this at settlement and writes the desk event (only present when a desk agent owns the school).
      ...(deskPlan ? { deskCommission: deskPlan.commission } : {}),
      status: txData.status || "pending",
      displayText: txData.display_text || null,
      accountReference: txData.account_reference || null,
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
    });
 
    console.log(`SMS top-up initiated: ${reference}, status: ${txData.status}`);
 
    return {
      success:     true,
      message:     "M-Pesa STK push sent",
      data: {
        reference,
        status:      txData.status,
        displayText: txData.display_text || "Check your phone for the M-Pesa prompt",
        accountReference: txData.account_reference,
      },
    };
  } catch (error: any) {
    console.error("Error in chargeSmsTopUp:", error);
    if (error.response) {
      console.error("Paystack error response:", error.response.data);
    }
    if (error instanceof HttpsError) throw error;
    throw new HttpsError("internal", `Failed to charge: ${error.response?.data?.message || error.message}`);
  }
});

export { addSupportAgent, removeSupportAgent, listSupportAgents } from "./supportAgents";
export { createDeskRequest, listDeskRequests } from "./deskRequests";
export { deskdelegate } from "./deskDelegate";
export { sendPhoneOtp, verifyPhoneOtp } from "./auth/phoneOtp";
export { manageBursar } from "./finance/bursars";
export { recordManualPayment, sendFeeReceipt, voidFeePayment } from "./finance/payments";
export { saveFeePolicy } from "./finance/policy";
export { requestLedgerExport, getLedgerExport } from "./finance/exports";
