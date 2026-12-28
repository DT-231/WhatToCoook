import { ensureCsrfHeader, MemberApiError, parseMemberApiError } from '@/lib/member/client';
import { AdminApiError, notifyAdminSessionExpired, fetchFreshCsrfToken, readCsrfCookie } from '@/lib/admin/clientAuth';
import type { Locale } from '@/lib/i18n';

export const reasons = ['spam', 'abusive', 'inappropriate', 'copyright', 'other'] as const;
export type Reason = typeof reasons[number];
export type ReportItem = { id: number; targetType: 'post' | 'comment'; reason: Reason; createdAt: string; status: 'open' | 'actioned' | 'dismissed'; reporterCount: number; target: { postId: number; commentId: number | null; excerpt: string; authorDisplayName: string | null; visibility: string; contentStatus: string } };
export type ReportPage = { items: ReportItem[]; nextCursor: string | null; hasMore: boolean };
export type ReportDetail = { report: ReportItem; body: string; reports: { id: number; reason: Reason; note: string | null; status: string; createdAt: string; reporter: { id: number | null; displayName: string | null } | null; resolvedAt: string | null; resolvedBy: string | null; decisionNote: string | null }[]; decisions: { actor: string; action: string; detail: string | null; createdAt: string }[] };
export const noteLength = (value: string) => Array.from(value).length;
export function validNote(value: string, required = false): boolean {
  return (!required || !!value.trim()) && noteLength(value) <= 500 && !Array.from(value).some(c => { const n = c.codePointAt(0)!; return c === '<' || c === '>' || n < 32 && n !== 9 && n !== 10 && n !== 13 || n >= 127 && n <= 159 || n >= 0xd800 && n <= 0xdfff; });
}
function object(v: unknown): v is Record<string, unknown> { return !!v && typeof v === 'object'; }
const positive = (v: unknown): v is number => Number.isSafeInteger(v) && Number(v) > 0;
const nullableText = (v: unknown) => v === null || typeof v === 'string';
const date = (v: unknown) => typeof v === 'string' && Number.isFinite(Date.parse(v));
export function isReportItem(v: unknown): v is ReportItem {
  if (!object(v) || !object(v.target)) return false;
  const t = v.target;
  return positive(v.id) && (v.targetType === 'post' || v.targetType === 'comment') && reasons.some(r => r === v.reason) && date(v.createdAt) && ['open','actioned','dismissed'].some(s => s === v.status) && Number.isSafeInteger(v.reporterCount) && Number(v.reporterCount) >= 0 && positive(t.postId) && (t.commentId === null || positive(t.commentId)) && typeof t.excerpt === 'string' && nullableText(t.authorDisplayName) && typeof t.visibility === 'string' && typeof t.contentStatus === 'string';
}
export function isReportPage(v: unknown): v is ReportPage { return object(v) && Array.isArray(v.items) && v.items.every(isReportItem) && nullableText(v.nextCursor) && typeof v.hasMore === 'boolean' && (!v.hasMore || typeof v.nextCursor === 'string' && !!v.nextCursor); }
export function isReportDetail(v: unknown): v is ReportDetail {
  return object(v) && isReportItem(v.report) && typeof v.body === 'string' && Array.isArray(v.reports) && v.reports.every(r => object(r) && positive(r.id) && reasons.some(x => x === r.reason) && nullableText(r.note) && typeof r.status === 'string' && date(r.createdAt) && (r.reporter === null || object(r.reporter) && (r.reporter.id === null || positive(r.reporter.id)) && nullableText(r.reporter.displayName))) && Array.isArray(v.decisions) && v.decisions.every(d => object(d) && typeof d.actor === 'string' && typeof d.action === 'string' && nullableText(d.detail) && date(d.createdAt));
}
export async function submitReport(type: 'post' | 'comment', id: number, reason: Reason, note: string, locale: Locale): Promise<boolean> {
  const csrf = await ensureCsrfHeader(locale, fetch);
  const res = await fetch(`/api/member/${type === 'post' ? 'posts' : 'comments'}/${id}/report`, { method: 'POST', cache: 'no-store', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', [csrf.headerName]: csrf.token }, body: JSON.stringify({ reason, note }) });
  if (!res.ok) {
    const err = await parseMemberApiError(res, locale);
    const retry = res.headers.get('retry-after');
    const seconds = retry && Number.isFinite(Date.parse(retry)) ? Math.max(0, Math.ceil((Date.parse(retry) - Date.now()) / 1000)) : undefined;
    throw new MemberApiError(err.status, err.code, err.detail, err.retryAfterSeconds ?? seconds, err.errors);
  }
  const receipt: unknown = await res.json();
  if ((res.status !== 200 && res.status !== 201) || !object(receipt) || !positive(receipt.id) || receipt.status !== 'received') throw new MemberApiError(502, 'INVALID_RESPONSE', 'INVALID_RESPONSE');
  return res.status === 200;
}
export async function reportAdminRequest<T>(path: string, guard: (v: unknown) => v is T, options: { body?: unknown; signal?: AbortSignal } = {}): Promise<T> {
  const headers: Record<string,string> = { Accept: 'application/json' };
  if (options.body !== undefined) {
    const token = readCsrfCookie();
    const csrf = token ? { headerName: 'X-XSRF-TOKEN', token } : await fetchFreshCsrfToken();
    headers[csrf.headerName] = csrf.token; headers['Content-Type'] = 'application/json';
  }
  const res = await fetch(path, { method: options.body === undefined ? 'GET' : 'POST', cache: 'no-store', credentials: 'same-origin', headers, signal: options.signal, body: options.body === undefined ? undefined : JSON.stringify(options.body) });
  if (!res.ok) {
    const data = await res.json().catch(() => null);
    if (res.status === 401) notifyAdminSessionExpired();
    throw new AdminApiError(res.status, typeof data?.code === 'string' ? data.code : 'REQUEST_FAILED', 'Không thể hoàn tất yêu cầu');
  }
  const raw = await res.text(); const data: unknown = raw ? JSON.parse(raw) : undefined;
  if (!guard(data)) throw new AdminApiError(502, 'INVALID_RESPONSE', 'Phản hồi không hợp lệ');
  return data;
}
export const isEmpty = (v: unknown): v is undefined => v === undefined;
