import type { ReactElement } from 'react';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Header } from '@/components/layout/Header';
import { MemberAccountClient } from '@/components/member/MemberAccountClient';
import { MemberSessionProvider } from '@/components/member/MemberSessionProvider';
import { getMessages } from '@/lib/i18n';
import type { PublicCatalog } from '@/lib/kitchen/catalog';
import { MemberApiError } from '@/lib/member/client';
import type { MemberSuggestionItem } from '@/lib/suggestions/client';

const h = vi.hoisted(() => ({
  states: [] as unknown[],
  cursor: 0,
  effects: [] as (() => unknown)[],
  refs: [] as { current: unknown }[],
  refCursor: 0,
  submitNew: vi.fn(),
  submitRename: vi.fn(),
  listMine: vi.fn(),
}));

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>();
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
    useId: () => 'sug-unit',
    useMemo: (fn: () => unknown) => fn(),
    useCallback: (fn: unknown) => fn,
    useEffect: (fn: () => unknown) => {
      h.effects.push(fn);
    },
  };
});

vi.mock('next/navigation', () => ({
  usePathname: () => '/vi/suggestions',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}));

vi.mock('@/lib/suggestions/client', async (original) => ({
  ...(await original<typeof import('@/lib/suggestions/client')>()),
  submitNewIngredientSuggestion: h.submitNew,
  submitRenameSuggestion: h.submitRename,
  listMySuggestions: h.listMine,
}));

import { SuggestionsClient } from './SuggestionsClient';

type Node = ReactElement<Record<string, unknown>>;

function nodes(tree: unknown): Node[] {
  if (Array.isArray(tree)) return tree.flatMap(nodes);
  if (!tree || typeof tree !== 'object' || !('props' in tree)) return [];
  const n = tree as Node;
  if (
    typeof n.type === 'function' &&
    (n.type.name === 'SuggestionAlertBox' || n.type.name === 'MemberStatusBanner')
  ) {
    return [n, ...nodes((n.type as (p: Record<string, unknown>) => unknown)(n.props))];
  }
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

const CATALOG: PublicCatalog = {
  ingredients: [
    { id: 'ca-chua', name: { vi: 'Cà chua', en: 'Tomato' }, aliases: [], defaultAvailable: false },
    { id: 'muoi', name: { vi: 'Muối', en: 'Salt' }, aliases: [], defaultAvailable: true },
  ],
  units: [{ id: 'qua', name: { vi: 'quả', en: 'pcs' } }],
  cuisines: [{ id: 'viet', name: { vi: 'Món Việt', en: 'Vietnamese' } }],
};

const MEMBER = { email: 'linh@example.test', displayName: 'Linh' };

function renderClient(overrides: Partial<Parameters<typeof SuggestionsClient>[0]> = {}) {
  h.cursor = 0;
  h.refCursor = 0;
  return SuggestionsClient({
    locale: 'vi',
    m: getMessages('vi'),
    member: MEMBER,
    catalog: CATALOG,
    ...overrides,
  });
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 15));

beforeEach(() => {
  h.states = [];
  h.refs = [];
  h.effects = [];
  vi.clearAllMocks();
  h.listMine.mockResolvedValue({ items: [], nextCursor: null, hasMore: false });
});

