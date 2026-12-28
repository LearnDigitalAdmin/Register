/** Turns a period's records into the ledger workbook (sheets of rows). Pure, so the arithmetic is unit-tested. */
import { FeeHead, LedgerPeriod, ReportAccount, headKeyOf, summarise } from "../shared/feeBooks";

export interface LedgerPayment {
  status: string; feeMinor: number; dayKey: string; receiptNo?: string; studentId: string; method?: string; externalRef?: string;
  recordedByName?: string; voidReason?: string; paidAt?: number;
}
export interface LedgerReceipt { allocations?: { itemId: string; name: string; appliedMinor: number }[]; creditAddedMinor?: number }
export type Cell = string | number;
export interface Sheet { name: string; rows: Cell[][] }

const money = (minor: number): number => Math.round(minor) / 100;
const METHOD: Record<string, string> = { cash: "Cash", bank: "Bank deposit", cheque: "Cheque", mpesa: "M-PESA (direct)", other: "Other" };
const ONLINE = "M-PESA (online)";

export function buildLedger(i: {
  schoolName: string; period: LedgerPeriod; preparedBy: string; now: number; heads: FeeHead[]; levels: string[];
  accounts: ReportAccount[]; payments: LedgerPayment[]; receipts: Map<string, LedgerReceipt>;
}): Sheet[] {
  const students = new Map(i.accounts.map((a) => [a.studentId, a]));
  const scope = { year: String(i.period.year), ...(i.period.term ? { term: i.period.term } : {}) };
  const payments = [...i.payments].sort((a, b) => a.dayKey.localeCompare(b.dayKey) || (a.paidAt ?? 0) - (b.paidAt ?? 0));

  // Analysed cash book: one column per vote head that received money in the period.
  const columns = new Map<string, string>();
  const lines = payments.map((p) => {
    const ok = p.status === "success";
    const rc = i.receipts.get(p.receiptNo ?? "");
    const split = new Map<string, number>();
    for (const al of ok ? rc?.allocations ?? [] : []) {
      const charge = students.get(p.studentId)?.charges?.[al.itemId] ?? { name: al.name };
      const key = headKeyOf(i.heads, charge);
      columns.set(key, i.heads.find((h) => h.id === key)?.name ?? al.name);
      split.set(key, (split.get(key) ?? 0) + al.appliedMinor);
    }
    return { p, ok, split, credit: ok ? rc?.creditAddedMinor ?? 0 : 0 };
  });
  const order = [...columns.keys()].sort((a, b) => {
    const at = (k: string) => { const n = i.heads.findIndex((h) => h.id === k); return n < 0 ? 999 : n; };
    return at(a) - at(b);
  });

  const journal: Cell[][] = [["Date", "Receipt", "Admission no.", "Student", "Class", "Method", "Reference", "Amount (KES)",
    ...order.map((k) => columns.get(k)!), "Advance / credit", "Status", "Recorded by", "Void reason"]];
  const byMethod = new Map<string, number>();
  const byHead = new Map<string, number>();
  const byClass = new Map<string, number>();
  let collected = 0, credit = 0, voided = 0;
  for (const { p, ok, split, credit: cr } of lines) {
    const s = students.get(p.studentId);
    const method = p.method ? METHOD[p.method] ?? p.method : ONLINE;
    journal.push([p.dayKey, p.receiptNo ?? "", s?.admissionNo ?? "", s?.studentName ?? "", s?.classCode ?? "", method, p.externalRef ?? "",
      money(p.feeMinor), ...order.map((k) => money(split.get(k) ?? 0)), money(cr), ok ? "Posted" : "VOID", p.recordedByName ?? "Online", p.voidReason ?? ""]);
    if (!ok) { voided++; continue; }
    collected += p.feeMinor; credit += cr;
    byMethod.set(method, (byMethod.get(method) ?? 0) + p.feeMinor);
    byClass.set(s?.classCode ?? "", (byClass.get(s?.classCode ?? "") ?? 0) + p.feeMinor);
    for (const [k, v] of split) byHead.set(k, (byHead.get(k) ?? 0) + v);
  }
  journal.push(["TOTAL (posted)", "", "", "", "", "", "", money(collected),
    ...order.map((k) => money(byHead.get(k) ?? 0)), money(credit), "", "", ""]);

  const positionHeader = ["Billed", "Paid", "Balance"];
  const heads = summarise(i.accounts, i.heads, i.levels, "head", scope);
  const classes = summarise(i.accounts, i.heads, i.levels, "class", scope);
  const headKeys = new Set([...heads.rows.map((r) => r.key), ...byHead.keys()]);
  const headRows = [...headKeys].map((k) => {
    const r = heads.rows.find((x) => x.key === k);
    return [r?.label ?? columns.get(k) ?? k, money(byHead.get(k) ?? 0), money(r?.billedMinor ?? 0), money(r?.paidMinor ?? 0), money(r?.balanceMinor ?? 0)];
  });
  const classRows = classes.rows.map((r) => [r.label, r.students, money(byClass.get(r.key) ?? 0), money(r.billedMinor), money(r.paidMinor), money(r.balanceMinor)]);

  const first = `${i.period.year}_${i.period.term ?? "T1"}`;
  const balances: Cell[][] = [["Admission no.", "Student", "Class", "Arrears brought forward", ...positionHeader, "Credit held"]];
  let arrears = 0;
  for (const a of [...i.accounts].sort((x, y) => x.classCode.localeCompare(y.classCode) || x.studentName.localeCompare(y.studentName))) {
    const brought = Object.values(a.charges ?? {}).filter((c) => c.termKey < first).reduce((n, c) => n + c.balanceMinor, 0);
    const own = summarise([a], i.heads, i.levels, "student", scope).total;
    const held = (a as ReportAccount & { creditMinor?: number }).creditMinor ?? 0;
    if (!brought && !own.billedMinor && !held) continue;
    arrears += brought;
    balances.push([a.admissionNo, a.studentName, a.classCode, money(brought), money(own.billedMinor), money(own.paidMinor), money(own.balanceMinor), money(held)]);
  }

  const stamp = new Date(i.now + 3 * 3_600_000).toISOString().slice(0, 16).replace("T", " ");
  const summary: Cell[][] = [
    [i.schoolName], [`Fee ledger: ${i.period.label}`], ["Period", `${i.period.from} to ${i.period.to}`], ["Prepared", `${stamp} EAT by ${i.preparedBy}`], [],
    ["Collected in period (KES)", money(collected)], ["of which advance / credit", money(credit)], ["Receipts posted", lines.filter((l) => l.ok).length], ["Receipts voided", voided], [],
    ["Collected by method", "KES"], ...[...byMethod].map(([k, v]) => [k, money(v)]), [],
    [`Position of ${i.period.term ? `Term ${i.period.term.slice(1)}` : "year"} ${i.period.year} fees at the preparation date`, "KES"],
    ["Billed", money(heads.total.billedMinor)], ["Paid", money(heads.total.paidMinor)], ["Outstanding", money(heads.total.balanceMinor)], ["Arrears from earlier terms", money(arrears)],
  ];
  return [
    { name: "Summary", rows: summary },
    { name: "Cash book", rows: journal },
    { name: "Vote heads", rows: [["Vote head", "Collected in period", ...positionHeader], ...headRows] },
    { name: "Classes", rows: [["Class", "Students", "Collected in period", ...positionHeader], ...classRows] },
    { name: "Student balances", rows: balances },
  ];
}
