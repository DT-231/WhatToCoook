import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import { getMessages } from '@/lib/i18n';

let mockLocale = 'vi';
vi.mock('next/root-params', () => ({
  locale: async () => mockLocale,
}));
vi.mock('next/font/google', () => ({
  Space_Grotesk: () => ({ variable: '--f-display' }),
  Be_Vietnam_Pro: () => ({ variable: '--f-body' }),
}));

import CatchAllNotFound from './[...rest]/page';
import { generateMetadata } from './layout';
import NotFound from './not-found';
import Home from './page';

afterEach(() => {
  mockLocale = 'vi';
});

it('throws Next 404 for unknown locale (/xx) and unknown nested path (/vi/zzz)', async () => {
  await expect(Home({ params: Promise.resolve({ locale: 'xx' }) })).rejects.toThrow(/NEXT_HTTP_ERROR_FALLBACK;404/);
  expect(() => CatchAllNotFound()).toThrow(/NEXT_HTTP_ERROR_FALLBACK;404/);
});

it('renders localized MSG-04 for vi, en, and fallback locale', async () => {
  mockLocale = 'vi';
  expect(renderToStaticMarkup(await NotFound())).toContain(getMessages('vi').msg.m04);

  mockLocale = 'en';
  expect(renderToStaticMarkup(await NotFound())).toContain(getMessages('en').msg.m04);

  mockLocale = 'xx';
  expect(renderToStaticMarkup(await NotFound())).toContain(getMessages('vi').msg.m04);
});

it('returns localized metadata and falls back to vi title/description for unknown locale (/xx)', async () => {
  await expect(generateMetadata({ params: Promise.resolve({ locale: 'vi' }) })).resolves.toEqual({
    title: 'WhatToCook',
    description: getMessages('vi').app.tagline,
  });
  await expect(generateMetadata({ params: Promise.resolve({ locale: 'en' }) })).resolves.toEqual({
    title: 'WhatToCook',
    description: getMessages('en').app.tagline,
  });
  await expect(generateMetadata({ params: Promise.resolve({ locale: 'xx' }) })).resolves.toEqual({
    title: 'WhatToCook',
    description: getMessages('vi').app.tagline,
  });
});