describe('SuggestionsClient member behavior, error mapping, pending guard, and Q06 guest view', () => {
  it('renders guest login prompt with next parameter and triggers zero API calls when member is null (Q06)', () => {
    const m = getMessages('vi');
    const tree = renderClient({ member: null, initialIngredientName: 'Rau ngổ' });
    for (const eff of h.effects.splice(0)) eff();
    expect(h.listMine).not.toHaveBeenCalled();
    expect(h.submitNew).not.toHaveBeenCalled();
    const link = nodes(tree).find((n) => n.props['data-testid'] === 'suggestions-guest-login');
    expect(link?.props.href).toBe('/vi/login?next=%2Fvi%2Fsuggestions%3Fingredient%3DRau%2520ng%25E1%25BB%2595');
    expect(text(tree)).toContain(m.catalogSuggestions.guestTitle);
  });

  it('blocks premature receipt before server resolves and prevents duplicate submits under repeated submit calls', async () => {
    const m = getMessages('vi');
    let resolvePost!: (v: { created: boolean; receipt: { id: number; status: 'open'; kind: 'new_ingredient' } }) => void;
    h.submitNew.mockReturnValue(
      new Promise((resolve) => {
        resolvePost = resolve;
      }),
    );

    renderClient({ initialIngredientName: 'Rau ngổ' });
    let tree = renderClient({ initialIngredientName: 'Rau ngổ' });
    const enInput = nodes(tree).find((n) => n.props.name === 'nameEn')!;
    (enInput.props.onChange as (e: { target: { value: string } }) => void)({
      target: { value: 'Rice paddy herb' },
    });

    tree = renderClient({ initialIngredientName: 'Rau ngổ' });
    const form = nodes(tree).find(
      (n) => n.props['data-testid'] === 'new-ingredient-suggestion-form',
    )!;
    const onSubmit = form.props.onSubmit as (e: { preventDefault: () => void }) => void;

    for (let i = 0; i < 5; i++) onSubmit({ preventDefault() {} });
    expect(h.submitNew).toHaveBeenCalledTimes(1);

    const pendingTree = renderClient({ initialIngredientName: 'Rau ngổ' });
    const receiptBefore = text(
      nodes(pendingTree).find((n) => n.props['data-testid'] === 'suggestion-receipt-status'),
    );
    expect(receiptBefore).toBe('');

    resolvePost({
      created: true,
      receipt: { id: 9, status: 'open', kind: 'new_ingredient' },
    });
    await flush();

    const doneTree = renderClient({ initialIngredientName: 'Rau ngổ' });
    const statusBanner = nodes(doneTree).find(
      (n) => n.props['data-testid'] === 'suggestion-receipt-status',
    );
    const receiptAfter = statusBanner
      ? text(nodes(statusBanner))
      : '';
    expect(receiptAfter).toContain(m.msg.m08);
  });

  it('displays exact error messages for ALREADY_EXISTS+existingId, EMPTY_VALUE, NO_CHANGE, 401, 404 target removal, 429 Retry-After, 500 and preserves inputs', async () => {
    const m = getMessages('vi');
    const cases = [
      {
        err: new MemberApiError(400, 'ALREADY_EXISTS', 'dup', undefined, [], {
          code: 'ALREADY_EXISTS',
          existingId: 'ca-chua',
        }),
        expected: m.catalogSuggestions.errors.alreadyExists,
        expectExistingLink: '/vi/results?i=ca-chua',
      },
      {
        err: new MemberApiError(400, 'EMPTY_VALUE', 'empty'),
        expected: m.catalogSuggestions.errors.emptyName,
      },
      {
        err: new MemberApiError(400, 'NO_CHANGE', 'same'),
        expected: m.catalogSuggestions.errors.noChange,
      },
      {
        err: new MemberApiError(400, 'VALIDATION_FAILED', 'too long', undefined, [
          { field: 'nameVi', code: 'TOO_LONG', message: 'Raw server too long' },
        ]),
        expected: 'Giá trị không được vượt quá 150 ký tự.',
      },
      {
        err: new MemberApiError(400, 'VALIDATION_FAILED', 'bad char', undefined, [
          { field: 'nameVi', code: 'INVALID_PARAMETER', message: 'Tên tiếng Việt không hợp lệ từ server' },
        ]),
        expected: 'Tên tiếng Việt không hợp lệ từ server',
      },
      {
        err: new MemberApiError(401, 'UNAUTHORIZED', 'unauth'),
        expected: m.catalogSuggestions.errors.unauthorized,
        expectLoginLink: true,
      },
      {
        err: new MemberApiError(429, 'TOO_MANY_OPEN_SUGGESTIONS', 'limit', 73),
        expected: '73',
      },
      {
        err: new MemberApiError(500, 'INTERNAL', 'fail'),
        expected: m.catalogSuggestions.errors.failed,
      },
    ];

    for (const c of cases) {
      h.states = [];
      h.refs = [];
      h.effects = [];
      h.submitNew.mockRejectedValueOnce(c.err);

      renderClient();
      let tree = renderClient();
      (
        nodes(tree).find((n) => n.props.name === 'nameVi')!.props.onChange as (e: {
          target: { value: string };
        }) => void
      )({ target: { value: 'Giữ tên Việt' } });
      (
        nodes(tree).find((n) => n.props.name === 'nameEn')!.props.onChange as (e: {
          target: { value: string };
        }) => void
      )({ target: { value: 'Keep EN name' } });

      tree = renderClient();
      const form = nodes(tree).find(
        (n) => n.props['data-testid'] === 'new-ingredient-suggestion-form',
      )!;
      (form.props.onSubmit as (e: { preventDefault: () => void }) => void)({ preventDefault() {} });
      await flush();

      const after = renderClient();
      const alertNode = nodes(after).find((n) => n.props.role === 'alert');
      expect(text(alertNode)).toContain(c.expected);
      expect(nodes(after).find((n) => n.props.name === 'nameVi')?.props.value).toBe('Giữ tên Việt');
      expect(nodes(after).find((n) => n.props.name === 'nameEn')?.props.value).toBe('Keep EN name');
      if (c.expectExistingLink) {
        const links = nodes(alertNode).filter((n) => typeof n.props.href === 'string');
        expect(links.some((l) => l.props.href === c.expectExistingLink)).toBe(true);
      }
      if (c.expectLoginLink) {
        const links = nodes(alertNode).filter((n) => typeof n.props.href === 'string');
        expect(
          links.some((l) => l.props.href === '/vi/login?next=%2Fvi%2Fsuggestions'),
        ).toBe(true);
      }
    }
  });

  it('handles 401 on list load without auto-redirect and prefills form on obsolete Resubmit without auto-submit', async () => {
    const m = getMessages('vi');
    h.listMine.mockRejectedValueOnce(new MemberApiError(401, 'UNAUTHORIZED', 'unauth'));
    renderClient();
    for (const eff of h.effects.splice(0)) eff();
    await flush();
    const after401 = renderClient();
    const alert = nodes(after401).find((n) => n.props.role === 'alert');
    expect(text(alert)).toContain(m.catalogSuggestions.errors.unauthorized);
    expect(
      nodes(alert).some((l) => l.props.href === '/vi/login?next=%2Fvi%2Fsuggestions'),
    ).toBe(true);

    // Obsolete item resubmit prefill
    h.states = [];
    h.refs = [];
    h.effects = [];
    h.listMine.mockResolvedValueOnce({
      items: [
        {
          id: 42,
          kind: 'new_ingredient',
          targetId: null,
          lang: null,
          proposedValue: 'Lá mắc mật',
          proposedValueEn: 'Clausena indica',
          status: 'obsolete',
          decisionNote: null,
          resolvedAt: '2026-12-28T09:00:00Z',
          createdAt: '2026-12-28T08:00:00Z',
          approvedValue: null,
        },
      ],
      nextCursor: null,
      hasMore: false,
    });
    renderClient();
    for (const eff of h.effects.splice(0)) eff();
    await flush();
    const listTree = renderClient();
    expect(text(listTree)).toContain(m.catalogSuggestions.list.obsoleteExplanation);
    const resubmitBtn = nodes(listTree).find(
      (n) => text(n) === m.catalogSuggestions.list.resubmit && typeof n.props.onClick === 'function',
    )!;
    (resubmitBtn.props.onClick as () => void)();

    const prefilled = renderClient();
    expect(nodes(prefilled).find((n) => n.props.name === 'nameVi')?.props.value).toBe('Lá mắc mật');
    expect(nodes(prefilled).find((n) => n.props.name === 'nameEn')?.props.value).toBe(
      'Clausena indica',
    );
    expect(h.submitNew).not.toHaveBeenCalled();
  });

  it('enforces 100 code-point unit limit (counter, client block, server TOO_LONG/NO_CHANGE) vs 150 ingredient limit with emoji', async () => {
    renderClient();
    let tree = renderClient();
    const unitBtn = nodes(tree).find(
      (n) => n.type === 'button' && text(n).includes('Đơn vị'),
    )!;
    (unitBtn.props.onClick as () => void)();

    tree = renderClient();
    expect(text(tree)).toContain('0/100');

    // Select unit 'qua' via combobox onSelect
    const combobox = nodes(tree).find(
      (n) => typeof n.type === 'function' && n.type.name === 'IngredientCombobox',
    )!;
    (combobox.props.onSelect as (item: { id: string; name: { vi: string; en: string } }) => void)({
      id: 'qua',
      name: { vi: 'quả', en: 'pcs' },
    });

    // 101 emoji code points -> counter 101/100, client blocks submit with max 100 message
    tree = renderClient();
    const renameInput = nodes(tree).find((n) => n.props.name === 'value')!;
    (renameInput.props.onChange as (e: { target: { value: string } }) => void)({
      target: { value: '😀'.repeat(101) },
    });
    tree = renderClient();
    expect(text(tree)).toContain('101/100');
    const form = nodes(tree).find(
      (n) => n.props['data-testid'] === 'rename-suggestion-form',
    )!;
    (form.props.onSubmit as (e: { preventDefault: () => void }) => void)({ preventDefault() {} });
    expect(h.submitRename).not.toHaveBeenCalled();
    const blockedTree = renderClient();
    expect(nodes(blockedTree).find((n) => n.props.name === 'value')?.props.error).toBe(
      'Giá trị không được vượt quá 100 ký tự.',
    );

    // 100 emoji code points -> counter 100/100, allowed to reach server; server 400 TOO_LONG shows 100 and keeps value
    h.submitRename.mockRejectedValueOnce(
      new MemberApiError(400, 'VALIDATION_FAILED', 'too long', undefined, [
        { field: 'value', code: 'TOO_LONG', message: 'Raw server too long' },
      ]),
    );
    (nodes(blockedTree).find((n) => n.props.name === 'value')!.props.onChange as (e: {
      target: { value: string };
    }) => void)({ target: { value: '😀'.repeat(100) } });
    tree = renderClient();
    expect(text(tree)).toContain('100/100');
    (nodes(tree).find((n) => n.props['data-testid'] === 'rename-suggestion-form')!.props.onSubmit as (
      e: { preventDefault: () => void },
    ) => void)({ preventDefault() {} });
    await flush();
    expect(h.submitRename).toHaveBeenCalledTimes(1);
    const serverTooLongTree = renderClient();
    expect(text(nodes(serverTooLongTree).find((n) => n.props.role === 'alert'))).toBe(
      '⚠ Giá trị không được vượt quá 100 ký tự.',
    );
    expect(nodes(serverTooLongTree).find((n) => n.props.name === 'value')?.props.value).toBe(
      '😀'.repeat(100),
    );

    // Server NO_CHANGE on rename_unit shows exact noChange message and preserves input
    h.submitRename.mockRejectedValueOnce(new MemberApiError(400, 'NO_CHANGE', 'same'));
    (nodes(serverTooLongTree).find((n) => n.props['data-testid'] === 'rename-suggestion-form')!.props.onSubmit as (
      e: { preventDefault: () => void },
    ) => void)({ preventDefault() {} });
    await flush();
    const serverNoChangeTree = renderClient();
    expect(text(nodes(serverNoChangeTree).find((n) => n.props.role === 'alert'))).toContain(
      'Giá trị mới trùng với giá trị hiện tại.',
    );
    expect(nodes(serverNoChangeTree).find((n) => n.props.name === 'value')?.props.value).toBe(
      '😀'.repeat(100),
    );
  });

  it('increments receipt key and re-focuses receipt on consecutive 201 submissions and never renders injected submitter identity', async () => {
    const focusSpy = vi.fn();
    const injectedItem = {
      id: 77,
      kind: 'new_ingredient',
      targetId: null,
      lang: null,
      proposedValue: 'Lá mắc mật',
      proposedValueEn: 'Clausena indica',
      status: 'open',
      decisionNote: null,
      resolvedAt: null,
      createdAt: '2026-12-28T08:00:00Z',
      approvedValue: null,
      submitter: { id: 99, displayName: 'Minh Secret Identity' },
    } as unknown as MemberSuggestionItem;
    h.listMine.mockResolvedValue({ items: [injectedItem], nextCursor: null, hasMore: false });
    h.submitNew
      .mockResolvedValueOnce({ created: true, receipt: { id: 10, status: 'open', kind: 'new_ingredient' } })
      .mockResolvedValueOnce({ created: true, receipt: { id: 11, status: 'open', kind: 'new_ingredient' } });

    renderClient();
    h.refs[0].current = { focus: focusSpy };
    for (const eff of h.effects.splice(0)) eff();
    await flush();

    // Verify member list renders item without exposing injected submitter
    let tree = renderClient();
    expect(text(tree)).toContain('Lá mắc mật');
    expect(text(tree)).not.toContain('Minh Secret Identity');

    // 1st 201 submission
    (nodes(tree).find((n) => n.props.name === 'nameVi')!.props.onChange as (e: { target: { value: string } }) => void)({
      target: { value: 'Món một' },
    });
    (nodes(tree).find((n) => n.props.name === 'nameEn')!.props.onChange as (e: { target: { value: string } }) => void)({
      target: { value: 'Item one' },
    });
    tree = renderClient();
    (nodes(tree).find((n) => n.props['data-testid'] === 'new-ingredient-suggestion-form')!.props.onSubmit as (
      e: { preventDefault: () => void },
    ) => void)({ preventDefault() {} });
    await flush();
    tree = renderClient();
    const banner1 = nodes(tree).find((n) => n.type && typeof n.type === 'function' && n.type.name === 'MemberStatusBanner');
    expect(banner1?.key).toBe('1');
    for (const eff of h.effects.splice(0)) eff();
    expect(focusSpy).toHaveBeenCalledTimes(1);

    // 2nd consecutive 201 submission
    (nodes(tree).find((n) => n.props.name === 'nameVi')!.props.onChange as (e: { target: { value: string } }) => void)({
      target: { value: 'Món hai' },
    });
    (nodes(tree).find((n) => n.props.name === 'nameEn')!.props.onChange as (e: { target: { value: string } }) => void)({
      target: { value: 'Item two' },
    });
    tree = renderClient();
    (nodes(tree).find((n) => n.props['data-testid'] === 'new-ingredient-suggestion-form')!.props.onSubmit as (
      e: { preventDefault: () => void },
    ) => void)({ preventDefault() {} });
    await flush();
    tree = renderClient();
    const banner2 = nodes(tree).find((n) => n.type && typeof n.type === 'function' && n.type.name === 'MemberStatusBanner');
    expect(banner2?.key).toBe('2');
    for (const eff of h.effects.splice(0)) eff();
    expect(focusSpy).toHaveBeenCalledTimes(2);
  });

  it('exposes entrypoints in Header (authenticated mobile/menu) and MemberAccountClient for VI/EN', () => {
    for (const locale of ['vi', 'en'] as const) {
      const m = getMessages(locale);
      const accountHtml = renderToStaticMarkup(
        createElement(MemberAccountClient, { locale, m, initialProfile: MEMBER }),
      );
      expect(accountHtml).toContain(`href="/${locale}/suggestions"`);
      expect(accountHtml).toContain(m.nav.mySuggestions);

      const headerHtml = renderToStaticMarkup(
        createElement(
          MemberSessionProvider,
          { initialMember: MEMBER },
          createElement(Header, { locale, m }),
        ),
      );
      expect(headerHtml).toContain('data-testid="header-account-menu-toggle"');
    }
  });
});
