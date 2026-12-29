import { collection, doc, getDoc, getDocs, limit, orderBy, query, where } from 'firebase/firestore';
import { getFunctions, httpsCallable } from 'firebase/functions';
import app, { db } from '../firebase';

const fns = getFunctions(app, 'africa-south1');
const call = <I, O>(name: string) => async (data: I): Promise<O> => (await httpsCallable<I, O>(fns, name)(data)).data;

export interface SettlementView { status: 'pending' | 'verified' | 'rejected'; bankCode?: string; accountLast4?: string; accountName?: string; holdUntil?: number; changedAt?: number }
export interface FeeSettings { parentSharePct?: number; payCode?: string; settlementView?: SettlementView }
export interface FeeItem { id: string; name: string; amountMinor: number; headId?: string }
export interface FeeStructure { id: string; termKey: string; classCode: string; items: FeeItem[]; dueAt: number; publishedAt: number | null; publishedCount?: number }
export interface FeeCharge { name: string; termKey: string; amountMinor: number; paidMinor: number; balanceMinor: number; dueAt: number; source: string; headId?: string; rank?: number }
export interface StudentAccount { id: string; schoolId: string; studentId: string; studentName: string; admissionNo: string; classCode: string; charges: Record<string, FeeCharge>; owedMinor: number; creditMinor: number; paidMinor?: number }
export interface FeePayment { id: string; studentId: string; status: string; feeMinor: number; chargeMinor: number; createdAt: number; paidAt?: number; receiptNo?: string; payerPhone?: string; initiatedBy?: string; method?: string; externalRef?: string; recordedBy?: string; recordedByName?: string; voidReason?: string }
export interface Bank { name: string; code: string; type: string }
export interface PayoutDetails { bankCode: string; accountNumber: string; accountName: string }

export const saveFeeSettings = call<{ parentSharePct: number }, { ok: true; payCode: string }>('saveFeeSettings');
export const listFeeBanks = call<Record<string, never>, { banks: Bank[] }>('listFeeBanks');
export const requestSettlementOtp = call<PayoutDetails, { ok: true; sentTo: string }>('requestSettlementOtp');
export const saveSettlementAccount = call<PayoutDetails & { code: string }, { ok: true; status: string }>('saveSettlementAccount');
export const checkSettlementStatus = call<Record<string, never>, { ok: true; status: SettlementView['status'] }>('checkSettlementStatus');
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
  const s = await getDocs(query(collection(db, 'studentAccounts'), where('schoolId', '==', schoolId), limit(10000)));
  return s.docs.map(d => ({ id: d.id, ...(d.data() as Omit<StudentAccount, 'id'>) }));
}
export async function listPayments(schoolId: string): Promise<FeePayment[]> {
  const s = await getDocs(query(collection(db, 'feePayments'), where('schoolId', '==', schoolId), orderBy('createdAt', 'desc'), limit(300)));
  return s.docs.map(d => ({ id: d.id, ...(d.data() as Omit<FeePayment, 'id'>) }));
}

export interface Branding { displayName?: string; tagline?: string; address?: string; phone?: string; email?: string; accent?: string; footerNote?: string; hasLogo?: boolean }
export const createSigningLink = call<Record<string, never>, { url: string }>('createSigningLink');
export const saveSchoolBranding = call<Required<Omit<Branding, 'hasLogo'>>, { ok: true }>('saveSchoolBranding');
export const saveSchoolLogo = call<{ base64: string }, { ok: true }>('saveSchoolLogo');
export const removeSchoolLogo = call<Record<string, never>, { ok: true }>('removeSchoolLogo');
export const adminRequestFeePayment = call<{ studentId: string; payPhone: string; amountMinor?: number }, { ok: true; reference: string; displayText: string; chargeMinor: number; parentExtraMinor: number }>('adminRequestFeePayment');
export const sendFeeStructureSms = call<{ termKey: string; classCode: string }, { ok: true; recipients: number; tokens: number }>('sendFeeStructureSms');

export async function getBranding(schoolId: string): Promise<Branding> {
  const s = await getDoc(doc(db, 'schoolBranding', schoolId));
  return (s.data() as Branding | undefined) ?? {};
}
export async function getStudentPhone(studentId: string): Promise<string> {
  const s = await getDoc(doc(db, 'students', studentId));
  const d = s.data() as { parentPhone?: string; parentWhatsApp?: string } | undefined;
  return d?.parentPhone || d?.parentWhatsApp || '';
}
export async function getPaymentStatus(reference: string): Promise<{ status: string; receiptNo?: string }> {
  const s = await getDoc(doc(db, 'feePayments', reference));
  return (s.data() as { status: string; receiptNo?: string } | undefined) ?? { status: 'pending' };
}
export async function listClassAccounts(schoolId: string, classCodes: string[]): Promise<StudentAccount[]> {
  const out: StudentAccount[] = [];
  for (const c of classCodes) {
    const s = await getDocs(query(collection(db, 'studentAccounts'), where('schoolId', '==', schoolId), where('classCode', '==', c), limit(500)));
    out.push(...s.docs.map(d => ({ id: d.id, ...(d.data() as Omit<StudentAccount, 'id'>) })));
  }
  return out;
}
