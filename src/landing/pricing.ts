/** Cost estimates for the public calculator, using the same price tiers and fee engine the product charges with. */
import { getSmsTier, KES_RATE_PER_TOKEN } from '../types';
import { quote, type Quote } from '../shared/feeMath';

/** A fee receipt is 3 tokens per SMS part (usually two parts), plus 1 token to alert the school admin. */
export const RECEIPT_TOKENS = 7;

export const tokenRate = (students: number): number => KES_RATE_PER_TOKEN[getSmsTier(students)];

export function smsEstimate(i: { students: number; alertsPerDay: number; days: number; broadcasts: number; parts: number }) {
  const tokens = (i.alertsPerDay * i.days + i.broadcasts * i.students) * i.parts; // 1 token = 1 SMS part to 1 number
  const rate = tokenRate(i.students);
  return { tokens, rate, kes: tokens * rate };
}

export function feeEstimate(i: { students: number; payments: number; averageKes: number; parentSharePct: number; receipts: boolean }): { one: Quote; collected: number; parentExtra: number; schoolCost: number; schoolGets: number; receiptTokens: number; receiptKes: number } | null {
  if (!(i.averageKes >= 100 && i.averageKes <= 10_000_000)) return null;
  const one = quote(Math.round(i.averageKes) * 100, i.parentSharePct);
  const n = i.payments;
  const receiptTokens = i.receipts ? n * RECEIPT_TOKENS : 0;
  return {
    one,
    collected: (one.feeMinor / 100) * n,
    parentExtra: (one.parentExtraMinor / 100) * n,
    schoolCost: (one.schoolBearsMinor / 100) * n,
    schoolGets: (one.schoolNetMinor / 100) * n,
    receiptTokens,
    receiptKes: receiptTokens * tokenRate(i.students),
  };
}
