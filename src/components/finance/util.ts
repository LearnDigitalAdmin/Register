export const kes = (minor: number) => `KES ${(minor / 100).toLocaleString('en-KE', { minimumFractionDigits: minor % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
export const toMinor = (v: string) => Math.round(Number(v.replace(/,/g, '')) * 100);
export const errMsg = (e: unknown) => (e as { message?: string })?.message?.replace(/^.*?:\s*/, '') || 'Something went wrong. Please try again.';
export const today = () => new Date(Date.now() + 3 * 3_600_000).toISOString().slice(0, 10);
export type Viewer = { uid: string; role: 'schoolAdmin' | 'bursar' };
