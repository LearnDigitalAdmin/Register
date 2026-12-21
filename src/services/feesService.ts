import { collection, doc, getDoc, getDocs, limit, query, where } from 'firebase/firestore';
import { getFunctions, httpsCallable } from 'firebase/functions';
import app, { db } from '../firebase';

const fns = getFunctions(app, 'africa-south1');
const call = <I, O>(name: string) => async (data: I): Promise<O> => (await httpsCallable<I, O>(fns, name)(data)).data;

export interface SettlementView { status: 'pending' | 'verified' | 'rejected'; bankCode?: string; accountLast4?: string; accountName?: string; holdUntil?: number; changedAt?: number }
export interface FeeSettings { parentSharePct?: number; payCode?: string; settlementView?: SettlementView }
export interface FeeItem { id: string; name: string; amountMinor: number }
export interface FeeStructure { id: string; termKey: string; classCode: string; items: FeeItem[]; dueAt: number; publishedAt: number | null; publishedCount?: number }
export interface FeeCharge { name: string; termKey: string; amountMinor: number; paidMinor: number; balanceMinor: number; dueAt: number; source: string }
export interface StudentAccount { id: string; studentId: string; studentName: string; admissionNo: string; classCode: string; charges: Record<string, FeeCharge>; owedMinor: number; creditMinor: number; paidMinor?: number }
export interface FeePayment { id: string; studentId: string; status: string; feeMinor: number; chargeMinor: number; createdAt: number; receiptNo?: string; payerPhone?: string }
export interface Bank { name: string; code: string; type: string }

export const saveFeeSettings = call<{ parentSharePct: number }, { ok: true; payCode: string }>('saveFeeSettings');
export const listFeeBanks = call<Record<string, never>, { banks: Bank[] }>('listFeeBanks');
export const saveSettlementAccount = call<{ bankCode: string; accountNumber: string; accountName: string }, { ok: true; status: string; holdUntil: number }>('saveSettlementAccount');
export const saveFeeStructure = call<{ termKey: string; classCode: string; items: FeeItem[]; dueDate: string }, { ok: true }>('saveFeeStructure');
export const publishFees = call<{ termKey: string; classCode?: string }, { ok: true; classes: number; students: number }>('publishFees');
export const saveStudentFeeOverride = call<Record<string, unknown>, { ok: true }>('saveStudentFeeOverride');

export async function getFeeSettings(schoolId: string): Promise<FeeSettings> {
  const s = await getDoc(doc(db, 'schoolFeeSettings', schoolId));
  return (s.data() as FeeSettings | undefined) ?? {};
}
export async function listStructures(schoolId: string): Promise<FeeStructure[]> {
  const s = await getDocs(query(collection(db, 'feeStructures'), where('schoolId', '==', schoolId)));
  return s.docs.map(d => ({ id: d.id, ...(d.data() as Omit<FeeStructure, 'id'>) }));
}
export async function listAccounts(schoolId: string): Promise<StudentAccount[]> {
  const s = await getDocs(query(collection(db, 'studentAccounts'), where('schoolId', '==', schoolId), limit(3000)));
  return s.docs.map(d => ({ id: d.id, ...(d.data() as Omit<StudentAccount, 'id'>) }));
}
export async function listPayments(schoolId: string): Promise<FeePayment[]> {
  const s = await getDocs(query(collection(db, 'feePayments'), where('schoolId', '==', schoolId), limit(200)));
  return s.docs.map(d => ({ id: d.id, ...(d.data() as Omit<FeePayment, 'id'>) })).sort((a, b) => b.createdAt - a.createdAt);
}
