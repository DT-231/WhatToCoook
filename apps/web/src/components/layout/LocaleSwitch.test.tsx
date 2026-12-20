import type { ReactElement } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { LocaleSwitch, buildLocaleSwitchHref } from './LocaleSwitch';

let mockPathname = '/vi';
const push = vi.fn();

vi.mock('next/navigation', () => ({
  usePathname: () => mockPathname,
  useRouter: () => ({ push }),
}));

beforeEach(() => {
  push.mockReset();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function clickToggle(currentLocale: 'vi' | 'en') {
  const tree = LocaleSwitch({ locale: currentLocale, label: 'Ngôn ngữ' }) as ReactElement<{
    onClick: () => void;
    children: string;
    'data-locale-switch': string;
  }>;
  tree.props.onClick();
  return tree;
}

it('normalizes unknown first locale segment (/xx -> /en, /vi) and preserves remaining path', () => {
  mockPathname = '/xx';
  const toEn = clickToggle('vi');
  expect(toEn.props.children).toBe('✓ VI / EN');
  expect(toEn.props['data-locale-switch']).toBe('en');
  const toVi = clickToggle('en');
  expect(toVi.props.children).toBe('VI / ✓ EN');
  expect(toVi.props['data-locale-switch']).toBe('vi');
  expect(push.mock.calls).toEqual([['/en'], ['/vi']]);

  push.mockReset();
  mockPathname = '/xx/zzz';
  clickToggle('vi');
  clickToggle('en');
  expect(push.mock.calls).toEqual([['/en/zzz'], ['/vi/zzz']]);
});

it('preserves remaining path when switching between valid locales (/vi/zzz -> /en/zzz)', () => {
  mockPathname = '/vi/zzz';
  clickToggle('vi');
  mockPathname = '/en/zzz';
  clickToggle('en');
  expect(push.mock.calls).toEqual([['/en/zzz'], ['/vi/zzz']]);
});

it('preserves kitchen and cuisine query parameters across locale switches on /results and subroutes', () => {
  expect(
    buildLocaleSwitchHref('/vi/results', 'en', '?i=egg,tomato&off=fish-sauce&cuisine=vietnamese'),
  ).toBe('/en/results?i=egg,tomato&off=fish-sauce&cuisine=vietnamese');
  expect(buildLocaleSwitchHref('/en/results', 'vi', '?i=')).toBe('/vi/results?i=');
  expect(buildLocaleSwitchHref('/vi/results', 'en', '?')).toBe('/en/results');

  vi.stubGlobal('window', {
    location: { search: '?i=egg,tomato&off=fish-sauce&cuisine=korean' },
  });
  mockPathname = '/vi/results';
  clickToggle('vi');
  mockPathname = '/en/results';
  clickToggle('en');
  expect(push.mock.calls).toEqual([
    ['/en/results?i=egg,tomato&off=fish-sauce&cuisine=korean'],
    ['/vi/results?i=egg,tomato&off=fish-sauce&cuisine=korean'],
  ]);
});

it('DEF-T10-02 regression: omits stale i/off bootstrap query params when switching locale on home picker route', () => {
  expect(buildLocaleSwitchHref('/vi', 'en', '?i=egg&off=fish-sauce')).toBe('/en');
  expect(buildLocaleSwitchHref('/en', 'vi', '?i=')).toBe('/vi');
  expect(buildLocaleSwitchHref('/vi', 'en', '?i=egg&off=fish-sauce&ref=1')).toBe('/en?ref=1');

  vi.stubGlobal('window', {
    location: { search: '?i=egg&off=fish-sauce' },
  });
  mockPathname = '/vi';
  clickToggle('vi');
  expect(push.mock.calls).toEqual([['/en']]);

  // T12: preserves q, dq draft, k=1, kitchen, and cuisine on /results, and preserves mode=name&k=1&dq=... on Home without stale i/off
  expect(
    buildLocaleSwitchHref(
      '/vi/results',
      'en',
      '?i=egg&off=fish-sauce&q=ph%E1%BB%9F%20b%C3%B2&k=1&cuisine=vietnamese',
    ),
  ).toBe('/en/results?i=egg&off=fish-sauce&q=ph%E1%BB%9F%20b%C3%B2&k=1&cuisine=vietnamese');
  expect(
    buildLocaleSwitchHref(
      '/vi/results',
      'en',
      '?i=egg&off=fish-sauce&q=canh&k=1&cuisine=vietnamese&dq=ph%E1%BB%9F',
    ),
  ).toBe('/en/results?i=egg&off=fish-sauce&q=canh&k=1&cuisine=vietnamese&dq=ph%E1%BB%9F');
  expect(buildLocaleSwitchHref('/vi', 'en', '?i=egg&mode=name&k=1')).toBe('/en?mode=name&k=1');
  expect(buildLocaleSwitchHref('/vi', 'en', '?i=egg&mode=name&dq=ph%E1%BB%9F')).toBe(
    '/en?mode=name&dq=ph%E1%BB%9F',
  );
});
