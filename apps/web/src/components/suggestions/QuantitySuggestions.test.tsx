import type { ReactElement } from 'react';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MemberSessionProvider } from '@/components/member/MemberSessionProvider';
import { PostDetailView, PostOwnerActionsBar } from '@/components/posts/PostDetailView';
import { IngredientTable } from '@/components/recipe/IngredientTable';
import { Modal } from '@/components/ui/Modal';
import { getMessages } from '@/lib/i18n';
import type { PublicCatalog } from '@/lib/kitchen/catalog';
import { MemberApiError } from '@/lib/member/client';
import type { PublicRecipeDetail } from '@/lib/recipe/detail';

const h = vi.hoisted(() => ({
  states: [] as unknown[],
  cursor: 0,
  effects: [] as (() => unknown)[],
  refs: [] as { current: unknown }[],
  refCursor: 0,
  sessionMember: null as { email: string; displayName: string } | null,
  submitQuantity: vi.fn(),
  listMyQuantity: vi.fn(),
  listMyCatalog: vi.fn(),
  submitNewCatalog: vi.fn(),
  submitRenameCatalog: vi.fn(),
  listIncoming: vi.fn(),
  getIncomingDetail: vi.fn(),
  decideIncoming: vi.fn(),
  getMemberPost: vi.fn(),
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
          h.states[i] =
            typeof v === 'function' ? (v as (prev: unknown) => unknown)(h.states[i]) : v;
        },
      ];
    },
    useRef: (initial: unknown) => {
      const i = h.refCursor++;
      if (!(i in h.refs)) h.refs[i] = { current: initial };
      return h.refs[i];
    },
    useId: () => 'qty-unit',
    useMemo: (fn: () => unknown) => fn(),
    useCallback: (fn: unknown) => fn,
    useEffect: (fn: () => unknown) => {
      h.effects.push(fn);
    },
  };
});

vi.mock('next/navigation', () => ({
  usePathname: () => '/vi/posts/5',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}));

vi.mock('@/components/member/MemberSessionProvider', async (original) => ({
  ...(await original<typeof import('@/components/member/MemberSessionProvider')>()),
  useMemberSession: () => ({ member: h.sessionMember, setMember: vi.fn() }),
}));

vi.mock('@/lib/suggestions/quantity', async (original) => ({
  ...(await original<typeof import('@/lib/suggestions/quantity')>()),
  submitQuantitySuggestion: h.submitQuantity,
  listMyQuantitySuggestions: h.listMyQuantity,
  listIncomingQuantitySuggestions: h.listIncoming,
  getIncomingQuantitySuggestionDetail: h.getIncomingDetail,
  decideIncomingQuantitySuggestion: h.decideIncoming,
}));

vi.mock('@/lib/suggestions/client', async (original) => ({
  ...(await original<typeof import('@/lib/suggestions/client')>()),
  listMySuggestions: h.listMyCatalog,
  submitNewIngredientSuggestion: h.submitNewCatalog,
  submitRenameSuggestion: h.submitRenameCatalog,
}));

vi.mock('@/lib/posts/client', async (original) => ({
  ...(await original<typeof import('@/lib/posts/client')>()),
  getMemberPost: h.getMemberPost,
}));

import { IncomingQuantitySuggestionDetailClient } from './IncomingQuantitySuggestionDetailClient';
import { IncomingQuantitySuggestionsClient } from './IncomingQuantitySuggestionsClient';
import { QuantitySuggestionModal } from './QuantitySuggestionModal';
import { SuggestionsClient } from './SuggestionsClient';

type Node = ReactElement<Record<string, unknown>>;

const EXPANDABLE_COMPONENTS = new Set([
  'MyQuantitySuggestionsTab',
  'QuantityListAlertBox',
  'SuggestionAlertBox',
  'MemberStatusBanner',
  'Modal',
  'QuantitySuggestionModal',
  'QuantitySuggestionForm',
  'Button',
]);

function nodes(tree: unknown): Node[] {
  if (Array.isArray(tree)) return tree.flatMap(nodes);
  if (!tree || typeof tree !== 'object' || !('props' in tree)) return [];
  const n = tree as Node;
  if (typeof n.type === 'function' && EXPANDABLE_COMPONENTS.has(n.type.name)) {
    return [n, ...nodes((n.type as (p: Record<string, unknown>) => unknown)(n.props))];
  }
  return [n, ...nodes(n.props.children)];
}

function text(tree: unknown): string {
  if (typeof tree === 'string' || typeof tree === 'number') return String(tree);
  if (Array.isArray(tree)) return tree.map(text).join('');
  if (tree && typeof tree === 'object' && 'props' in tree) {
    const n = tree as Node;
    if (typeof n.type === 'function' && EXPANDABLE_COMPONENTS.has(n.type.name)) {
      return text((n.type as (p: Record<string, unknown>) => unknown)(n.props));
    }
    return text(n.props.children);
  }
  return '';
}

const RECIPE: PublicRecipeDetail = {
  id: 'r1',
  title: 'Canh cà chua trứng',
  language: 'vi',
  servings: 2,
  cuisine: { id: 'viet', name: { vi: 'Món Việt', en: 'Vietnamese' } },
  ingredients: [
    {
      position: 0,
      ingredient: { id: 'ca-chua', name: { vi: 'Cà chua', en: 'Tomato' } },
      amountText: '2  ',
      unit: { id: 'qua', name: { vi: 'quả', en: 'pcs' } },
      role: 'main',
      optional: false,
    },
    {
      position: 1,
      ingredient: { id: 'ca-chua', name: { vi: 'Cà chua', en: 'Tomato' } },
      amountText: '1',
      unit: null,
      role: 'secondary',
      optional: true,
    },
  ],
  steps: [{ position: 0, content: 'Nấu canh.' }],
  source: null,
  updatedAt: '2026-12-28T08:00:00Z',
};

const MEMBER = { email: 'linh@example.test', displayName: 'Linh' };
const flush = () => new Promise((resolve) => setTimeout(resolve, 15));

beforeEach(() => {
  h.states = [];
  h.refs = [];
  h.effects = [];
  h.sessionMember = null;
  vi.clearAllMocks();
});

