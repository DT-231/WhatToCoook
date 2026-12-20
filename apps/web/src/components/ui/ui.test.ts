import tailwindcss from '@tailwindcss/postcss';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import postcss from 'postcss';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { Button } from './Button';
import { ErrorState } from './ErrorState';
import { Input } from './Input';
import { Tag } from './Tag';
import { Toast } from './Toast';

const classesOf = (html: string) => html.match(/class="([^"]*)"/)?.[1].trim().split(/\s+/) ?? [];

it('compiles Figma neo-brutalism tokens, fonts, base spacing, focus-visible, disabled, and reduced-motion CSS', async () => {
  const globalsPath = resolve(import.meta.dirname, '../../styles/globals.css');
  const { css } = await postcss([tailwindcss()]).process(readFileSync(globalsPath, 'utf8'), { from: globalsPath });

  expect(css).not.toMatch(/(--[\w-]+):\s*var\(\1\)/);
  expect(css).toMatch(/--black:\s*#000000;/);
  expect(css).toMatch(/--paper:\s*#fdf6ec;/);
  expect(css).toMatch(/--orange:\s*#ff6b35;/);
  expect(css).toMatch(/--radius:\s*0px;/);
  expect(css).toMatch(/--radius-chip:\s*4px;/);
  expect(css).toContain('Be Vietnam Pro');
  expect(css).toContain('JetBrains Mono');
  expect(css).not.toContain('Space Grotesk');
  expect(css).not.toContain('Space Mono');
  expect(css).toMatch(/\bp\s*\{\s*margin-block:\s*1em;/);
  expect(css).toMatch(/:focus-visible\s*\{[^}]*outline:\s*3px solid var\(--focus\)/);
  expect(css).toMatch(/\.focus-visible\\:shadow-nb:focus-visible\s*\{[^}]*--tw-shadow:\s*var\(--shadow\)/);

  expect(css).toMatch(/--disabled-bg:\s*#e5e0d0;/);
  expect(css).toMatch(/\.disabled\\:bg-disabled-bg:disabled\s*\{[^}]*background-color:\s*var\(--color-disabled-bg\)/);
  expect(css).toMatch(/\.disabled\\:text-ink-muted:disabled\s*\{[^}]*color:\s*var\(--color-ink-muted\)/);
  expect(css).toMatch(/\.disabled\\:cursor-not-allowed:disabled\s*\{[^}]*cursor:\s*not-allowed/);

  expect(css).toMatch(/@media\s*\(prefers-reduced-motion:\s*reduce\)[\s\S]*?transition:\s*none\s*!important/);
  expect(css).toMatch(/@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{\s*\.motion-reduce\\:transition-none/);
  expect(css).toMatch(/@media\s*\(prefers-reduced-motion:\s*no-preference\)[\s\S]*?translate\(-2px,\s*-2px\)/);
  expect(css).toMatch(/@media\s*\(prefers-reduced-motion:\s*no-preference\)[\s\S]*?translate\(4px,\s*4px\)/);
});

it('wires Button, Tag, Input error accessibility, ErrorState retry, and Toast status behaviors', () => {
  const primaryBtn = renderToStaticMarkup(createElement(Button, null, 'Tìm'));
  expect(classesOf(primaryBtn)).toEqual(expect.arrayContaining(['bg-orange', 'border-black', 'rounded-nb', 'font-mono']));

  const btn = renderToStaticMarkup(createElement(Button, { disabled: true, variant: 'danger', className: 'extra' }, 'Del'));
  expect(btn).toContain('type="button"');
  expect(btn).toContain('disabled=""');
  expect(classesOf(btn)).toEqual(expect.arrayContaining(['bg-red', 'extra']));

  const tag = renderToStaticMarkup(createElement(Tag, null, '3 nguyên liệu'));
  expect(classesOf(tag)).toEqual(expect.arrayContaining(['bg-yellow', 'border-black', 'rounded-nb', 'font-mono']));
  expect(classesOf(tag)).not.toContain('rounded-full');

  const okInput = renderToStaticMarkup(createElement(Input, { id: 'q', label: 'Tìm' }));
  expect(okInput).toContain('for="q"');
  expect(okInput).not.toContain('aria-invalid');
  expect(okInput).not.toContain('q-error');

  const errInput = renderToStaticMarkup(createElement(Input, { id: 'q', label: 'Tìm', error: 'Thiếu' }));
  expect(errInput).toContain('aria-invalid="true"');
  expect(errInput).toContain('aria-describedby="q-error"');
  expect(errInput).toContain('id="q-error"');

  expect(renderToStaticMarkup(createElement(ErrorState, { message: 'err' }))).not.toContain('<button');
  expect(
    renderToStaticMarkup(createElement(ErrorState, { message: 'err', retryLabel: 'Thử lại', onRetry: () => {} })),
  ).toMatch(/role="alert"[\s\S]*<button[^>]*>Thử lại<\/button>/);
  expect(renderToStaticMarkup(createElement(Toast, { message: 'ok' }))).toContain('role="status"');
});
