import type { ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getAdminMessages } from '@/lib/i18n';
import { SuggestionAdminError } from '@/lib/suggestions/client';

const h = vi.hoisted(() => ({
  states: [] as unknown[],
  cursor: 0,
  effects: [] as (() => unknown)[],
  refs: [] as { current: unknown }[],
  refCursor: 0,
  getDetail: vi.fn(),
  decide: vi.fn(),
  markObsolete: vi.fn(),
}));

vi.mock('react', async (original) => {
  const actual = await original<typeof import('react')>();
  return {
    ...actual,
    useState: (initial: unknown) => {
      const i = h.cursor++;
      if (!(i in h.states)) {
        h.states[i] = typeof initial === 'function' ? (initial as () => unknown)() : initial;
      }
      return [
        h.states[i],
        (v: unknown) => {
          h.states[i] = typeof v === 'function' ? (v as (prev: unknown) => unknown)(h.states[i]) : v;
        },
      ];
    },
    useRef: (initial: unknown) => {
      const i = h.refCursor++;
      if (!(i in h.refs)) h.refs[i] = { current: initial };
      return h.refs[i];
    },
    useId: () => 'adm-sug-unit',
    useCallback: (fn: unknown) => fn,
    useEffect: (fn: () => unknown) => {
      h.effects.push(fn);
    },
  };
});

vi.mock('@/lib/suggestions/client', async (original) => ({
  ...(await original<typeof import('@/lib/suggestions/client')>()),
  getAdminSuggestionDetail: h.getDetail,
  decideAdminSuggestion: h.decide,
  markAdminSuggestionObsolete: h.markObsolete,
}));

import { AdminSuggestionDetailClient } from './AdminSuggestionDetailClient';

type Node = ReactElement<Record<string, unknown>>;

function nodes(tree: unknown): Node[] {
  if (Array.isArray(tree)) return tree.flatMap(nodes);
  if (!tree || typeof tree !== 'object' || !('props' in tree)) return [];
  const n = tree as Node;
  return [n, ...nodes(n.props.children)];
}

function text(tree: unknown): string {
  if (typeof tree === 'string' || typeof tree === 'number') return String(tree);
  if (Array.isArray(tree)) return tree.map(text).join('');
  if (tree && typeof tree === 'object' && 'props' in tree) {
    return text((tree as Node).props.children);
  }
  return '';
}

function render() {
  h.cursor = 0;
  h.refCursor = 0;
  return AdminSuggestionDetailClient({ id: '12' });
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 15));

beforeEach(() => {
  h.states = [];
  h.refs = [];
  h.effects = [];
  vi.clearAllMocks();
});