describe('T40d Quantity Suggestions UI components', () => {
  it('keeps IngredientTable DOM unchanged without onSuggestLine and renders accessible per-row buttons by position with onSuggestLine', () => {
    const m = getMessages('vi');
    const htmlWithout = renderToStaticMarkup(
      createElement(IngredientTable, {
        locale: 'vi',
        contentLocale: 'vi',
        m,
        ingredients: RECIPE.ingredients,
        missingIdSet: null,
      }),
    );
    expect(htmlWithout).not.toContain('suggest-quantity-line-');
    expect(htmlWithout).not.toContain(m.quantitySuggestions.suggestLineButton);

    const onSuggest = vi.fn();
    const tree = IngredientTable({
      locale: 'vi',
      contentLocale: 'vi',
      m,
      ingredients: RECIPE.ingredients,
      missingIdSet: null,
      onSuggestLine: onSuggest,
    });
    const btn0 = nodes(tree).find(
      (n) => n.props['data-testid'] === 'suggest-quantity-line-0',
    )!;
    const btn1 = nodes(tree).find(
      (n) => n.props['data-testid'] === 'suggest-quantity-line-1',
    )!;
    expect(btn0.props['aria-label']).toContain('Cà chua');
    expect(btn1.props['aria-label']).toContain('Cà chua');
    (btn1.props.onClick as () => void)();
    expect(onSuggest).toHaveBeenCalledWith(RECIPE.ingredients[1]);
  });

  it('loads ONLY quantity API when initialListTab=quantity, hides link when postAvailable=false, and links obsolete when postAvailable=true', async () => {
    const m = getMessages('vi');
    h.listMyQuantity.mockResolvedValueOnce({
      items: [
        {
          id: 10,
          postId: 5,
          recipeTitle: null,
          ingredient: { id: 'duong', nameVi: 'Đường', nameEn: 'Sugar' },
          base: { amountText: '2', unit: null, servings: 4 },
          proposed: { amountText: '1', unit: null },
          status: 'rejected',
          decisionNote: 'Giữ nguyên',
          createdAt: '2026-12-28T08:00:00Z',
          resolvedAt: '2026-12-28T09:00:00Z',
          postAvailable: false,
        },
        {
          id: 11,
          postId: 6,
          recipeTitle: 'Canh cà chua',
          ingredient: { id: 'muoi', nameVi: 'Muối', nameEn: 'Salt' },
          base: { amountText: '1', unit: null, servings: 2 },
          proposed: { amountText: '2', unit: null },
          status: 'obsolete',
          decisionNote: null,
          createdAt: '2026-12-28T08:00:00Z',
          resolvedAt: '2026-12-28T09:00:00Z',
          postAvailable: true,
        },
      ],
      nextCursor: null,
      hasMore: false,
    });

    const renderQtyTab = () => {
      h.cursor = 0;
      h.refCursor = 0;
      return SuggestionsClient({
        locale: 'vi',
        m,
        member: MEMBER,
        catalog: null,
        initialListTab: 'quantity',
      });
    };

    renderQtyTab();
    for (const eff of h.effects.splice(0)) eff();
    await flush();

    expect(h.listMyQuantity).toHaveBeenCalledTimes(1);
    expect(h.listMyCatalog).not.toHaveBeenCalled();

    const tree = renderQtyTab();
    const listText = text(nodes(tree).find((n) => n.props['data-testid'] === 'my-quantity-suggestions-list'));
    expect(listText).toContain(m.quantitySuggestions.myList.postUnavailable);
    expect(listText).toContain('Giữ nguyên');
    expect(listText).toContain(m.quantitySuggestions.myList.obsoleteExplanation);

    const links = nodes(tree).filter((n) => typeof n.props.href === 'string');
    expect(links.some((l) => l.props.href === '/vi/posts/5')).toBe(false);
    expect(
      links.some(
        (l) =>
          l.props.href === '/vi/posts/6' &&
          text(l) === m.quantitySuggestions.myList.reopenPostToSuggest,
      ),
    ).toBe(true);
  });

  it('renders guest view on incoming queue with zero API calls and displays deleted submitter + hidden post cleanly', async () => {
    const m = getMessages('vi');
    const guestTree = IncomingQuantitySuggestionsClient({ locale: 'vi', m, member: null });
    for (const eff of h.effects.splice(0)) eff();
    expect(h.listIncoming).not.toHaveBeenCalled();
    expect(
      nodes(guestTree).find((n) => n.props['data-testid'] === 'incoming-guest-login')?.props.href,
    ).toBe('/vi/login?next=%2Fvi%2Fsuggestions%2Fincoming');

    h.states = [];
    h.refs = [];
    h.effects = [];
    h.listIncoming.mockResolvedValueOnce({
      items: [
        {
          id: 21,
          postId: 8,
          postHidden: true,
          recipeTitle: 'Hidden secret title',
          linePosition: 0,
          ingredient: { id: 'muoi', nameVi: 'Muối', nameEn: 'Salt' },
          base: { amountText: '1', unit: null, servings: 2 },
          proposed: { amountText: '2', unit: null },
          status: 'open',
          decisionNote: null,
          createdAt: '2026-12-28T08:00:00Z',
          resolvedAt: null,
          submitter: { id: null, displayName: null },
        },
      ],
      nextCursor: null,
      hasMore: false,
    });

    const renderQueue = () => {
      h.cursor = 0;
      h.refCursor = 0;
      return IncomingQuantitySuggestionsClient({ locale: 'vi', m, member: MEMBER });
    };
    renderQueue();
    for (const eff of h.effects.splice(0)) eff();
    await flush();

    const tree = renderQueue();
    const listStr = text(nodes(tree).find((n) => n.props['data-testid'] === 'incoming-suggestions-list'));
    expect(listStr).toContain(m.quantitySuggestions.incoming.deletedAccount);
    expect(listStr).toContain(m.quantitySuggestions.incoming.postHidden);
    expect(listStr).not.toContain('Hidden secret title');
  });

  it('uses current for open and base for resolved comparison, hides Accept when hidden/inapplicable, and handles overview error gracefully', async () => {
    const m = getMessages('vi');
    // Case 1: resolved ('accepted') uses base ('2') instead of current ('3')
    h.getIncomingDetail.mockResolvedValueOnce({
      id: 30,
      postId: 9,
      postHidden: false,
      recipeTitle: 'Canh cà chua trứng',
      linePosition: 0,
      ingredient: { id: 'ca-chua', nameVi: 'Cà chua', nameEn: 'Tomato' },
      base: { amountText: '2', unit: { id: 'qua', nameVi: 'quả', nameEn: 'pcs' }, servings: 2 },
      proposed: { amountText: '3', unit: { id: 'qua', nameVi: 'quả', nameEn: 'pcs' } },
      status: 'accepted',
      decisionNote: null,
      createdAt: '2026-12-28T08:00:00Z',
      resolvedAt: '2026-12-28T09:00:00Z',
      submitter: { id: 2, displayName: 'Minh' },
      current: {
        position: 0,
        ingredient: { id: 'ca-chua', nameVi: 'Cà chua', nameEn: 'Tomato' },
        amountText: '3',
        unit: { id: 'qua', nameVi: 'quả', nameEn: 'pcs' },
        servings: 2,
      },
      applicable: false,
    });
    h.getMemberPost.mockRejectedValueOnce(new MemberApiError(500, 'INTERNAL', 'fail'));

    const renderDetail = () => {
      h.cursor = 0;
      h.refCursor = 0;
      return IncomingQuantitySuggestionDetailClient({ locale: 'vi', m, member: MEMBER, id: '30' });
    };
    renderDetail();
    for (const eff of h.effects.splice(0)) eff();
    await flush();

    const resolvedTree = renderDetail();
    const beforeCard = nodes(resolvedTree).find(
      (n) => n.props['data-testid'] === 'quantity-compare-before',
    );
    expect(text(beforeCard)).toContain('2 quả');
    expect(text(beforeCard)).not.toContain('3 quả');
    // Overview hidden silently on error
    expect(
      nodes(resolvedTree).find((n) => n.props['data-testid'] === 'quantity-recipe-overview'),
    ).toBeUndefined();

    // Case 2: open + !applicable -> Accept hidden, Reject still shown, reason shown
    h.states = [];
    h.refs = [];
    h.effects = [];
    h.getIncomingDetail.mockResolvedValueOnce({
      id: 31,
      postId: 9,
      postHidden: false,
      recipeTitle: 'Canh cà chua trứng',
      linePosition: 0,
      ingredient: { id: 'ca-chua', nameVi: 'Cà chua', nameEn: 'Tomato' },
      base: { amountText: '2', unit: null, servings: 2 },
      proposed: { amountText: '3', unit: null },
      status: 'open',
      decisionNote: null,
      createdAt: '2026-12-28T08:00:00Z',
      resolvedAt: null,
      submitter: { id: 2, displayName: 'Minh' },
      current: {
        position: 0,
        ingredient: { id: 'ca-chua', nameVi: 'Cà chua', nameEn: 'Tomato' },
        amountText: '4',
        unit: null,
        servings: 2,
      },
      applicable: false,
    });
    h.getMemberPost.mockResolvedValueOnce({
      id: 9,
      isAuthor: true,
      authorId: 1,
      authorDisplayName: 'Linh',
      body: 'body',
      visibility: 'public',
      status: 'published',
      hiddenNotice: null,
      recipe: RECIPE,
      video: null,
      version: 0,
      createdAt: '2026-12-28T08:00:00Z',
      updatedAt: '2026-12-28T08:00:00Z',
    });

    const renderInapplicable = () => {
      h.cursor = 0;
      h.refCursor = 0;
      return IncomingQuantitySuggestionDetailClient({ locale: 'vi', m, member: MEMBER, id: '31' });
    };
    renderInapplicable();
    for (const eff of h.effects.splice(0)) eff();
    await flush();

    const inappTree = renderInapplicable();
    expect(
      nodes(inappTree).find((n) => n.props['data-testid'] === 'quantity-accept-btn'),
    ).toBeUndefined();
    expect(
      nodes(inappTree).find((n) => n.props['data-testid'] === 'quantity-reject-btn'),
    ).toBeDefined();
    expect(
      text(nodes(inappTree).find((n) => n.props['data-testid'] === 'quantity-cannot-accept-reason')),
    ).toContain(m.quantitySuggestions.detail.cannotAcceptInapplicable);
    // Overview hidden because line amount ('2  ') mismatches current ('4')
    expect(
      nodes(inappTree).find((n) => n.props['data-testid'] === 'quantity-recipe-overview'),
    ).toBeUndefined();
  });

  it('PM-01: updates detail immediately on 200 decision even if reload GET 500s, and blocks decisions after 409 STALE when reload fails', async () => {
    const m = getMessages('vi');
    const openDetail = {
      id: 40,
      postId: 9,
      postHidden: false,
      recipeTitle: 'Canh cà chua trứng',
      linePosition: 0,
      ingredient: { id: 'ca-chua', nameVi: 'Cà chua', nameEn: 'Tomato' },
      base: { amountText: '2', unit: { id: 'qua', nameVi: 'quả', nameEn: 'pcs' }, servings: 2 },
      proposed: { amountText: '4', unit: { id: 'qua', nameVi: 'quả', nameEn: 'pcs' } },
      status: 'open' as const,
      decisionNote: null,
      createdAt: '2026-12-28T08:00:00Z',
      resolvedAt: null,
      submitter: { id: 2, displayName: 'Minh' },
      current: {
        position: 0,
        ingredient: { id: 'ca-chua', nameVi: 'Cà chua', nameEn: 'Tomato' },
        amountText: '2',
        unit: { id: 'qua', nameVi: 'quả', nameEn: 'pcs' },
        servings: 2,
      },
      applicable: true,
    };

    const renderDetail = (id: string) => {
      h.cursor = 0;
      h.refCursor = 0;
      return IncomingQuantitySuggestionDetailClient({ locale: 'vi', m, member: MEMBER, id });
    };

    // Case A: decision 200 + reload GET 500 -> status is accepted, buttons hidden, load error + retry visible
    h.getIncomingDetail
      .mockResolvedValueOnce(openDetail)
      .mockRejectedValueOnce(new MemberApiError(500, 'INTERNAL', 'reload failed'));
    h.getMemberPost.mockRejectedValueOnce(new MemberApiError(500, 'INTERNAL', 'skip'));
    h.decideIncoming.mockResolvedValueOnce({
      id: 40,
      status: 'accepted',
      decisionNote: null,
      resolvedAt: '2026-12-29T10:00:00Z',
    });

    renderDetail('40');
    for (const eff of h.effects.splice(0)) eff();
    await flush();

    let tree = renderDetail('40');
    const acceptBtn = nodes(tree).find((n) => n.props['data-testid'] === 'quantity-accept-btn')!;
    expect(acceptBtn).toBeDefined();
    (acceptBtn.props.onClick as () => void)();

    tree = renderDetail('40');
    const confirmAccept = nodes(tree).find(
      (n) => n.props['data-testid'] === 'confirm-accept-quantity-btn',
    )!;
    (confirmAccept.props.onClick as () => void)();
    await flush();

    tree = renderDetail('40');
    expect(
      nodes(tree).find((n) => n.props['data-testid'] === 'quantity-accept-btn'),
    ).toBeUndefined();
    expect(
      nodes(tree).find((n) => n.props['data-testid'] === 'quantity-reject-btn'),
    ).toBeUndefined();
    expect(text(nodes(tree).find((n) => n.props['data-testid'] === 'incoming-decision-status'))).toContain(
      m.quantitySuggestions.detail.acceptedSuccess,
    );
    expect(text(tree)).toContain(m.catalogSuggestions.list.statuses.accepted);
    expect(
      text(nodes(tree).find((n) => n.props['data-testid'] === 'incoming-detail-load-error')),
    ).toContain(m.quantitySuggestions.detail.loadError);

    // Case B: 409 STALE + reload GET 500 -> blocks all decisions until reload succeeds
    h.states = [];
    h.refs = [];
    h.effects = [];
    h.getIncomingDetail
      .mockResolvedValueOnce({ ...openDetail, id: 41 })
      .mockRejectedValueOnce(new MemberApiError(500, 'INTERNAL', 'reload failed'));
    h.getMemberPost.mockRejectedValueOnce(new MemberApiError(500, 'INTERNAL', 'skip'));
    h.decideIncoming.mockRejectedValueOnce(new MemberApiError(409, 'STALE', 'stale'));

    renderDetail('41');
    for (const eff of h.effects.splice(0)) eff();
    await flush();

    tree = renderDetail('41');
    const acceptBtn41 = nodes(tree).find((n) => n.props['data-testid'] === 'quantity-accept-btn')!;
    (acceptBtn41.props.onClick as () => void)();

    tree = renderDetail('41');
    const confirm41 = nodes(tree).find(
      (n) => n.props['data-testid'] === 'confirm-accept-quantity-btn',
    )!;
    (confirm41.props.onClick as () => void)();
    await flush();

    tree = renderDetail('41');
    expect(
      nodes(tree).find((n) => n.props['data-testid'] === 'quantity-accept-btn'),
    ).toBeUndefined();
    expect(
      nodes(tree).find((n) => n.props['data-testid'] === 'quantity-reject-btn'),
    ).toBeUndefined();
    expect(
      text(nodes(tree).find((n) => n.props['data-testid'] === 'incoming-decision-alert')),
    ).toContain(m.quantitySuggestions.detail.staleError);
    expect(
      text(nodes(tree).find((n) => n.props['data-testid'] === 'incoming-detail-load-error')),
    ).toContain(m.quantitySuggestions.detail.loadError);
  });

  it('PM-03: Modal disables backdrop close by default and enables it only when closeOnBackdropClick=true', () => {
    const onCloseDefault = vi.fn();
    h.cursor = 0;
    h.refCursor = 0;
    const defaultTree = Modal({
      open: true,
      titleId: 'm-title',
      title: 'Title',
      onClose: onCloseDefault,
      closeLabel: 'Close',
      children: createElement('p', null, 'Body'),
    });
    const defaultBackdrop = nodes(defaultTree).find(
      (n) => n.props['data-testid'] === 'modal-backdrop',
    )!;
    const target = {};
    const defaultPrevent = vi.fn();
    (defaultBackdrop.props.onMouseDown as (e: unknown) => void)({
      target,
      currentTarget: target,
      preventDefault: defaultPrevent,
    });
    expect(defaultPrevent).toHaveBeenCalledTimes(1);
    (defaultBackdrop.props.onClick as (e: unknown) => void)({ target, currentTarget: target });
    expect(onCloseDefault).not.toHaveBeenCalled();

    const onCloseEnabled = vi.fn();
    h.cursor = 0;
    h.refCursor = 0;
    const enabledTree = Modal({
      open: true,
      titleId: 'm-title-2',
      title: 'Title 2',
      onClose: onCloseEnabled,
      closeLabel: 'Close',
      closeOnBackdropClick: true,
      children: createElement('p', null, 'Body'),
    });
    const enabledBackdrop = nodes(enabledTree).find(
      (n) => n.props['data-testid'] === 'modal-backdrop',
    )!;
    const enabledPrevent = vi.fn();
    (enabledBackdrop.props.onMouseDown as (e: unknown) => void)({
      target,
      currentTarget: target,
      preventDefault: enabledPrevent,
    });
    expect(enabledPrevent).toHaveBeenCalledTimes(1);
    (enabledBackdrop.props.onClick as (e: unknown) => void)({ target, currentTarget: target });
    expect(onCloseEnabled).toHaveBeenCalledTimes(1);
  });

  it('PM-06: Modal sets tabIndex=-1 without focus outline, preserves focus on backdrop mousedown, and traps Tab/Shift+Tab from dialog element', () => {
    const onClose = vi.fn();
    h.cursor = 0;
    h.refCursor = 0;
    const tree = Modal({
      open: true,
      titleId: 'm-title-6',
      title: 'Title 6',
      onClose,
      closeLabel: 'Close',
      children: createElement('p', null, 'Body'),
    });
    const backdrop = nodes(tree).find((n) => n.props['data-testid'] === 'modal-backdrop')!;
    const dialogNode = nodes(tree).find((n) => n.props.role === 'dialog')!;
    expect(dialogNode.props.tabIndex).toBe(-1);
    expect(String(dialogNode.props.className)).toContain('focus:outline-none');

    // Clicking inside dialog (target !== currentTarget) does not preventDefault so text selection remains intact
    const innerTarget = {};
    const backdropEl = {};
    const innerPrevent = vi.fn();
    (backdrop.props.onMouseDown as (e: unknown) => void)({
      target: innerTarget,
      currentTarget: backdropEl,
      preventDefault: innerPrevent,
    });
    expect(innerPrevent).not.toHaveBeenCalled();

    const firstFocus = vi.fn();
    const lastFocus = vi.fn();
    const firstEl = { focus: firstFocus };
    const lastEl = { focus: lastFocus };
    const dialogEl = {
      querySelectorAll: () => [firstEl, lastEl],
    };
    // h.refs[0] is dialogRef in Modal
    h.refs[0]!.current = dialogEl;

    try {
      vi.stubGlobal('document', { activeElement: dialogEl });

      const tabPrevent = vi.fn();
      (backdrop.props.onKeyDown as (e: unknown) => void)({
        key: 'Tab',
        shiftKey: false,
        preventDefault: tabPrevent,
      });
      expect(tabPrevent).toHaveBeenCalledTimes(1);
      expect(firstFocus).toHaveBeenCalledTimes(1);
      expect(lastFocus).not.toHaveBeenCalled();

      const shiftTabPrevent = vi.fn();
      (backdrop.props.onKeyDown as (e: unknown) => void)({
        key: 'Tab',
        shiftKey: true,
        preventDefault: shiftTabPrevent,
      });
      expect(shiftTabPrevent).toHaveBeenCalledTimes(1);
      expect(lastFocus).toHaveBeenCalledTimes(1);

      const escPrevent = vi.fn();
      const escStop = vi.fn();
      (backdrop.props.onKeyDown as (e: unknown) => void)({
        key: 'Escape',
        preventDefault: escPrevent,
        stopPropagation: escStop,
      });
      expect(escPrevent).toHaveBeenCalledTimes(1);
      expect(escStop).toHaveBeenCalledTimes(1);
      expect(onClose).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('PM-04: PostDetailView updates fetchedViewerPost immediately when PostOwnerActionsBar calls onUpdated', async () => {
    const m = getMessages('vi');
    h.sessionMember = MEMBER;
    const authorPost = {
      id: 5,
      isAuthor: true,
      authorId: 1,
      authorDisplayName: 'Linh',
      body: 'Bài công khai',
      visibility: 'public' as 'public' | 'friends' | 'private',
      status: 'published' as const,
      hiddenNotice: null,
      recipe: RECIPE,
      video: null,
      version: 0,
      createdAt: '2026-12-28T08:00:00Z',
      updatedAt: '2026-12-28T08:00:00Z',
    };
    h.getMemberPost.mockResolvedValueOnce(authorPost);

    const renderView = () => {
      h.cursor = 0;
      h.refCursor = 0;
      return PostDetailView({
        locale: 'vi',
        m,
        postId: 5,
        authorId: 1,
        authorDisplayName: 'Linh',
        body: 'Bài công khai',
        visibility: 'public',
        createdAt: '2026-12-28T08:00:00Z',
        recipe: RECIPE,
        backHref: '/vi',
        backLabel: 'Trang chủ',
      });
    };

    renderView();
    for (const eff of h.effects.splice(0)) eff();
    await flush();

    let tree = renderView();
    const actionsBar = nodes(tree).find((n) => n.type === PostOwnerActionsBar)!;
    expect((actionsBar.props.initialOwnerPost as typeof authorPost).version).toBe(0);

    (actionsBar.props.onUpdated as (p: typeof authorPost) => void)({
      ...authorPost,
      visibility: 'friends',
      version: 1,
    });

    tree = renderView();
    const updatedBar = nodes(tree).find((n) => n.type === PostOwnerActionsBar)!;
    expect((updatedBar.props.initialOwnerPost as typeof authorPost).visibility).toBe('friends');
    expect((updatedBar.props.initialOwnerPost as typeof authorPost).version).toBe(1);
  });

  it('prevents unused MemberSessionProvider import lint warning', () => {
    expect(typeof MemberSessionProvider).toBe('function');
  });

  it('QA-01: QuantitySuggestionModal moves focus to alert after consecutive errors including Retry, keeps Esc working, and focuses receipt on 201 after Retry', async () => {
    const m = getMessages('vi');
    const onClose = vi.fn();
    const alertFocusSpy = vi.fn();
    const receiptFocusSpy = vi.fn();

    const renderModal = () => {
      h.cursor = 0;
      h.refCursor = 0;
      return QuantitySuggestionModal({
        open: true,
        postId: 5,
        recipeTitle: RECIPE.title,
        contentLocale: 'vi',
        locale: 'vi',
        m,
        member: MEMBER,
        servings: 2,
        line: RECIPE.ingredients[1],
        catalogUnits: [{ id: 'qua', name: { vi: 'quả', en: 'pcs' } }],
        nextPath: '/vi/posts/5',
        onClose,
      });
    };

    h.submitQuantity
      .mockRejectedValueOnce(new MemberApiError(500, 'INTERNAL', 'err1'))
      .mockRejectedValueOnce(new MemberApiError(500, 'INTERNAL', 'err2'))
      .mockResolvedValueOnce({ created: true, receipt: { id: 90, status: 'open' } });

    let tree = renderModal();
    const amountInput = nodes(tree).find((n) => n.props.name === 'amountText')!;
    (amountInput.props.onChange as (e: { target: { value: string } }) => void)({
      target: { value: '3' },
    });

    tree = renderModal();
    const form = nodes(tree).find((n) => n.props['data-testid'] === 'quantity-suggestion-form')!;
    (form.props.onSubmit as (e: { preventDefault: () => void }) => void)({ preventDefault() {} });
    await flush();

    // Error 1 -> alert focused
    tree = renderModal();
    const alert1 = nodes(tree).find(
      (n) => n.props['data-testid'] === 'quantity-suggestion-alert',
    )!;
    expect(alert1).toBeDefined();
    expect(alert1.props.tabIndex).toBe(-1);
    expect(alert1.props.ref).toBeDefined();
    (alert1.props.ref as { current: unknown }).current = { focus: alertFocusSpy };
    for (const eff of h.effects.splice(0)) eff();
    expect(alertFocusSpy).toHaveBeenCalledTimes(1);

    // Click Retry -> Error 2 (same 500) -> alert focused again, Esc still closes modal
    const retryBtn1 = nodes(alert1).find(
      (n) => typeof n.props.onClick === 'function' && text(n) === m.quantitySuggestions.errors.retrySubmit,
    )!;
    (retryBtn1.props.onClick as () => void)();
    await flush();

    tree = renderModal();
    const alert2 = nodes(tree).find(
      (n) => n.props['data-testid'] === 'quantity-suggestion-alert',
    )!;
    expect(alert2.props.ref).toBeDefined();
    (alert2.props.ref as { current: unknown }).current = { focus: alertFocusSpy };
    for (const eff of h.effects.splice(0)) eff();
    expect(alertFocusSpy).toHaveBeenCalledTimes(2);

    const backdrop = nodes(tree).find((n) => n.props['data-testid'] === 'modal-backdrop')!;
    (backdrop.props.onKeyDown as (e: unknown) => void)({
      key: 'Escape',
      preventDefault: vi.fn(),
      stopPropagation: vi.fn(),
    });
    expect(onClose).toHaveBeenCalledTimes(1);

    // Click Retry -> 201 -> receipt focused
    const retryBtn2 = nodes(alert2).find(
      (n) => typeof n.props.onClick === 'function' && text(n) === m.quantitySuggestions.errors.retrySubmit,
    )!;
    (retryBtn2.props.onClick as () => void)();
    await flush();

    tree = renderModal();
    const receipt = nodes(tree).find(
      (n) => n.props['data-testid'] === 'quantity-suggestion-receipt',
    )!;
    expect(receipt).toBeDefined();
    (receipt.props.ref as { current: unknown }).current = { focus: receiptFocusSpy };
    for (const eff of h.effects.splice(0)) eff();
    expect(receiptFocusSpy).toHaveBeenCalledTimes(1);
  });

  it('QA-02: SuggestionsClient reloads catalog/quantity and resumes Load More after tab-switch abort without flashing empty state', async () => {
    const m = getMessages('vi');
    let catalogCall = 0;
    let catalogLoadMoreCalls = 0;
    h.listMyCatalog.mockImplementation(({ cursor, signal }: { cursor?: string | null; signal?: AbortSignal }) => {
      catalogCall++;
      if (cursor === 'cat-c1') {
        catalogLoadMoreCalls++;
        if (catalogLoadMoreCalls === 1) {
          return new Promise((_resolve, reject) => {
            signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
          });
        }
        return Promise.resolve({
          items: [
            {
              id: 100,
              kind: 'new_ingredient',
              targetId: null,
              lang: null,
              proposedValue: 'Mục trang 2 danh mục',
              proposedValueEn: 'Catalog page 2',
              status: 'open',
              decisionNote: null,
              resolvedAt: null,
              createdAt: '2026-12-28T07:00:00Z',
              approvedValue: null,
            },
          ],
          nextCursor: null,
          hasMore: false,
        });
      }
      if (catalogCall === 1) {
        return Promise.resolve({
          items: [
            {
              id: 1,
              kind: 'new_ingredient',
              targetId: null,
              lang: null,
              proposedValue: 'Mục 1',
              proposedValueEn: 'Item 1',
              status: 'open',
              decisionNote: null,
              resolvedAt: null,
              createdAt: '2026-12-28T08:00:00Z',
              approvedValue: null,
            },
          ],
          nextCursor: null,
          hasMore: false,
        });
      }
      if (catalogCall === 2) {
        // Reload after submit: stays pending until aborted
        return new Promise((_resolve, reject) => {
          signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
        });
      }
      return Promise.resolve({
        items: [
          {
            id: 99,
            kind: 'new_ingredient',
            targetId: null,
            lang: null,
            proposedValue: 'Rau vừa gửi',
            proposedValueEn: 'Just submitted herb',
            status: 'open',
            decisionNote: null,
            resolvedAt: null,
            createdAt: '2026-12-29T08:00:00Z',
            approvedValue: null,
          },
        ],
        nextCursor: 'cat-c1',
        hasMore: true,
      });
    });

    let qtyCall = 0;
    let qtyLoadMoreCalls = 0;
    h.listMyQuantity.mockImplementation(({ cursor, signal }: { cursor?: string | null; signal?: AbortSignal }) => {
      qtyCall++;
      if (cursor === 'qty-c1') {
        qtyLoadMoreCalls++;
        if (qtyLoadMoreCalls === 1) {
          return new Promise((_resolve, reject) => {
            signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
          });
        }
        return Promise.resolve({
          items: [
            {
              id: 202,
              postId: 5,
              recipeTitle: 'Canh cà chua',
              ingredient: { id: 'muoi', nameVi: 'Muối trang 2', nameEn: 'Salt page 2' },
              base: { amountText: '1', unit: null, servings: 2 },
              proposed: { amountText: '2', unit: null },
              status: 'open',
              decisionNote: null,
              createdAt: '2026-12-28T07:00:00Z',
              resolvedAt: null,
              postAvailable: true,
            },
          ],
          nextCursor: null,
          hasMore: false,
        });
      }
      if (qtyCall === 1) {
        return new Promise((_resolve, reject) => {
          signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
        });
      }
      return Promise.resolve({
        items: [
          {
            id: 201,
            postId: 5,
            recipeTitle: 'Canh cà chua',
            ingredient: { id: 'ca-chua', nameVi: 'Cà chua', nameEn: 'Tomato' },
            base: { amountText: '2', unit: null, servings: 2 },
            proposed: { amountText: '3', unit: null },
            status: 'open',
            decisionNote: null,
            createdAt: '2026-12-28T08:00:00Z',
            resolvedAt: null,
            postAvailable: true,
          },
        ],
        nextCursor: 'qty-c1',
        hasMore: true,
      });
    });

    h.submitNewCatalog.mockResolvedValueOnce({
      created: true,
      receipt: { id: 99, status: 'open', kind: 'new_ingredient' },
    });

    // Simulate React useEffect running only when activeListTab changes
    let activeTabCleanup: (() => void) | undefined;
    const runTabEffect = () => {
      const latest = h.effects.at(-1);
      h.effects.length = 0;
      activeTabCleanup?.();
      const res = latest?.();
      activeTabCleanup = typeof res === 'function' ? (res as () => void) : undefined;
    };

    const renderSuggestions = () => {
      h.cursor = 0;
      h.refCursor = 0;
      return SuggestionsClient({ locale: 'vi', m, member: MEMBER, catalog: null });
    };

    // Mount and complete initial catalog load
    renderSuggestions();
    runTabEffect();
    await flush();

    // Submit new ingredient -> refreshCatalogAfterSubmit calls loadList() (call 2), which stays pending
    let tree = renderSuggestions();
    (nodes(tree).find((n) => n.props.name === 'nameVi')!.props.onChange as (e: { target: { value: string } }) => void)({
      target: { value: 'Rau vừa gửi' },
    });
    (nodes(tree).find((n) => n.props.name === 'nameEn')!.props.onChange as (e: { target: { value: string } }) => void)({
      target: { value: 'Just submitted herb' },
    });
    tree = renderSuggestions();
    (nodes(tree).find((n) => n.props['data-testid'] === 'new-ingredient-suggestion-form')!.props.onSubmit as (e: { preventDefault: () => void }) => void)({
      preventDefault() {},
    });
    await new Promise((r) => setTimeout(r, 5));

    // Switch to Quantity tab while catalog reload is in-flight -> aborts catalog reload and starts qty load (qtyCall 1)
    tree = renderSuggestions();
    (nodes(tree).find((n) => n.props['data-testid'] === 'suggestions-list-tab-quantity')!.props.onClick as () => void)();
    tree = renderSuggestions();
    expect(text(tree)).not.toContain(m.quantitySuggestions.myList.empty);
    runTabEffect();
    await new Promise((r) => setTimeout(r, 5));

    // Switch back to Catalog while qty initial load is pending -> aborts qty load and MUST reload catalog (call 3)
    tree = renderSuggestions();
    (nodes(tree).find((n) => n.props['data-testid'] === 'suggestions-list-tab-catalog')!.props.onClick as () => void)();
    tree = renderSuggestions();
    expect(text(tree)).not.toContain(m.catalogSuggestions.list.empty);
    runTabEffect();
    await flush();

    tree = renderSuggestions();
    expect(catalogCall).toBe(3);
    expect(text(tree)).toContain('Rau vừa gửi');

    // Catalog Load More aborted mid-flight -> switch to Quantity -> return to Catalog -> resumes Load More
    const catLoadMoreBtn = nodes(tree).find(
      (n) => typeof n.props.onClick === 'function' && text(n) === m.catalogSuggestions.list.loadMore,
    )!;
    (catLoadMoreBtn.props.onClick as () => void)();
    expect(catalogLoadMoreCalls).toBe(1);
    tree = renderSuggestions();
    (nodes(tree).find((n) => n.props['data-testid'] === 'suggestions-list-tab-quantity')!.props.onClick as () => void)();
    tree = renderSuggestions();
    expect(text(tree)).not.toContain(m.quantitySuggestions.myList.empty);
    runTabEffect();
    await flush();

    tree = renderSuggestions();
    expect(qtyCall).toBe(2);
    expect(text(tree)).toContain('Cà chua');

    // Quantity Load More aborted mid-flight -> switch to Catalog (resumes Catalog Load More) -> switch back to Quantity (resumes Qty Load More)
    const qtyLoadMoreBtn = nodes(tree).find(
      (n) => typeof n.props.onClick === 'function' && text(n) === m.quantitySuggestions.myList.loadMore,
    )!;
    (qtyLoadMoreBtn.props.onClick as () => void)();
    expect(qtyLoadMoreCalls).toBe(1);

    tree = renderSuggestions();
    (nodes(tree).find((n) => n.props['data-testid'] === 'suggestions-list-tab-catalog')!.props.onClick as () => void)();
    tree = renderSuggestions();
    runTabEffect();
    await flush();

    tree = renderSuggestions();
    expect(catalogLoadMoreCalls).toBe(2);
    expect(text(tree)).toContain('Mục trang 2 danh mục');

    (nodes(tree).find((n) => n.props['data-testid'] === 'suggestions-list-tab-quantity')!.props.onClick as () => void)();
    tree = renderSuggestions();
    runTabEffect();
    await flush();

    tree = renderSuggestions();
    expect(qtyLoadMoreCalls).toBe(2);
    expect(text(tree)).toContain('Muối trang 2');
    activeTabCleanup?.();
  });

  it('QA-03: renders localized EN field errors by FieldError.code (never raw server Vietnamese) in modal and detail client', async () => {
    const mEn = getMessages('en');
    const renderModalEn = () => {
      h.cursor = 0;
      h.refCursor = 0;
      return QuantitySuggestionModal({
        open: true,
        postId: 5,
        recipeTitle: RECIPE.title,
        contentLocale: 'vi',
        locale: 'en',
        m: mEn,
        member: MEMBER,
        servings: 2,
        line: RECIPE.ingredients[1],
        catalogUnits: [{ id: 'qua', name: { vi: 'quả', en: 'pcs' } }],
        nextPath: '/en/posts/5',
        onClose: vi.fn(),
      });
    };

    const modalCases = [
      {
        err: new MemberApiError(400, 'VALIDATION_FAILED', 'Dữ liệu không hợp lệ', undefined, [
          { field: 'amountText', code: 'INVALID_QUANTITY', message: 'Định lượng dạng số phải lớn hơn 0' },
        ]),
        expected: mEn.quantitySuggestions.errors.invalidQuantity,
        forbidden: 'Định lượng dạng số phải lớn hơn 0',
      },
      {
        err: new MemberApiError(400, 'VALIDATION_FAILED', 'Dữ liệu không hợp lệ', undefined, [
          { field: 'unitId', code: 'UNKNOWN_UNIT', message: 'Đơn vị không tồn tại' },
        ]),
        expected: mEn.quantitySuggestions.errors.unknownUnit,
        forbidden: 'Đơn vị không tồn tại',
      },
      {
        err: new MemberApiError(400, 'VALIDATION_FAILED', 'Dữ liệu không hợp lệ', undefined, [
          { field: 'amountText', code: 'EXOTIC_BACKEND_CODE', message: 'Chuỗi tiếng Việt lạ từ máy chủ' },
        ]),
        expected: mEn.quantitySuggestions.errors.invalidAmount,
        forbidden: 'Chuỗi tiếng Việt lạ từ máy chủ',
      },
      {
        err: new MemberApiError(400, 'VALIDATION_FAILED', 'Dữ liệu không hợp lệ từ server', undefined, []),
        expected: mEn.quantitySuggestions.errors.invalidRequest,
        forbidden: 'Dữ liệu không hợp lệ từ server',
      },
    ];

    for (const c of modalCases) {
      h.states = [];
      h.refs = [];
      h.effects = [];
      h.submitQuantity.mockRejectedValueOnce(c.err);

      let tree = renderModalEn();
      (nodes(tree).find((n) => n.props.name === 'amountText')!.props.onChange as (e: { target: { value: string } }) => void)({
        target: { value: '0' },
      });
      tree = renderModalEn();
      (nodes(tree).find((n) => n.props['data-testid'] === 'quantity-suggestion-form')!.props.onSubmit as (e: { preventDefault: () => void }) => void)({
        preventDefault() {},
      });
      await flush();

      const after = renderModalEn();
      const rendered = text(after);
      expect(rendered).toContain(c.expected);
      expect(rendered).not.toContain(c.forbidden);
    }

    // Detail client in EN on 400 reject note & unknown code
    h.states = [];
    h.refs = [];
    h.effects = [];
    h.getIncomingDetail.mockResolvedValue({
      id: 70,
      postId: 9,
      postHidden: false,
      recipeTitle: 'Tomato Soup',
      linePosition: 0,
      ingredient: { id: 'ca-chua', nameVi: 'Cà chua', nameEn: 'Tomato' },
      base: { amountText: '2', unit: { id: 'qua', nameVi: 'quả', nameEn: 'pcs' }, servings: 2 },
      proposed: { amountText: '3', unit: { id: 'qua', nameVi: 'quả', nameEn: 'pcs' } },
      status: 'open',
      decisionNote: null,
      createdAt: '2026-12-28T08:00:00Z',
      resolvedAt: null,
      submitter: { id: 2, displayName: 'Minh' },
      current: {
        position: 0,
        ingredient: { id: 'ca-chua', nameVi: 'Cà chua', nameEn: 'Tomato' },
        amountText: '2',
        unit: { id: 'qua', nameVi: 'quả', nameEn: 'pcs' },
        servings: 2,
      },
      applicable: true,
    });
    h.getMemberPost.mockRejectedValue(new MemberApiError(500, 'INTERNAL', 'skip'));
    h.decideIncoming.mockRejectedValueOnce(
      new MemberApiError(400, 'VALIDATION_FAILED', 'Ghi chú sai', undefined, [
        { field: 'note', code: 'INVALID_PARAMETER', message: 'Ghi chú chứa ký tự không hợp lệ' },
      ]),
    );

    const renderDetailEn = () => {
      h.cursor = 0;
      h.refCursor = 0;
      return IncomingQuantitySuggestionDetailClient({ locale: 'en', m: mEn, member: MEMBER, id: '70' });
    };
    renderDetailEn();
    for (const eff of h.effects.splice(0)) eff();
    await flush();

    let dTree = renderDetailEn();
    (nodes(dTree).find((n) => n.props['data-testid'] === 'quantity-reject-btn')!.props.onClick as () => void)();
    dTree = renderDetailEn();
    (nodes(dTree).find((n) => n.props['data-testid'] === 'confirm-reject-quantity-btn')!.props.onClick as () => void)();
    await flush();
    dTree = renderDetailEn();
    const dText = text(dTree);
    expect(dText).toContain(mEn.quantitySuggestions.detail.rejectNoteInvalid);
    expect(dText).not.toContain('Ghi chú chứa ký tự không hợp lệ');
  });

  it('QA-05 & QA-06: hidden post uses submission Before label without "không còn"/unhide advice, and 409 STALE/ALREADY_DECIDED/POST_HIDDEN keep success notice empty', async () => {
    for (const locale of ['vi', 'en'] as const) {
      const m = getMessages(locale);
      h.states = [];
      h.refs = [];
      h.effects = [];
      h.getIncomingDetail.mockResolvedValue({
        id: 80,
        postId: 9,
        postHidden: true,
        recipeTitle: null,
        linePosition: 0,
        ingredient: { id: 'ca-chua', nameVi: 'Cà chua', nameEn: 'Tomato' },
        base: { amountText: '2', unit: { id: 'qua', nameVi: 'quả', nameEn: 'pcs' }, servings: 2 },
        proposed: { amountText: '4', unit: { id: 'qua', nameVi: 'quả', nameEn: 'pcs' } },
        status: 'open',
        decisionNote: null,
        createdAt: '2026-12-28T08:00:00Z',
        resolvedAt: null,
        submitter: { id: 2, displayName: 'Minh' },
        current: null,
        applicable: false,
      });

      const renderHidden = () => {
        h.cursor = 0;
        h.refCursor = 0;
        return IncomingQuantitySuggestionDetailClient({ locale, m, member: MEMBER, id: '80' });
      };
      renderHidden();
      for (const eff of h.effects.splice(0)) eff();
      await flush();

      const tree = renderHidden();
      const beforeCardText = text(
        nodes(tree).find((n) => n.props['data-testid'] === 'quantity-compare-before'),
      );
      expect(beforeCardText).toContain(m.quantitySuggestions.detail.beforeBaseLabel);
      expect(beforeCardText).not.toContain('không còn');
      expect(beforeCardText).not.toContain('unavailable');

      const cannotReason = text(
        nodes(tree).find((n) => n.props['data-testid'] === 'quantity-cannot-accept-reason'),
      );
      expect(cannotReason).toBe(m.quantitySuggestions.detail.cannotAcceptHidden);
      expect(cannotReason.toLowerCase()).not.toContain('bỏ ẩn');
      expect(cannotReason.toLowerCase()).not.toContain('unhide');
    }

    // QA-05: 409 STALE, ALREADY_DECIDED, POST_HIDDEN keep incoming-decision-status empty
    const mVi = getMessages('vi');
    for (const err of [
      new MemberApiError(409, 'STALE', 'stale'),
      new MemberApiError(409, 'ALREADY_DECIDED', 'decided', undefined, [], {
        currentDecision: { status: 'accepted' },
      }),
      new MemberApiError(409, 'POST_HIDDEN', 'hidden'),
    ]) {
      h.states = [];
      h.refs = [];
      h.effects = [];
      h.getIncomingDetail.mockResolvedValue({
        id: 81,
        postId: 9,
        postHidden: false,
        recipeTitle: 'Canh',
        linePosition: 0,
        ingredient: { id: 'ca-chua', nameVi: 'Cà chua', nameEn: 'Tomato' },
        base: { amountText: '2', unit: { id: 'qua', nameVi: 'quả', nameEn: 'pcs' }, servings: 2 },
        proposed: { amountText: '4', unit: { id: 'qua', nameVi: 'quả', nameEn: 'pcs' } },
        status: 'open',
        decisionNote: null,
        createdAt: '2026-12-28T08:00:00Z',
        resolvedAt: null,
        submitter: { id: 2, displayName: 'Minh' },
        current: {
          position: 0,
          ingredient: { id: 'ca-chua', nameVi: 'Cà chua', nameEn: 'Tomato' },
          amountText: '2',
          unit: { id: 'qua', nameVi: 'quả', nameEn: 'pcs' },
          servings: 2,
        },
        applicable: true,
      });
      h.getMemberPost.mockRejectedValue(new MemberApiError(500, 'INTERNAL', 'skip'));
      h.decideIncoming.mockRejectedValueOnce(err);

      const renderDetail = () => {
        h.cursor = 0;
        h.refCursor = 0;
        return IncomingQuantitySuggestionDetailClient({ locale: 'vi', m: mVi, member: MEMBER, id: '81' });
      };
      renderDetail();
      for (const eff of h.effects.splice(0)) eff();
      await flush();

      let tree = renderDetail();
      (nodes(tree).find((n) => n.props['data-testid'] === 'quantity-accept-btn')!.props.onClick as () => void)();
      tree = renderDetail();
      (nodes(tree).find((n) => n.props['data-testid'] === 'confirm-accept-quantity-btn')!.props.onClick as () => void)();
      await flush();

      tree = renderDetail();
      const statusNode = nodes(tree).find((n) => n.props['data-testid'] === 'incoming-decision-status');
      expect(text(statusNode)).toBe('');
      const allText = text(tree).toLowerCase();
      expect(allText).not.toContain('đã áp dụng');
      expect(allText).not.toContain('đã cập nhật');
    }
  });

  it('PM-07: moves focus from Retry to Submit while pending and focuses unit/amount only after pending returns to false', async () => {
    const m = getMessages('vi');
    const amountFocusSpy = vi.fn();
    const unitFocusSpy = vi.fn();
    const submitFocusSpy = vi.fn();
    const retryBtnEl = { id: 'retry-btn' };
    const alertEl = {
      contains: (node: unknown) => node === retryBtnEl || node === alertEl,
      focus: vi.fn(),
    };
    const fakeDoc = {
      body: { id: 'body' },
      activeElement: retryBtnEl as unknown,
      getElementById: (id: string) => {
        if (id === 'qty-unit-amount') return { focus: amountFocusSpy };
        if (id === 'qty-unit-unit') return { focus: unitFocusSpy };
        if (id === 'qty-unit-submit') {
          return {
            focus: () => {
              submitFocusSpy();
              fakeDoc.activeElement = { id: 'qty-unit-submit' };
            },
          };
        }
        return null;
      },
    };

    const renderModal = () => {
      h.cursor = 0;
      h.refCursor = 0;
      return QuantitySuggestionModal({
        open: true,
        postId: 5,
        recipeTitle: RECIPE.title,
        contentLocale: 'vi',
        locale: 'vi',
        m,
        member: MEMBER,
        servings: 2,
        line: RECIPE.ingredients[1],
        catalogUnits: [{ id: 'qua', name: { vi: 'quả', en: 'pcs' } }],
        nextPath: '/vi/posts/5',
        onClose: vi.fn(),
      });
    };

    let rejectRetry!: (err: unknown) => void;
    const retryDeferred = new Promise<never>((_resolve, reject) => {
      rejectRetry = reject;
    });
    let rejectAmountRetry!: (err: unknown) => void;
    const amountRetryDeferred = new Promise<never>((_resolve, reject) => {
      rejectAmountRetry = reject;
    });
    h.submitQuantity
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockReturnValueOnce(retryDeferred)
      .mockReturnValueOnce(amountRetryDeferred);

    try {
      vi.stubGlobal('HTMLElement', class {});
      vi.stubGlobal('document', fakeDoc);

      let tree = renderModal();
      (nodes(tree).find((n) => n.props.name === 'amountText')!.props.onChange as (e: { target: { value: string } }) => void)({
        target: { value: '3' },
      });
      tree = renderModal();
      (nodes(tree).find((n) => n.props['data-testid'] === 'quantity-suggestion-form')!.props.onSubmit as (e: { preventDefault: () => void }) => void)({
        preventDefault() {},
      });
      await flush();

      tree = renderModal();
      const alertNode = nodes(tree).find(
        (n) => n.props['data-testid'] === 'quantity-suggestion-alert',
      )!;
      (alertNode.props.ref as { current: unknown }).current = alertEl;
      fakeDoc.activeElement = retryBtnEl;
      const retryBtn = nodes(alertNode).find(
        (n) => typeof n.props.onClick === 'function' && text(n) === m.quantitySuggestions.errors.retrySubmit,
      )!;

      // Click Retry -> focus moves off Retry to Submit before alert unmounts, unit is still disabled
      (retryBtn.props.onClick as () => void)();
      expect(submitFocusSpy).toHaveBeenCalledTimes(1);
      expect(unitFocusSpy).not.toHaveBeenCalled();

      tree = renderModal();
      expect(nodes(tree).find((n) => n.props.name === 'unitId')!.props.disabled).toBe(true);
      for (const eff of h.effects.splice(0)) eff();
      expect(unitFocusSpy).not.toHaveBeenCalled();

      // Server returns 400 unitId -> catch sets error/flag while still pending, effect focuses unit only after pending=false
      rejectRetry(
        new MemberApiError(400, 'VALIDATION_FAILED', 'err', undefined, [
          { field: 'unitId', code: 'UNKNOWN_UNIT', message: 'raw' },
        ]),
      );
      await flush();
      expect(unitFocusSpy).not.toHaveBeenCalled();

      tree = renderModal();
      const resolvedNodes = nodes(tree);
      expect(resolvedNodes.find((n) => n.props.name === 'unitId')!.props.disabled).toBe(false);
      for (const eff of h.effects.splice(0)) eff();
      expect(unitFocusSpy).toHaveBeenCalledTimes(1);
      expect(amountFocusSpy).not.toHaveBeenCalled();

      // Also verify 400 amountText defers focus until pending=false
      tree = renderModal();
      (nodes(tree).find((n) => n.props['data-testid'] === 'quantity-suggestion-form')!.props.onSubmit as (e: { preventDefault: () => void }) => void)({
        preventDefault() {},
      });
      rejectAmountRetry(
        new MemberApiError(400, 'VALIDATION_FAILED', 'err', undefined, [
          { field: 'amountText', code: 'INVALID_QUANTITY', message: 'raw' },
        ]),
      );
      await flush();
      expect(amountFocusSpy).not.toHaveBeenCalled();
      tree = renderModal();
      for (const eff of h.effects.splice(0)) eff();
      expect(amountFocusSpy).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('R2-01: refreshCatalogAfterSubmit uses open tab when POST finishes (new, rename, retry) and skips updates after unmount', async () => {
    const m = getMessages('vi');
    const catalogFixture: PublicCatalog = {
      ingredients: [
        { id: 'ca-chua', name: { vi: 'Cà chua', en: 'Tomato' }, aliases: [], defaultAvailable: false },
      ],
      units: [{ id: 'qua', name: { vi: 'quả', en: 'pcs' } }],
      cuisines: [{ id: 'viet', name: { vi: 'Món Việt', en: 'Vietnamese' } }],
    };
    const makeCatItem = (id: number, value: string) => ({
      id,
      kind: 'new_ingredient' as const,
      targetId: null,
      lang: null,
      proposedValue: value,
      proposedValueEn: `${value} EN`,
      status: 'open' as const,
      decisionNote: null,
      resolvedAt: null,
      createdAt: '2026-12-29T08:00:00Z',
      approvedValue: null,
    });

    const deferred = <T,>() => {
      let resolve!: (v: T) => void;
      let reject!: (e: unknown) => void;
      const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
      });
      return { promise, resolve, reject };
    };

    const mountHarness = (initialListTab: 'catalog' | 'quantity') => {
      h.states = [];
      h.refs = [];
      h.effects = [];
      let tabCleanup: (() => void) | undefined;
      let mountCleanup: (() => void) | undefined;
      let mountedInit = false;
      const render = () => {
        h.cursor = 0;
        h.refCursor = 0;
        return SuggestionsClient({
          locale: 'vi',
          m,
          member: MEMBER,
          catalog: catalogFixture,
          initialListTab,
        });
      };
      const runEffects = () => {
        if (!mountedInit && h.effects[0]) {
          mountedInit = true;
          const res = h.effects[0]();
          mountCleanup = typeof res === 'function' ? (res as () => void) : undefined;
        }
        const latest = h.effects.at(-1);
        h.effects.length = 0;
        tabCleanup?.();
        const res = latest?.();
        tabCleanup = typeof res === 'function' ? (res as () => void) : undefined;
      };
      const unmount = () => {
        tabCleanup?.();
        mountCleanup?.();
      };
      return { render, runEffects, unmount };
    };

    // Case A (new ingredient): submit on Quantity tab, switch to Catalog before POST finishes -> reloads immediately with new item
    {
      let serverItems = [makeCatItem(1, 'Mục cũ')];
      let catalogGetCount = 0;
      h.listMyQuantity.mockResolvedValue({ items: [], nextCursor: null, hasMore: false });
      h.listMyCatalog.mockImplementation(async () => {
        catalogGetCount++;
        return { items: [...serverItems], nextCursor: null, hasMore: false };
      });
      const postA = deferred<{ created: boolean; receipt: { id: number; status: 'open'; kind: 'new_ingredient' } }>();
      h.submitNewCatalog.mockReturnValueOnce(postA.promise);

      const app = mountHarness('quantity');
      let tree = app.render();
      app.runEffects();
      await flush();
      expect(catalogGetCount).toBe(0);

      (nodes(tree).find((n) => n.props.name === 'nameVi')!.props.onChange as (e: { target: { value: string } }) => void)({
        target: { value: 'Rau mới A' },
      });
      (nodes(tree).find((n) => n.props.name === 'nameEn')!.props.onChange as (e: { target: { value: string } }) => void)({
        target: { value: 'New herb A' },
      });
      tree = app.render();
      (nodes(tree).find((n) => n.props['data-testid'] === 'new-ingredient-suggestion-form')!.props.onSubmit as (e: { preventDefault: () => void }) => void)({
        preventDefault() {},
      });
      expect(h.submitNewCatalog).toHaveBeenCalledTimes(1);

      // Switch to Catalog BEFORE POST finishes and let initial Catalog GET complete without the new item
      tree = app.render();
      (nodes(tree).find((n) => n.props['data-testid'] === 'suggestions-list-tab-catalog')!.props.onClick as () => void)();
      tree = app.render();
      app.runEffects();
      await flush();
      expect(catalogGetCount).toBe(1);
      tree = app.render();
      expect(text(tree)).toContain('Mục cũ');
      expect(text(tree)).not.toContain('Rau mới A');

      // Now POST completes on server -> Catalog must reload immediately
      serverItems = [makeCatItem(2, 'Rau mới A'), ...serverItems];
      postA.resolve({ created: true, receipt: { id: 2, status: 'open', kind: 'new_ingredient' } });
      await flush();

      expect(catalogGetCount).toBe(2);
      tree = app.render();
      expect(text(tree)).toContain('Rau mới A');
      app.unmount();
    }

    // Case B (new ingredient): submit on Catalog tab, switch to Quantity before POST finishes -> 0 catalog GET until returning
    {
      vi.clearAllMocks();
      let serverItems = [makeCatItem(10, 'Mục ban đầu')];
      let catalogGetCount = 0;
      h.listMyQuantity.mockResolvedValue({ items: [], nextCursor: null, hasMore: false });
      h.listMyCatalog.mockImplementation(async () => {
        catalogGetCount++;
        return { items: [...serverItems], nextCursor: null, hasMore: false };
      });
      const postB = deferred<{ created: boolean; receipt: { id: number; status: 'open'; kind: 'new_ingredient' } }>();
      h.submitNewCatalog.mockReturnValueOnce(postB.promise);

      const app = mountHarness('catalog');
      let tree = app.render();
      app.runEffects();
      await flush();
      expect(catalogGetCount).toBe(1);

      (nodes(tree).find((n) => n.props.name === 'nameVi')!.props.onChange as (e: { target: { value: string } }) => void)({
        target: { value: 'Rau mới B' },
      });
      (nodes(tree).find((n) => n.props.name === 'nameEn')!.props.onChange as (e: { target: { value: string } }) => void)({
        target: { value: 'New herb B' },
      });
      tree = app.render();
      (nodes(tree).find((n) => n.props['data-testid'] === 'new-ingredient-suggestion-form')!.props.onSubmit as (e: { preventDefault: () => void }) => void)({
        preventDefault() {},
      });

      // Switch to Quantity BEFORE POST resolves
      tree = app.render();
      (nodes(tree).find((n) => n.props['data-testid'] === 'suggestions-list-tab-quantity')!.props.onClick as () => void)();
      tree = app.render();
      app.runEffects();
      await flush();
      expect(catalogGetCount).toBe(1);

      // Resolve POST while Quantity tab is open -> 0 additional catalog GETs
      serverItems = [makeCatItem(11, 'Rau mới B'), ...serverItems];
      postB.resolve({ created: true, receipt: { id: 11, status: 'open', kind: 'new_ingredient' } });
      await flush();
      expect(catalogGetCount).toBe(1);

      // Return to Catalog -> reloads and shows new item
      tree = app.render();
      (nodes(tree).find((n) => n.props['data-testid'] === 'suggestions-list-tab-catalog')!.props.onClick as () => void)();
      tree = app.render();
      app.runEffects();
      await flush();
      expect(catalogGetCount).toBe(2);
      tree = app.render();
      expect(text(tree)).toContain('Rau mới B');
      app.unmount();
    }

    // Rename form Case A: submit rename on Quantity tab, switch to Catalog before POST finishes -> reloads immediately
    {
      vi.clearAllMocks();
      let serverItems = [makeCatItem(20, 'Cũ')];
      let catalogGetCount = 0;
      h.listMyQuantity.mockResolvedValue({ items: [], nextCursor: null, hasMore: false });
      h.listMyCatalog.mockImplementation(async () => {
        catalogGetCount++;
        return { items: [...serverItems], nextCursor: null, hasMore: false };
      });
      const postRename = deferred<{ created: boolean; receipt: { id: number; status: 'open'; kind: 'rename_ingredient' } }>();
      h.submitRenameCatalog.mockReturnValueOnce(postRename.promise);

      const app = mountHarness('quantity');
      let tree = app.render();
      app.runEffects();
      await flush();

      const combobox = nodes(tree).find(
        (n) => typeof n.type === 'function' && n.type.name === 'IngredientCombobox',
      )!;
      (combobox.props.onSelect as (item: { id: string; name: { vi: string; en: string } }) => void)({
        id: 'ca-chua',
        name: { vi: 'Cà chua', en: 'Tomato' },
      });
      tree = app.render();
      (nodes(tree).find((n) => n.props.name === 'value')!.props.onChange as (e: { target: { value: string } }) => void)({
        target: { value: 'Cà chua mới' },
      });
      tree = app.render();
      (nodes(tree).find((n) => n.props['data-testid'] === 'rename-suggestion-form')!.props.onSubmit as (e: { preventDefault: () => void }) => void)({
        preventDefault() {},
      });

      tree = app.render();
      (nodes(tree).find((n) => n.props['data-testid'] === 'suggestions-list-tab-catalog')!.props.onClick as () => void)();
      tree = app.render();
      app.runEffects();
      await flush();
      expect(catalogGetCount).toBe(1);

      serverItems = [
        {
          id: 21,
          kind: 'rename_ingredient' as unknown as 'new_ingredient',
          targetId: 'ca-chua' as unknown as null,
          lang: 'vi' as unknown as null,
          proposedValue: 'Cà chua mới',
          proposedValueEn: null as unknown as string,
          status: 'open',
          decisionNote: null,
          resolvedAt: null,
          createdAt: '2026-12-29T08:05:00Z',
          approvedValue: null,
        },
        ...serverItems,
      ];
      postRename.resolve({ created: true, receipt: { id: 21, status: 'open', kind: 'rename_ingredient' } });
      await flush();
      expect(catalogGetCount).toBe(2);
      tree = app.render();
      expect(text(tree)).toContain('Cà chua mới');
      app.unmount();
    }

    // Retry button Case B: first submit fails 500, click Retry on Catalog tab, switch to Quantity before POST finishes -> 0 GET until returning
    {
      vi.clearAllMocks();
      let serverItems = [makeCatItem(30, 'Ban đầu')];
      let catalogGetCount = 0;
      h.listMyQuantity.mockResolvedValue({ items: [], nextCursor: null, hasMore: false });
      h.listMyCatalog.mockImplementation(async () => {
        catalogGetCount++;
        return { items: [...serverItems], nextCursor: null, hasMore: false };
      });
      const retryDeferred = deferred<{ created: boolean; receipt: { id: number; status: 'open'; kind: 'new_ingredient' } }>();
      h.submitNewCatalog
        .mockRejectedValueOnce(new MemberApiError(500, 'INTERNAL', 'fail'))
        .mockReturnValueOnce(retryDeferred.promise);

      const app = mountHarness('catalog');
      let tree = app.render();
      app.runEffects();
      await flush();
      expect(catalogGetCount).toBe(1);

      (nodes(tree).find((n) => n.props.name === 'nameVi')!.props.onChange as (e: { target: { value: string } }) => void)({
        target: { value: 'Rau thử lại' },
      });
      (nodes(tree).find((n) => n.props.name === 'nameEn')!.props.onChange as (e: { target: { value: string } }) => void)({
        target: { value: 'Retry herb' },
      });
      tree = app.render();
      (nodes(tree).find((n) => n.props['data-testid'] === 'new-ingredient-suggestion-form')!.props.onSubmit as (e: { preventDefault: () => void }) => void)({
        preventDefault() {},
      });
      await flush();

      tree = app.render();
      const newForm = nodes(tree).find((n) => n.props['data-testid'] === 'new-ingredient-suggestion-form')!;
      const retryBtn = nodes(newForm).find(
        (n) => typeof n.props.onClick === 'function' && text(n) === m.catalogSuggestions.errors.retrySubmit,
      )!;
      (retryBtn.props.onClick as () => void)();

      tree = app.render();
      (nodes(tree).find((n) => n.props['data-testid'] === 'suggestions-list-tab-quantity')!.props.onClick as () => void)();
      tree = app.render();
      app.runEffects();
      await flush();
      expect(catalogGetCount).toBe(1);

      serverItems = [makeCatItem(31, 'Rau thử lại'), ...serverItems];
      retryDeferred.resolve({ created: true, receipt: { id: 31, status: 'open', kind: 'new_ingredient' } });
      await flush();
      expect(catalogGetCount).toBe(1);

      tree = app.render();
      (nodes(tree).find((n) => n.props['data-testid'] === 'suggestions-list-tab-catalog')!.props.onClick as () => void)();
      tree = app.render();
      app.runEffects();
      await flush();
      expect(catalogGetCount).toBe(2);
      tree = app.render();
      expect(text(tree)).toContain('Rau thử lại');
      app.unmount();
    }

    // Unmount while POST is in-flight -> resolves with 0 catalog GET calls
    {
      vi.clearAllMocks();
      let catalogGetCount = 0;
      h.listMyQuantity.mockResolvedValue({ items: [], nextCursor: null, hasMore: false });
      h.listMyCatalog.mockImplementation(async () => {
        catalogGetCount++;
        return { items: [], nextCursor: null, hasMore: false };
      });
      const unmountPost = deferred<{ created: boolean; receipt: { id: number; status: 'open'; kind: 'new_ingredient' } }>();
      h.submitNewCatalog.mockReturnValueOnce(unmountPost.promise);

      const app = mountHarness('catalog');
      let tree = app.render();
      app.runEffects();
      await flush();
      expect(catalogGetCount).toBe(1);

      (nodes(tree).find((n) => n.props.name === 'nameVi')!.props.onChange as (e: { target: { value: string } }) => void)({
        target: { value: 'Rau unmount' },
      });
      (nodes(tree).find((n) => n.props.name === 'nameEn')!.props.onChange as (e: { target: { value: string } }) => void)({
        target: { value: 'Unmount herb' },
      });
      tree = app.render();
      (nodes(tree).find((n) => n.props['data-testid'] === 'new-ingredient-suggestion-form')!.props.onSubmit as (e: { preventDefault: () => void }) => void)({
        preventDefault() {},
      });

      app.unmount();
      unmountPost.resolve({ created: true, receipt: { id: 41, status: 'open', kind: 'new_ingredient' } });
      await flush();
      expect(catalogGetCount).toBe(1);
    }
  });

  it('R2-02: translates 400 non-amount/non-unit field errors in EN modal and 400 accept errors in EN detail', async () => {
    const mEn = getMessages('en');

    // EN modal: 400 on field !== amountText/unitId (servings) must render mapped message, never raw server text
    h.states = [];
    h.refs = [];
    h.effects = [];
    h.submitQuantity.mockRejectedValueOnce(
      new MemberApiError(400, 'VALIDATION_FAILED', 'Dữ liệu lỗi từ server', undefined, [
        { field: 'servings', code: 'INVALID_SERVINGS', message: 'Khẩu phần sai từ server' },
      ]),
    );
    const renderModalEn = () => {
      h.cursor = 0;
      h.refCursor = 0;
      return QuantitySuggestionModal({
        open: true,
        postId: 5,
        recipeTitle: RECIPE.title,
        contentLocale: 'vi',
        locale: 'en',
        m: mEn,
        member: MEMBER,
        servings: 2,
        line: RECIPE.ingredients[1],
        catalogUnits: [{ id: 'qua', name: { vi: 'quả', en: 'pcs' } }],
        nextPath: '/en/posts/5',
        onClose: vi.fn(),
      });
    };
    let mTree = renderModalEn();
    (nodes(mTree).find((n) => n.props.name === 'amountText')!.props.onChange as (e: { target: { value: string } }) => void)({
      target: { value: '5' },
    });
    mTree = renderModalEn();
    (nodes(mTree).find((n) => n.props['data-testid'] === 'quantity-suggestion-form')!.props.onSubmit as (e: { preventDefault: () => void }) => void)({
      preventDefault() {},
    });
    await flush();
    mTree = renderModalEn();
    const modalAlertText = text(nodes(mTree).find((n) => n.props['data-testid'] === 'quantity-suggestion-alert'));
    expect(modalAlertText).toContain(mEn.quantitySuggestions.errors.invalidRequest);
    expect(modalAlertText).not.toContain('Khẩu phần sai từ server');

    // EN detail: 400 when accepting must render mapped message, never raw server text
    h.states = [];
    h.refs = [];
    h.effects = [];
    h.getIncomingDetail.mockResolvedValue({
      id: 71,
      postId: 9,
      postHidden: false,
      recipeTitle: 'Tomato Soup',
      linePosition: 0,
      ingredient: { id: 'ca-chua', nameVi: 'Cà chua', nameEn: 'Tomato' },
      base: { amountText: '2', unit: { id: 'qua', nameVi: 'quả', nameEn: 'pcs' }, servings: 2 },
      proposed: { amountText: '3', unit: { id: 'qua', nameVi: 'quả', nameEn: 'pcs' } },
      status: 'open',
      decisionNote: null,
      createdAt: '2026-12-28T08:00:00Z',
      resolvedAt: null,
      submitter: { id: 2, displayName: 'Minh' },
      current: {
        position: 0,
        ingredient: { id: 'ca-chua', nameVi: 'Cà chua', nameEn: 'Tomato' },
        amountText: '2',
        unit: { id: 'qua', nameVi: 'quả', nameEn: 'pcs' },
        servings: 2,
      },
      applicable: true,
    });
    h.getMemberPost.mockRejectedValue(new MemberApiError(500, 'INTERNAL', 'skip'));
    h.decideIncoming.mockRejectedValueOnce(
      new MemberApiError(400, 'VALIDATION_FAILED', 'Lỗi chấp nhận thô', undefined, [
        { field: 'decision', code: 'INVALID_PARAMETER', message: 'Chấp nhận lỗi từ server' },
      ]),
    );
    const renderDetailEn = () => {
      h.cursor = 0;
      h.refCursor = 0;
      return IncomingQuantitySuggestionDetailClient({ locale: 'en', m: mEn, member: MEMBER, id: '71' });
    };
    renderDetailEn();
    for (const eff of h.effects.splice(0)) eff();
    await flush();

    let dTree = renderDetailEn();
    (nodes(dTree).find((n) => n.props['data-testid'] === 'quantity-accept-btn')!.props.onClick as () => void)();
    dTree = renderDetailEn();
    (nodes(dTree).find((n) => n.props['data-testid'] === 'confirm-accept-quantity-btn')!.props.onClick as () => void)();
    await flush();
    dTree = renderDetailEn();
    const detailAlertText = text(nodes(dTree).find((n) => n.props['data-testid'] === 'incoming-decision-alert'));
    expect(detailAlertText).toContain(mEn.quantitySuggestions.errors.invalidRequest);
    expect(detailAlertText).not.toContain('Chấp nhận lỗi từ server');
  });
});
