/** Bursar and accounting data: reads go straight to Firestore (guarded by rules); anything that moves money goes to the server. */
import { collection, doc, getDoc, getDocs, limit, orderBy, query, setDoc, where } from 'firebase/firestore';
import { getFunctions, httpsCallable } from 'firebase/functions';
import app, { db } from '../firebase';
import { EMPTY_POLICY, type FeePolicy, type LedgerKind, type PriorityMode, type FeeHead, type Terms, type TermId } from '../shared/feeBooks';
import type { FeePayment } from './feesService';
import type { UserProfile } from '../types';

const fns = getFunctions(app, 'africa-south1');
const call = <I, O>(name: string, timeout = 70_000) => async (data: I): Promise<O> => (await httpsCallable<I, O>(fns, name, { timeout })(data)).data;

export const manageBursar = call<{ uid: string; action: 'approve' | 'reject' | 'remove' | 'signOn' | 'signOff' }, { ok: true }>('manageBursar');
export const recordManualPayment = call<{ studentId: string; amountMinor: number; method: string; externalRef: string; paidOn: string; note: string; chargeId?: string; sendReceipt: boolean; requestId: string }, { ok: true; receiptNo: string; smsSent: boolean }>('recordManualPayment');
export const sendFeeReceipt = call<{ reference: string }, { ok: true; smsSent: boolean }>('sendFeeReceipt');
export const voidFeePayment = call<{ reference: string; reason: string }, { ok: true }>('voidFeePayment');
export const saveFeePolicy = call<{ heads: FeeHead[]; mode: PriorityMode }, { ok: true; accounts: number }>('saveFeePolicy', 540_000);

export interface LedgerPick { kind: LedgerKind; year: number; month?: number; term?: TermId }
export interface LedgerFile { ok: true; paid: boolean; fileName?: string; sheets?: { name: string; rows: (string | number)[][] }[] }
export const requestLedgerExport = call<LedgerPick & { phone: string }, { ok: true; paid: boolean; displayText?: string }>('requestLedgerExport');
export const getLedgerExport = call<LedgerPick, LedgerFile>('getLedgerExport', 130_000);

export async function getFeePolicy(schoolId: string): Promise<FeePolicy> {
  const d = (await getDoc(doc(db, 'feeHeads', schoolId))).data() as Partial<FeePolicy> | undefined;
  return d ? { heads: d.heads ?? [], mode: d.mode ?? 'term_first', active: !!d.active } : EMPTY_POLICY;
}

export async function getTermDates(schoolId: string, year: number): Promise<Partial<Terms>> {
  return ((await getDoc(doc(db, 'termDates', `${schoolId}_${year}`))).data()?.terms as Terms | undefined) ?? {};
}
export async function saveTermDates(schoolId: string, year: number, terms: Terms): Promise<void> {
  await setDoc(doc(db, 'termDates', `${schoolId}_${year}`), { schoolId, year, terms, updatedAt: Date.now() });
}

export interface StaffMember extends UserProfile { bursarSigns?: boolean; bursarStatus?: 'active' | 'rejected' | 'removed' }
export async function listBursars(schoolId: string): Promise<StaffMember[]> {
  const s = await getDocs(query(collection(db, 'users'), where('schoolId', '==', schoolId), where('role', '==', 'bursar'), limit(50)));
  return s.docs.map(d => d.data() as StaffMember);
}

export interface Activity { id: string; actorName: string; role: string; summary: string; at: number }
export async function listActivity(schoolId: string): Promise<Activity[]> {
  const s = await getDocs(query(collection(db, 'feeActivity'), where('schoolId', '==', schoolId), orderBy('at', 'desc'), limit(150)));
  return s.docs.map(d => ({ id: d.id, ...(d.data() as Omit<Activity, 'id'>) }));
}

export async function listStudentPayments(schoolId: string, studentId: string): Promise<FeePayment[]> {
  const s = await getDocs(query(collection(db, 'feePayments'), where('schoolId', '==', schoolId), where('studentId', '==', studentId), limit(200)));
  return s.docs.map(d => ({ id: d.id, ...(d.data() as Omit<FeePayment, 'id'>) })).sort((a, b) => b.createdAt - a.createdAt);
}