describe('AdminSuggestionDetailClient conflict, stale, obsolete, and note validation', () => {
  it('handles 409 STALE by reloading current target without faking applied', async () => {
    const s = getAdminMessages().suggestions;
    let staleLoaded = false;
    h.getDetail.mockImplementation(async () => ({
      id: 12,
      kind: 'rename_ingredient',
      targetId: 'ca-chua',
      lang: 'vi',
      proposedValue: 'Cà chua bi',
      proposedValueEn: null,
      baseValue: 'Cà chua',
      baseVersion: 1,
      status: 'open',
      decisionNote: null,
      approvedValue: null,
      resolvedAt: null,
      createdAt: '2026-12-28T10:00:00Z',
      duplicateOpenCount: 1,
      submitter: { id: 9, displayName: 'Linh' },
      target: {
        id: 'ca-chua',
        nameVi: staleLoaded ? 'Cà chua chín' : 'Cà chua',
        nameEn: 'Tomato',
        version: staleLoaded ? 2 : 1,
      },
      stale: staleLoaded,
    }));
    h.decide.mockImplementationOnce(async () => {
      staleLoaded = true;
      throw new SuggestionAdminError(409, 'STALE', 'stale', {
        id: 'ca-chua',
        nameVi: 'Cà chua chín',
        nameEn: 'Tomato',
        version: 2,
      });
    });

    render();
    for (const eff of h.effects.splice(0)) eff();
    await flush();

    let tree = render();
    const form = nodes(tree).find((n) => n.type === 'form')!;
    (form.props.onSubmit as (e: { preventDefault: () => void }) => void)({ preventDefault() {} });
    tree = render();
    const confirmBtn = nodes(tree).find(
      (n) => text(n) === s.confirm && typeof n.props.onClick === 'function',
    )!;
    await (confirmBtn.props.onClick as () => Promise<void>)();
    await flush();

    const after = render();
    expect(h.getDetail).toHaveBeenCalledTimes(2);
    expect(text(after)).toContain(s.staleConflict);
    expect(text(after)).toContain(s.staleWarning);
    expect(text(after)).toContain('Cà chua chín');
    expect(text(after)).not.toContain('Đã chấp nhận — áp dụng cho');
  });

  it('handles 409 ALREADY_EXISTS by showing conflicting target and allowing markObsolete confirmation', async () => {
    const s = getAdminMessages().suggestions;
    let obsoleted = false;
    h.getDetail.mockImplementation(async () => ({
      id: 12,
      kind: 'new_ingredient',
      targetId: null,
      lang: null,
      proposedValue: 'Cà chua',
      proposedValueEn: 'Tomato',
      baseValue: null,
      baseVersion: null,
      status: obsoleted ? 'obsolete' : 'open',
      decisionNote: null,
      approvedValue: null,
      resolvedAt: obsoleted ? '2026-12-28T10:15:00Z' : null,
      createdAt: '2026-12-28T10:00:00Z',
      duplicateOpenCount: 1,
      submitter: { id: 9, displayName: 'Linh' },
      target: null,
      stale: false,
    }));
    h.decide.mockRejectedValueOnce(
      new SuggestionAdminError(409, 'ALREADY_EXISTS', 'exists', {
        id: 'ca-chua',
        nameVi: 'Cà chua',
        nameEn: 'Tomato',
        version: 1,
      }),
    );
    h.markObsolete.mockImplementationOnce(async () => {
      obsoleted = true;
      return {
        id: 12,
        status: 'obsolete',
        approvedValue: null,
        createdTargetId: null,
        resolvedAt: '2026-12-28T10:15:00Z',
      };
    });

    render();
    for (const eff of h.effects.splice(0)) eff();
    await flush();

    let tree = render();
    const form = nodes(tree).find((n) => n.type === 'form')!;
    (form.props.onSubmit as (e: { preventDefault: () => void }) => void)({ preventDefault() {} });
    tree = render();
    await (
      nodes(tree).find((n) => text(n) === s.confirm && typeof n.props.onClick === 'function')!
        .props.onClick as () => Promise<void>
    )();
    await flush();

    tree = render();
    expect(text(tree)).toContain(s.alreadyExistsConflict);
    expect(
      nodes(tree).some((n) => n.props['data-testid'] === 'already-exists-current-card'),
    ).toBe(true);

    const obsoleteBtn = nodes(tree).find(
      (n) => n.props['data-testid'] === 'mark-obsolete-button',
    )!;
    (obsoleteBtn.props.onClick as () => void)();
    tree = render();
    await (
      nodes(tree).find((n) => text(n) === s.confirm && typeof n.props.onClick === 'function')!
        .props.onClick as () => Promise<void>
    )();
    await flush();

    const finalTree = render();
    expect(h.markObsolete).toHaveBeenCalledTimes(1);
    expect(text(finalTree)).toContain(s.obsoleteMessage);
    expect(nodes(finalTree).filter((n) => n.type === 'form')).toHaveLength(0);
  });

  it('requires non-empty note on reject and handles 409 ALREADY_DECIDED reload', async () => {
    const s = getAdminMessages().suggestions;
    let decided = false;
    h.getDetail.mockImplementation(async () => ({
      id: 12,
      kind: 'rename_unit',
      targetId: 'qua',
      lang: 'vi',
      proposedValue: 'trái',
      proposedValueEn: null,
      baseValue: 'quả',
      baseVersion: 0,
      status: decided ? 'rejected' : 'open',
      decisionNote: decided ? 'Other admin' : null,
      approvedValue: null,
      resolvedAt: decided ? '2026-12-28T10:15:00Z' : null,
      createdAt: '2026-12-28T10:00:00Z',
      duplicateOpenCount: 1,
      submitter: null,
      target: { id: 'qua', nameVi: 'quả', nameEn: 'pcs', version: 0 },
      stale: false,
    }));
    h.decide.mockImplementationOnce(async () => {
      decided = true;
      throw new SuggestionAdminError(409, 'ALREADY_DECIDED', 'decided');
    });

    render();
    for (const eff of h.effects.splice(0)) eff();
    await flush();

    let tree = render();
    const rejectRadio = nodes(tree).filter((n) => n.type === 'input')[1]!;
    (rejectRadio.props.onChange as () => void)();
    tree = render();
    (nodes(tree).find((n) => n.type === 'form')!.props.onSubmit as (e: {
      preventDefault: () => void;
    }) => void)({ preventDefault() {} });
    tree = render();
    expect(text(nodes(tree).find((n) => n.props.role === 'alert'))).toContain(s.invalidNote);
    expect(h.decide).not.toHaveBeenCalled();

    const textarea = nodes(tree).find((n) => n.type === 'textarea')!;
    (textarea.props.onChange as (e: { target: { value: string } }) => void)({
      target: { value: 'Giữ nguyên tên quả' },
    });
    tree = render();
    (nodes(tree).find((n) => n.type === 'form')!.props.onSubmit as (e: {
      preventDefault: () => void;
    }) => void)({ preventDefault() {} });
    tree = render();
    await (
      nodes(tree).find((n) => text(n) === s.confirm && typeof n.props.onClick === 'function')!
        .props.onClick as () => Promise<void>
    )();
    await flush();

    const after = render();
    expect(text(after)).toContain(s.alreadyDecidedConflict);
    expect(nodes(after).filter((n) => n.type === 'form')).toHaveLength(0);
  });
});
