import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';

const read = (rel: string) => readFileSync(resolve(import.meta.dirname, rel), 'utf8');

it('uses tokens without hardcoded hex colors in UI and layout stylesheets', () => {
  const tokens = read('../../styles/tokens.css');
  const ui = read('./ui.module.css');
  const layout = read('../layout/layout.module.css');

  expect(tokens).toMatch(/--disabled-bg:\s*#e5e0d0;/);
  expect(ui).not.toMatch(/#[0-9a-fA-F]{3,8}/);
  expect(layout).not.toMatch(/#[0-9a-fA-F]{3,8}/);
  expect(ui).toMatch(/\.button:disabled\s*\{[^}]*background:\s*var\(--disabled-bg\)/);
});

it('disables Button transitions and hover/active transforms under prefers-reduced-motion', () => {
  const ui = read('./ui.module.css');
  const block = ui.match(/@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{([\s\S]*?\})\s*\}/)?.[1] ?? '';

  expect(block).toMatch(/\.button\s*\{[^}]*transition:\s*none/);
  expect(block).toMatch(/\.button:hover:not\(:disabled\)[^{]*\{[^}]*transform:\s*none/);
  expect(block).toMatch(/\.button:active:not\(:disabled\)[^{]*\{[^}]*transform:\s*none/);
});

it('uses 3px --border token on LocaleSwitch buttons', () => {
  const layout = read('../layout/layout.module.css');
  expect(layout).toMatch(/\.lang\s*\{[^}]*border:\s*var\(--border\);/);
});
