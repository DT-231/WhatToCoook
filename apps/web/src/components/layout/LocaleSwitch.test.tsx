import type { ReactElement } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { LocaleSwitch } from './LocaleSwitch';

let mockPathname = '/vi';
const push = vi.fn();

vi.mock('next/navigation', () => ({
  usePathname: () => mockPathname,
  useRouter: () => ({ push }),
}));

beforeEach(() => {
  push.mockReset();
});

function clickButton(label: 'VI' | 'EN') {
  const tree = LocaleSwitch({ locale: 'vi', label: 'Ngôn ngữ' }) as ReactElement<{
    children: Array<ReactElement<{ children: string; onClick: () => void }>>;
  }>;
  const btn = tree.props.children.find((b) => b.props.children === label);
  if (!btn) throw new Error(`Missing button ${label}`);
  btn.props.onClick();
}

it('normalizes unknown first locale segment (/xx -> /en, /vi) and preserves remaining path', () => {
  mockPathname = '/xx';
  clickButton('EN');
  clickButton('VI');
  expect(push.mock.calls).toEqual([['/en'], ['/vi']]);

  push.mockReset();
  mockPathname = '/xx/zzz';
  clickButton('EN');
  clickButton('VI');
  expect(push.mock.calls).toEqual([['/en/zzz'], ['/vi/zzz']]);
});

it('preserves remaining path when switching between valid locales (/vi/zzz -> /en/zzz)', () => {
  mockPathname = '/vi/zzz';
  clickButton('EN');
  mockPathname = '/en/zzz';
  clickButton('VI');
  expect(push.mock.calls).toEqual([['/en/zzz'], ['/vi/zzz']]);
});
