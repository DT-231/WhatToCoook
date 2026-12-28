import type { ReactElement } from 'react';
import { expect, it, vi } from 'vitest';
import { AdminApiError } from '@/lib/admin/clientAuth';
const h = vi.hoisted(() => ({ states: [] as unknown[], cursor: 0, effects: [] as (() => unknown)[], request: vi.fn() }));
vi.mock('react', async original => ({ ...await original<typeof import('react')>(),
  useState: (initial: unknown) => { const i = h.cursor++; if (!(i in h.states)) h.states[i] = initial; return [h.states[i], (v: unknown) => { h.states[i] = v; }]; },
  useRef: (initial: unknown) => { const i = h.cursor++; if (!(i in h.states)) h.states[i] = { current: initial }; return h.states[i]; },
  useId: () => 'admin-unit', useCallback: (fn: unknown) => fn, useEffect: (fn: () => unknown) => { h.effects.push(fn); },
}));
vi.mock('@/lib/reports/client', async original => ({ ...await original<object>(), reportAdminRequest: h.request }));
import { AdminReportDetailClient } from './AdminReportDetailClient';
type Node = ReactElement<Record<string, unknown>>;
function nodes(tree: unknown): Node[] { if (Array.isArray(tree)) return tree.flatMap(nodes); if (!tree || typeof tree !== 'object' || !('props' in tree)) return []; const n = tree as Node; return [n, ...nodes(n.props.children)]; }
function text(tree: unknown): string { if (typeof tree === 'string') return tree; if (Array.isArray(tree)) return tree.map(text).join(''); if (tree && typeof tree === 'object' && 'props' in tree) return text((tree as Node).props.children); return ''; }
function render() { h.cursor = 0; return AdminReportDetailClient({ id: '1' }); }
const flush = () => new Promise(resolve => setTimeout(resolve, 10));
for (const unhide of [false, true]) it(`409 ${unhide ? 'NOT_HIDDEN' : 'ALREADY_DECIDED'} reloads new data once and removes stale action`, async () => {
  h.states = []; h.effects = []; h.request.mockReset(); let changed = false;
  const detail = () => ({ report: { status: changed || unhide ? 'actioned' : 'open', targetType: 'post', target: { postId: 1, contentStatus: unhide && !changed ? 'hidden' : 'published' } }, reports: [], decisions: [], body: 'Meal' });
  h.request.mockImplementation(async (_path, _guard, options) => { if (options?.body) { changed = true; throw new AdminApiError(409, unhide ? 'NOT_HIDDEN' : 'ALREADY_DECIDED', 'Conflict'); } return detail(); });
  render(); for (const effect of h.effects.splice(0)) effect(); await flush();
  let tree = render();
  if (unhide) (nodes(tree).find(n => text(n) === 'Bỏ ẩn' && typeof n.props.onClick === 'function')!.props.onClick as () => void)();
  tree = render();
  const textarea = nodes(tree).filter(n => n.type === 'textarea').at(-1)!;
  (textarea.props.onChange as (e: unknown) => void)({ target: { value: 'Reason' } });
  tree = render();
  if (!unhide) { (nodes(tree).find(n => n.type === 'form')!.props.onSubmit as (e: unknown) => void)({ preventDefault() {} }); tree = render(); }
  const confirm = nodes(tree).find(n => text(n) === 'Xác nhận' && typeof n.props.onClick === 'function')!;
  await (confirm.props.onClick as () => Promise<void>)(); await flush();
  expect(h.request.mock.calls.filter(c => c[2]?.body)).toHaveLength(1);
  expect(h.request.mock.calls.filter(c => !c[2]?.body)).toHaveLength(2);
  tree = render(); expect(text(tree)).toContain(unhide ? 'Nội dung không còn bị ẩn' : 'Báo cáo đã được xử lý bởi người khác');
  expect(nodes(tree).some(n => text(n) === (unhide ? 'Bỏ ẩn' : 'Lưu quyết định') && typeof n.props.onClick === 'function')).toBe(false);
  if (!unhide) expect(nodes(tree).filter(n => n.type === 'form')).toHaveLength(0);
});
