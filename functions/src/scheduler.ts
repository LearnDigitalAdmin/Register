/**
 * The ONE scheduler. It ticks every 10 minutes (Nairobi time) and runs the due jobs together; a failing job never stops the others.
 * Daily jobs are claimed in Firestore before they run, so a repeated tick can never send the same SMS twice.
 * To add a job: write an exported async function and add one line below.
 */
import { onSchedule } from "firebase-functions/scheduler";
import * as admin from "firebase-admin";
import { REGISTER_SECRETS_BUNDLE } from "./fees/secrets";
import { syncPendingSettlements } from "./fees/settlement";
import { syncPendingExports } from "./finance/exports";
import { sendRegisterReminders, finaliseUnmarkedRegisters } from "./registerReminders";
import { runDueScheduledMessages } from "./scheduledMessagesPoller";

/** Nairobi is UTC+3 all year. */
export function eatClock(now: number): { day: string; minutes: number } {
  const d = new Date(now + 3 * 3_600_000);
  return { day: d.toISOString().slice(0, 10), minutes: d.getUTCHours() * 60 + d.getUTCMinutes() };
}

/** `from` / `until` are minutes after midnight, Nairobi time. Outside the window the job waits for tomorrow. */
export const DAILY_JOBS = [
  { name: "registerReminder", from: 10 * 60, until: 11 * 60, run: sendRegisterReminders },
  { name: "registerFinalise", from: 12 * 60, until: 24 * 60, run: finaliseUnmarkedRegisters },
];

async function claimDaily(name: string, day: string): Promise<boolean> {
  const db = admin.firestore();
  const ref = db.collection("scheduler_state").doc(name);
  return db.runTransaction(async (tx) => {
    if ((await tx.get(ref)).get("lastDay") === day) return false;
    tx.set(ref, { lastDay: day, claimedAt: Date.now() });
    return true;
  });
}

async function runJob(name: string, job: () => Promise<void>): Promise<void> {
  const started = Date.now();
  try { await job(); console.log(`job ${name}: done in ${Date.now() - started}ms`); }
  catch (e) { console.error(`job ${name} failed:`, (e as Error)?.message || e); }
}

export const registerScheduler = onSchedule(
  { schedule: "*/10 * * * *", timeZone: "Africa/Nairobi", region: "europe-west1", memory: "512MiB", timeoutSeconds: 540, maxInstances: 1, secrets: [REGISTER_SECRETS_BUNDLE] },
  async () => {
    const { day, minutes } = eatClock(Date.now());
    // Side by side, so a long reminder run never eats into the time the other jobs have.
    await Promise.all([
      runJob("settlementSync", syncPendingSettlements),
      runJob("ledgerPayments", syncPendingExports),
      runJob("scheduledMessages", runDueScheduledMessages),
      ...DAILY_JOBS.filter((j) => minutes >= j.from && minutes < j.until)
        .map((j) => runJob(j.name, async () => { if (await claimDaily(j.name, day)) await j.run(); })),
    ]);
  },
);
