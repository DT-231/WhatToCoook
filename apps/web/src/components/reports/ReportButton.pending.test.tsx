import type { ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getMessages } from '@/lib/i18n';
import { MemberApiError } from '@/lib/member/client';

// Hook-level unit harness: flush effects and render again, without adding a DOM dependency.
const h = vi.hoisted(() => ({ states: [] as unknown[], cursor: 0, effects: [] as (() => unknown)[], submit: vi.fn(), post: vi.fn() }));
vi.mock('react', async importOriginal => ({ ...await importOriginal<typeof import('react')>(),
  useState: (initial: unknown) => { const i = h.cursor++; if (!(i in h.states)) h.states[i] = initial; return [h.states[i], (v: unknown) => { h.states[i] = v; }]; },
  useRef: (initial: unknown) => { const i = h.cursor++; if (!(i in h.states)) h.states[i] = { current: initial }; return h.states[i]; },
  useId: () => 'report-unit', useEffect: (effect: () => unknown) => { h.effects.push(effect); },
}));
vi.mock('next/navigation', () => ({ usePathname: () => '/vi/posts/1' }));
vi.mock('@/components/member/MemberSessionProvider', () => ({ useMemberSession: () => ({ member: { email: 'reader@example.test' } }) }));
vi.mock('@/lib/posts/client', () => ({ getMemberPost: h.post }));
vi.mock('@/lib/reports/client', async original => ({ ...await original<object>(), submitReport: h.submit }));
import { ReportButton } from './ReportButton';
type Node = ReactElement<Record<string, unknown>>;
function nodes(tree: unknown): Node[] {
  if (Array.isArray(tree)) return tree.flatMap(nodes);
  if (!tree || typeof tree !== 'object' || !('props' in tree)) return [];
  const node = tree as Node; return [node, ...nodes(node.props.children)];
}
const props = { type: 'comment' as 'comment' | 'post', id: 1, locale: 'vi' as const, m: getMessages('vi') };
function render(extra = {}) { h.cursor = 0; return ReportButton({ ...props, ...extra }); }
function text(tree: unknown): string { if (typeof tree === 'string') return tree; if (Array.isArray(tree)) return tree.map(text).join(''); if (tree && typeof tree === 'object' && 'props' in tree) return text((tree as Node).props.children); return ''; }
beforeEach(() => { h.states = []; h.effects = []; vi.clearAllMocks(); h.post.mockResolvedValue({ isAuthor: true, status: 'published', body: 'Own' }); });
describe('report pending contract', () => {
  for (const outcome of ['created', 'duplicate', 'server', 'network']) it(`does not announce receipt before ${outcome}; repeated submits make one request`, async () => {
    let resolve!: (v: boolean) => void, reject!: (v: unknown) => void;
    h.submit.mockReturnValue(new Promise<boolean>((a, b) => { resolve = a; reject = b; }));
    const tree = render(); const form = nodes(tree).find(n => n.type === 'form')!;
    const submit = form.props.onSubmit as (e: { preventDefault: () => void }) => void;
    for (let i = 0; i < 6; i++) submit({ preventDefault() {} });
    expect(h.submit).toHaveBeenCalledTimes(1);
    const pending = render(); expect(text(nodes(pending).find(n => n.props.role === 'status'))).toBe('');
    expect(text(nodes(pending).find(n => n.props['data-testid']))).toBe('Báo cáo');
    if (outcome === 'created' || outcome === 'duplicate') resolve(outcome === 'duplicate');
    else reject(outcome === 'server' ? new MemberApiError(500, 'FAILED', 'Failed') : new TypeError('Network'));
    await new Promise(resolve => setTimeout(resolve, 0));
    const result = text(nodes(render()).find(n => n.props.role === 'status'));
    expect(result).toBe(outcome === 'created' ? props.m.reports.accepted : outcome === 'duplicate' ? props.m.reports.duplicate : '');
  });
  for (const mine of [false, true]) it(`hides an own post after permission effects, mine=${mine}`, async () => {
    render({ type: 'post', mine }); for (const effect of h.effects.splice(0)) effect();
    await Promise.resolve(); await Promise.resolve();
    expect(render({ type: 'post', mine })).toBeNull();
    if (!mine) expect(h.post).toHaveBeenCalledTimes(1);
  });
  it('hides own comments after effects', () => { render({ mine: true }); for (const effect of h.effects.splice(0)) effect(); expect(render({ mine: true })).toBeNull(); });
  for (const c of [
    { status: 400, code: 'INVALID_PARAMETER', message: props.m.reports.invalid, login: false, gone: false },
    { status: 400, code: 'CANNOT_REPORT_OWN', message: props.m.reports.own, login: false, gone: false },
    { status: 401, code: 'UNAUTHORIZED', message: props.m.reports.login, login: true, gone: false },
    { status: 404, code: 'NOT_FOUND', message: props.m.reports.unavailable, login: false, gone: true },
  ]) it(`maps comment error ${c.status} ${c.code}, preserves input, and updates login/gone state`, async () => {
    h.submit.mockRejectedValueOnce(new MemberApiError(c.status, c.code, c.code));
    const initial = nodes(render());
    (initial.find(n => n.type === 'textarea')!.props.onChange as (e: { target: { value: string } }) => void)({ target: { value: 'Giữ ghi chú 😀' } });
    (initial.find(n => n.type === 'input' && n.props.value === 'abusive')!.props.onChange as () => void)();
    (nodes(render()).find(n => n.type === 'form')!.props.onSubmit as (e: { preventDefault: () => void }) => void)({ preventDefault() {} });
    await new Promise(resolve => setTimeout(resolve, 0));
    const after = nodes(render());
    expect(text(after.find(n => n.props.role === 'alert'))).toBe(`⚠ ${c.message}`);
    expect(after.find(n => n.type === 'textarea')?.props.value).toBe('Giữ ghi chú 😀');
    expect(after.find(n => n.type === 'input' && n.props.value === 'abusive')?.props.checked).toBe(true);
    const link = after.find(n => n.type === 'a');
    expect(Boolean(link)).toBe(c.login);
    if (link) { expect(link.props.href).toBe('/vi/login?next=%2Fvi%2Fposts%2F1'); expect(text(link)).toBe(props.m.reports.login); }
    expect(after.some(n => n.props['data-testid'] === 'report-comment-1')).toBe(!c.gone);
  });
});
