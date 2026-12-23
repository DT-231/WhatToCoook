#!/usr/bin/env node
/**
 * AST-based UI string scanner for apps/web/src/{app,components,lib}.
 *
 * Detects hardcoded user-facing Vietnamese or English UI strings outside
 * apps/web/src/messages/{vi,en}.json — including JSX text, explicit UI
 * attributes regardless of casing, string literals, and interpolated template
 * static parts (TemplateHead / TemplateMiddle / TemplateTail, including multiline).
 *
 * Precise non-UI exclusions (never blanketing feature components):
 * 1. Non-UI infrastructure paths:
 *    - `*.{test,spec}.{ts,tsx}`, `e2e/**`, `src/messages/**`
 *    - `src/app/api/**` (Next proxy / RFC 9457 JSON diagnostics, not React UI)
 *    - `src/proxy.ts`, `src/app/robots.ts`, `src/app/sitemap.ts`, `src/lib/seo/**`, `src/lib/api/client.ts`, `src/lib/i18n.ts`
 * 2. Type-level, module, and comparison syntax AST nodes:
 *    - import/export specifiers, type aliases, interfaces, type nodes, equality checks, switch case labels
 * 3. Actual technical / diagnostic contexts (only in those AST contexts, no broad UI-word allowlist):
 *    - `'use client'` / `'use server'` directives, object property keys, index keys, computed property names
 *    - `console.*` calls, `throw ...` / `new *Error(...)` diagnostics, storage/header/DOM/URL/Intl API calls
 *    - Tailwind/CSS class contexts (`className`, `*ClassName`, `*Class`) and Tailwind utility class lists
 *    - Non-UI HTML/ARIA technical attributes (`id`, `href`, `src`, `srcSet`, `sizes`, `media`, `rel`, `type`, `role`, `data-*`, `aria-controls`, etc.) and local constants used exclusively in those technical JSX attributes
 * 4. Technical non-UI token shapes (only outside JSX text and explicit UI attributes):
 *    - URLs/paths (`/`, `?`, `http://`, `mailto:`, `tel:`, `#`), MIME headers, IANA timezones
 *    - `UPPER_SNAKE_CASE` / HTTP method / error codes, camelCase/kebab/snake identifiers, `--*` / `wtc.*` / `X-*`
 *    - Query parameter (`q=`) and DOM ID (`ing-`, `ingredients[`) template prefixes without spaces
 * 5. Minimal decorative / notation markers:
 *    - Strings without Unicode letters (`·`, `×`, `→`, numbers)
 *    - Version prefix notation `· v` (and template prefix `v` outside JSX/UI attrs)
 *    - Single-ASCII-letter icon glyph inside `aria-hidden="true"` (e.g. `<span aria-hidden="true">i</span>`)
 */

import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const webRoot = path.join(repoRoot, 'apps', 'web');
const srcRoot = path.join(webRoot, 'src');

const requireFromWeb = createRequire(path.join(webRoot, 'package.json'));
const ts = requireFromWeb('typescript');

const UI_ATTR_NAMES = new Set([
  'placeholder',
  'aria-label',
  'aria-valuetext',
  'title',
  'alt',
  'label',
  'description',
  'hint',
  'retryLabel',
  'closeLabel',
  'error',
]);

const TECHNICAL_JSX_ATTRS = new Set([
  'id',
  'htmlFor',
  'name',
  'type',
  'role',
  'href',
  'src',
  'srcSet',
  'srcset',
  'sizes',
  'media',
  'rel',
  'target',
  'autoComplete',
  'inputMode',
  'method',
  'action',
  'encType',
  'dateTime',
  'lang',
  'hrefLang',
  'dir',
  'key',
  'tabIndex',
  'scope',
  'as',
  'aria-controls',
  'aria-labelledby',
  'aria-describedby',
  'aria-activedescendant',
  'aria-owns',
  'aria-haspopup',
  'aria-live',
  'aria-current',
  'aria-sort',
  'aria-autocomplete',
  'aria-orientation',
  'aria-hidden',
  'aria-expanded',
  'aria-selected',
  'aria-invalid',
  'aria-busy',
  'aria-pressed',
  'aria-modal',
]);

const CLASS_CONTEXT_RE = /(?:class|Class|className|badgeClass|pillClass|ringClass)$/;

const EXCLUDED_FILE_PREFIXES = [
  'app/api/',
  'lib/seo/',
  'messages/',
];

const EXCLUDED_FILES = new Set([
  'proxy.ts',
  'app/robots.ts',
  'app/sitemap.ts',
  'lib/api/client.ts',
  'lib/i18n.ts',
]);

const TECHNICAL_CALL_NAMES = new Set([
  'searchParams.get',
  'searchParams.set',
  'searchParams.has',
  'searchParams.delete',
  'headers.get',
  'headers.set',
  'cookieStore.get',
  'cookieStore.set',
  'localStorage.getItem',
  'localStorage.setItem',
  'localStorage.removeItem',
  'sessionStorage.getItem',
  'sessionStorage.setItem',
  'sessionStorage.removeItem',
  'setAttribute',
  'getAttribute',
  'querySelector',
  'querySelectorAll',
  'createElement',
  'startsWith',
  'endsWith',
  'includes',
  'split',
  'replace',
  'replaceAll',
  'indexOf',
  'toLocaleDateString',
  'toLocaleTimeString',
  'toLocaleString',
  'DateTimeFormat',
  'NumberFormat',
  'redirect',
  'permanentRedirect',
  'router.push',
  'router.replace',
]);

const NON_ASCII_LETTER_RE = /[\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u024F\u1E00-\u1EFF]/;
const ANY_LETTER_RE = /\p{L}/u;
const UPPER_CODE_RE = /^[A-Z0-9_.:/-]+$/;
const CAMEL_OR_KEBAB_ID_RE = /^[a-z][a-zA-Z0-9_.:/-]*$/;
const CAPITALIZED_WORD_RE = /^[A-Z][a-z]{2,}$/;
const PATH_OR_URL_RE = /^(?:https?:\/\/|mailto:|tel:|\/|#|\?)/;
const MIME_HEADER_RE = /^(?:[a-z0-9.+-]+\/[a-z0-9.+-]+)(?:\s*,\s*[a-z0-9.+-]+\/[a-z0-9.+-]+)*$/i;
const IANA_TIMEZONE_RE =
  /^(?:Africa|America|Antarctica|Asia|Atlantic|Australia|Europe|Indian|Pacific|Etc)\/[A-Za-z0-9_+-]+(?:\/[A-Za-z0-9_+-]+)?$/;
const SYMBOL_VERSION_PREFIX_RE = /^·\s*v$/i;
const QUERY_PARAM_PREFIX_RE = /^[a-zA-Z0-9_.-]+=$/;
const TEMPLATE_ID_FRAGMENT_RE =
  /^(?:[a-z][a-zA-Z0-9_.-]*[:-]|-[a-zA-Z0-9_.-]+|[a-zA-Z0-9_.-]+\[|\]\.[a-zA-Z0-9_.-]+)$/;

const CSS_UTILITY_WORDS = new Set([
  'flex', 'grid', 'block', 'inline', 'inline-flex', 'inline-grid', 'hidden', 'relative', 'absolute',
  'fixed', 'sticky', 'inset-0', 'items-center', 'items-start', 'items-end', 'justify-between',
  'justify-center', 'justify-end', 'gap-1', 'gap-2', 'gap-3', 'gap-4', 'font-mono', 'font-body',
  'font-display', 'font-bold', 'font-semibold', 'font-medium', 'text-xs', 'text-sm', 'text-base',
  'text-lg', 'text-xl', 'text-ink', 'text-black', 'text-white', 'bg-paper', 'bg-white', 'bg-yellow',
  'bg-orange', 'bg-mint', 'bg-red', 'border-black', 'border-ink', 'rounded-nb', 'shadow-nb',
  'shadow-nb-sm', 'shadow-nb-none', 'no-underline', 'underline', 'truncate', 'break-words',
  'whitespace-nowrap', 'min-w-0', 'shrink-0', 'w-full', 'h-full', 'overflow-x-auto', 'focus:outline-none',
]);

function looksLikeTailwindClassList(str) {
  const tokens = str.trim().split(/\s+/);
  if (tokens.length < 2) return false;
  let utilityHits = 0;
  for (const token of tokens) {
    if (
      CSS_UTILITY_WORDS.has(token) ||
      /^(?:sm:|md:|lg:|xl:|2xl:|hover:|focus:|focus-visible:|active:|disabled:|enabled:|motion-safe:|aria-|data-|!)/.test(token) ||
      /^(?:p|px|py|pt|pb|pl|pr|m|mx|my|mt|mb|ml|mr|gap|w|h|min-w|max-w|min-h|max-h|flex|grow|shrink|basis|order|text|bg|border|rounded|shadow|grid-cols|col-span|row-span|z|top|left|right|bottom|duration|ease|transition|space-x|space-y|place-items|leading|tracking|decoration|underline-offset)-/.test(token)
    ) {
      utilityHits += 1;
    }
  }
  return utilityHits >= Math.ceil(tokens.length * 0.6);
}

function shouldScanFile(relPosixPath) {
  if (!/\.(ts|tsx)$/.test(relPosixPath)) return false;
  if (/\.(test|spec)\.(ts|tsx)$/.test(relPosixPath)) return false;
  if (EXCLUDED_FILES.has(relPosixPath)) return false;
  return !EXCLUDED_FILE_PREFIXES.some((prefix) => relPosixPath.startsWith(prefix));
}

function isInTypeContext(node) {
  let curr = node.parent;
  while (curr) {
    if (
      ts.isTypeNode(curr) ||
      ts.isTypeAliasDeclaration(curr) ||
      ts.isInterfaceDeclaration(curr) ||
      ts.isImportDeclaration(curr) ||
      ts.isExportDeclaration(curr) ||
      ts.isImportEqualsDeclaration(curr)
    ) {
      return true;
    }
    if (ts.isBinaryExpression(curr) && (
      curr.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken ||
      curr.operatorToken.kind === ts.SyntaxKind.ExclamationEqualsEqualsToken ||
      curr.operatorToken.kind === ts.SyntaxKind.EqualsEqualsToken ||
      curr.operatorToken.kind === ts.SyntaxKind.ExclamationEqualsToken
    )) {
      return true;
    }
    if (ts.isCaseClause(curr) && curr.expression === node) {
      return true;
    }
    curr = curr.parent;
  }
  return false;
}

function isTechnicalJsxAttrName(attrName) {
  return (
    CLASS_CONTEXT_RE.test(attrName) ||
    TECHNICAL_JSX_ATTRS.has(attrName) ||
    attrName.startsWith('data-')
  );
}

function collectLocalTechnicalConstIds(sourceFile) {
  const declsByName = new Map();
  const varDecls = [];

  function walkDecls(node) {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) {
      const name = node.name.text;
      declsByName.set(name, (declsByName.get(name) ?? 0) + 1);
      varDecls.push(node);
    } else if (ts.isParameter(node) && ts.isIdentifier(node.name)) {
      const name = node.name.text;
      declsByName.set(name, (declsByName.get(name) ?? 0) + 1);
    }
    ts.forEachChild(node, walkDecls);
  }
  walkDecls(sourceFile);

  const refsByName = new Map();
  function walkRefs(node) {
    if (ts.isIdentifier(node)) {
      const parent = node.parent;
      const isDeclName =
        (ts.isVariableDeclaration(parent) && parent.name === node) ||
        (ts.isParameter(parent) && parent.name === node) ||
        (ts.isPropertyAssignment(parent) && parent.name === node) ||
        (ts.isPropertyAccessExpression(parent) && parent.name === node) ||
        (ts.isJsxAttribute(parent) && parent.name === node);
      if (!isDeclName) {
        const list = refsByName.get(node.text) ?? [];
        list.push(node);
        refsByName.set(node.text, list);
      }
    }
    ts.forEachChild(node, walkRefs);
  }
  walkRefs(sourceFile);

  const technicalDecls = new Set();
  for (const decl of varDecls) {
    const name = decl.name.text;
    if (declsByName.get(name) !== 1) continue;
    const varList = decl.parent;
    const varStmt = varList?.parent;
    if (
      ts.isVariableStatement(varStmt) &&
      varStmt.modifiers?.some((mod) => mod.kind === ts.SyntaxKind.ExportKeyword)
    ) {
      continue;
    }
    const refs = refsByName.get(name) ?? [];
    if (refs.length === 0) continue;
    const allInTechnicalJsxAttr = refs.every((ref) => {
      const expr = ref.parent;
      const attr = expr?.parent;
      return (
        ts.isJsxExpression(expr) &&
        expr.expression === ref &&
        ts.isJsxAttribute(attr) &&
        ts.isIdentifier(attr.name) &&
        isTechnicalJsxAttrName(attr.name.text)
      );
    });
    if (allInTechnicalJsxAttr) {
      technicalDecls.add(decl);
    }
  }
  return technicalDecls;
}

function isInDiagnosticOrTechnicalContext(node, sourceFile, technicalConstDecls) {
  const parent = node.parent;
  if (!parent) return false;

  if (
    ts.isExpressionStatement(parent) &&
    ts.isSourceFile(parent.parent) &&
    (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) &&
    (node.text === 'use client' || node.text === 'use server')
  ) {
    return true;
  }
  if (ts.isPropertyAssignment(parent) && parent.name === node) return true;
  if (ts.isElementAccessExpression(parent) && parent.argumentExpression === node) return true;
  if (ts.isComputedPropertyName(parent)) return true;

  if (
    ts.isPropertyAssignment(parent) &&
    ts.isIdentifier(parent.name) &&
    CLASS_CONTEXT_RE.test(parent.name.text)
  ) {
    return true;
  }
  if (
    ts.isVariableDeclaration(parent) &&
    ts.isIdentifier(parent.name) &&
    CLASS_CONTEXT_RE.test(parent.name.text)
  ) {
    return true;
  }
  if (ts.isVariableDeclaration(parent) && technicalConstDecls.has(parent)) {
    return true;
  }

  let curr = node;
  while (curr.parent) {
    const p = curr.parent;
    if (ts.isJsxAttribute(p) && ts.isIdentifier(p.name)) {
      if (isTechnicalJsxAttrName(p.name.text)) {
        return true;
      }
    }
    if (ts.isVariableDeclaration(p) && technicalConstDecls.has(p)) {
      return true;
    }
    if (ts.isThrowStatement(p) || (ts.isNewExpression(p) && p.expression.getText(sourceFile).endsWith('Error'))) {
      return true;
    }
    if (ts.isCallExpression(p)) {
      const calleeText = p.expression.getText(sourceFile);
      if (calleeText.startsWith('console.')) return true;
      if (calleeText.endsWith('Error')) return true;
      if (TECHNICAL_CALL_NAMES.has(calleeText) || [...TECHNICAL_CALL_NAMES].some((n) => calleeText.endsWith(`.${n}`))) {
        return true;
      }
    }
    if (ts.isJsxElement(p) || ts.isJsxSelfClosingElement(p) || ts.isPropertyAssignment(p)) {
      break;
    }
    curr = p;
  }
  return false;
}

function isInsideAriaHidden(node) {
  let curr = node.parent;
  while (curr) {
    if (ts.isJsxElement(curr)) {
      for (const attr of curr.openingElement.attributes.properties) {
        if (ts.isJsxAttribute(attr) && ts.isIdentifier(attr.name) && attr.name.text === 'aria-hidden') {
          const val = attr.initializer;
          if (!val) return true;
          if (ts.isStringLiteral(val) && val.text === 'true') return true;
          if (ts.isJsxExpression(val) && val.expression && val.expression.kind === ts.SyntaxKind.TrueKeyword) {
            return true;
          }
        }
      }
      return false;
    }
    curr = curr.parent;
  }
  return false;
}

function getUiContext(node) {
  let curr = node;
  while (curr.parent) {
    const parent = curr.parent;
    if (ts.isJsxAttribute(parent) && ts.isIdentifier(parent.name)) {
      return { uiAttrName: parent.name.text, isJsxChild: false };
    }
    if (ts.isJsxExpression(parent)) {
      if (ts.isJsxAttribute(parent.parent) && ts.isIdentifier(parent.parent.name)) {
        return { uiAttrName: parent.parent.name.text, isJsxChild: false };
      }
      if (ts.isJsxElement(parent.parent) || ts.isJsxFragment(parent.parent)) {
        return { uiAttrName: null, isJsxChild: true };
      }
      return { uiAttrName: null, isJsxChild: false };
    }
    if (ts.isParenthesizedExpression(parent)) {
      curr = parent;
      continue;
    }
    if (ts.isConditionalExpression(parent) && parent.condition !== curr) {
      curr = parent;
      continue;
    }
    if (
      ts.isBinaryExpression(parent) &&
      (parent.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken ||
        parent.operatorToken.kind === ts.SyntaxKind.BarBarToken ||
        parent.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken)
    ) {
      curr = parent;
      continue;
    }
    break;
  }
  return { uiAttrName: null, isJsxChild: false };
}

function isUserVisibleStringCandidate(
  text,
  { isJsxText = false, uiAttrName = null, isTemplateFragment = false, isAriaHidden = false } = {},
) {
  const trimmed = text.replace(/\s+/g, ' ').trim();
  if (!trimmed) return false;
  if (!ANY_LETTER_RE.test(trimmed)) return false;
  if (SYMBOL_VERSION_PREFIX_RE.test(trimmed)) return false;
  if (isJsxText && isAriaHidden && /^[a-zA-Z]$/.test(trimmed)) return false;

  // Non-ASCII Latin letters (Vietnamese diacritics) outside excluded nodes are UI copy.
  if (NON_ASCII_LETTER_RE.test(trimmed)) {
    return true;
  }

  // Explicit UI attributes and JSX content are UI copy regardless of casing.
  if (uiAttrName && UI_ATTR_NAMES.has(uiAttrName)) {
    return !PATH_OR_URL_RE.test(trimmed);
  }
  if (isJsxText) {
    if (PATH_OR_URL_RE.test(trimmed)) return false;
    if (isTemplateFragment && trimmed === 'v') return false;
    return true;
  }

  // Non-JSX / non-UI-attr strings: exclude genuine technical token shapes.
  if (PATH_OR_URL_RE.test(trimmed)) return false;
  if (MIME_HEADER_RE.test(trimmed)) return false;
  if (IANA_TIMEZONE_RE.test(trimmed)) return false;
  if (trimmed.startsWith('--') || trimmed.startsWith('wtc.') || trimmed.startsWith('X-') || trimmed.startsWith('x-')) {
    return false;
  }
  if (UPPER_CODE_RE.test(trimmed)) return false;
  if (looksLikeTailwindClassList(trimmed)) return false;

  if (isTemplateFragment) {
    if (QUERY_PARAM_PREFIX_RE.test(trimmed) || TEMPLATE_ID_FRAGMENT_RE.test(trimmed)) return false;
    if (trimmed === 'v' || trimmed === 'px') return false;
    if (/\s/.test(trimmed) || /^\s|\s$/.test(text)) return true;
  }

  if (CAMEL_OR_KEBAB_ID_RE.test(trimmed)) return false;

  return /\s/.test(trimmed) || CAPITALIZED_WORD_RE.test(trimmed);
}

export function scanSourceText(relPosixPath, sourceText) {
  const scriptKind = relPosixPath.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sourceFile = ts.createSourceFile(relPosixPath, sourceText, ts.ScriptTarget.Latest, true, scriptKind);
  const technicalConstDecls = collectLocalTechnicalConstIds(sourceFile);
  const findings = [];

  function report(node, text, reason) {
    const pos = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
    findings.push({
      file: relPosixPath,
      line: pos.line + 1,
      column: pos.character + 1,
      text: text.replace(/\s+/g, ' ').trim().slice(0, 80),
      reason,
    });
  }

  function visit(node) {
    if (ts.isJsxText(node)) {
      if (isUserVisibleStringCandidate(node.text, { isJsxText: true, isAriaHidden: isInsideAriaHidden(node) })) {
        report(node, node.text, 'jsx-text');
      }
    } else if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      if (!isInTypeContext(node) && !isInDiagnosticOrTechnicalContext(node, sourceFile, technicalConstDecls)) {
        const { uiAttrName, isJsxChild } = getUiContext(node);
        const ariaHidden = isInsideAriaHidden(node);
        if (isUserVisibleStringCandidate(node.text, { isJsxText: isJsxChild, uiAttrName, isAriaHidden: ariaHidden })) {
          report(node, node.text, uiAttrName ? `jsx-attr:${uiAttrName}` : isJsxChild ? 'jsx-string' : 'string-literal');
        }
      }
    } else if (ts.isTemplateExpression(node)) {
      if (!isInTypeContext(node) && !isInDiagnosticOrTechnicalContext(node, sourceFile, technicalConstDecls)) {
        const { uiAttrName, isJsxChild } = getUiContext(node);
        const ariaHidden = isInsideAriaHidden(node);
        const parts = [
          { partNode: node.head, kind: 'head' },
          ...node.templateSpans.map((span) => ({ partNode: span.literal, kind: 'part' })),
        ];
        for (const { partNode, kind } of parts) {
          if (
            isUserVisibleStringCandidate(partNode.text, {
              isJsxText: isJsxChild,
              uiAttrName,
              isTemplateFragment: true,
              isAriaHidden: ariaHidden,
            })
          ) {
            const reason = uiAttrName
              ? `jsx-attr:${uiAttrName}`
              : isJsxChild
                ? `jsx-template-${kind}`
                : `template-${kind}`;
            report(partNode, partNode.text, reason);
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  }

  visit(sourceFile);
  return findings;
}

function walkFiles(dir) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(full));
    } else {
      results.push(full);
    }
  }
  return results;
}

function assertFindings(label, actual, expectedMin, expectedTexts = []) {
  if (actual.length < expectedMin) {
    throw new Error(`Self-test [${label}] failed: expected >=${expectedMin} findings, got ${JSON.stringify(actual)}`);
  }
  for (const expected of expectedTexts) {
    if (!actual.some((f) => f.text.includes(expected))) {
      throw new Error(`Self-test [${label}] failed: expected finding containing "${expected}", got ${JSON.stringify(actual)}`);
    }
  }
}

function runSelfTest() {
  // Positive: interpolated VI in JSX (single-line & multiline)
  assertFindings(
    'interpolated-vi-jsx',
    scanSourceText('components/Sample.tsx', 'const C=()=> <button>{`Lưu ${name}`}</button>;'),
    1,
    ['Lưu'],
  );
  assertFindings(
    'interpolated-vi-multiline-jsx',
    scanSourceText('components/Sample.tsx', 'const C=()=> <button>{`\n  Lưu\n  ${name}\n`}</button>;'),
    1,
    ['Lưu'],
  );

  // Positive: interpolated EN in JSX & variable (TemplateHead / TemplateMiddle / TemplateTail)
  assertFindings(
    'interpolated-en-jsx',
    scanSourceText('components/SampleEn.tsx', 'const C=()=> <span>{`Step ${n} of ${total} steps`}</span>;'),
    3,
    ['Step', 'of', 'steps'],
  );
  assertFindings(
    'interpolated-en-var',
    scanSourceText('lib/sample.ts', 'export const msg = (n: number) => `Save ${n} items`;'),
    2,
    ['Save', 'items'],
  );

  // Positive: lowercase and uppercase JSX text
  assertFindings(
    'lowercase-jsx',
    scanSourceText('components/Sample.tsx', 'const C=()=> <button>save</button>;'),
    1,
    ['save'],
  );
  assertFindings(
    'uppercase-jsx',
    scanSourceText('components/Sample.tsx', 'const C=()=> <button>SAVE</button>;'),
    1,
    ['SAVE'],
  );
  assertFindings(
    'brand-and-ok-jsx',
    scanSourceText('components/Sample.tsx', 'const C=()=> <><button>OK</button><p>WhatToCook</p></>;'),
    2,
    ['OK', 'WhatToCook'],
  );

  // Positive: explicit UI attributes regardless of casing + interpolation
  assertFindings(
    'aria-upper',
    scanSourceText('components/Sample.tsx', 'const C=()=> <button aria-label="SAVE">×</button>;'),
    1,
    ['SAVE'],
  );
  assertFindings(
    'aria-lower-and-placeholder',
    scanSourceText('components/Sample.tsx', 'const C=()=> <><button aria-label="save">×</button><input placeholder="search" /></>;'),
    2,
    ['save', 'search'],
  );
  assertFindings(
    'aria-interpolated',
    scanSourceText('components/Sample.tsx', 'const C=()=> <button aria-label={`Save ${name}`}>×</button>;'),
    1,
    ['Save'],
  );
  assertFindings(
    'lowercase-sentence-literal',
    scanSourceText('components/Sample.tsx', "export const empty = 'save recipe now';"),
    1,
    ['save recipe now'],
  );
  assertFindings(
    'technical-const-reused-in-ui-still-flagged',
    scanSourceText(
      'components/Sample.tsx',
      `
        const MIXED_LABEL = 'Fresh salad bowl';
        export function Demo() {
          return <><img sizes={MIXED_LABEL} alt={MIXED_LABEL} /><p>{MIXED_LABEL}</p></>;
        }
      `,
    ),
    1,
    ['Fresh salad bowl'],
  );
  assertFindings(
    'ui-attr-on-media-element-still-flagged',
    scanSourceText(
      'components/Sample.tsx',
      `export function Demo() { return <img sizes="100vw" srcSet="hero.webp 1x" alt="Fresh salad bowl" />; }`,
    ),
    1,
    ['Fresh salad bowl'],
  );

  // Negative: actual technical strings, CSS, logs, Error diagnostics, types, routes, queries, decorative icons
  const allowedTechnical = scanSourceText(
    'components/Technical.tsx',
    `
      export type Mode = 'Draft Mode';
      export type RouteLabel = \`Save \${string}\`;
      const HERO_SIZES = '(min-width: 1280px) 761px, (min-width: 1024px) calc(68.19vw - 112px), 1229px';
      const HERO_SRCSET = 'hero-384.webp 384w, hero-512.webp 512w';
      export function Tech({ open, id, active, narrow }: { open: boolean; id: string; active: boolean; narrow: boolean }) {
        console.warn(\`Developer log warning \${id}\`);
        if (!open) throw new Error(\`Internal failure \${id}\`);
        const tz = 'Asia/Ho_Chi_Minh';
        const method = 'POST';
        const code = 'STALE_VERSION';
        const httpErr = \`HTTP_\${404}\`;
        const href = \`/vi/recipes/\${id}?saved=1\`;
        const qs = \`cuisine=\${encodeURIComponent(id)}\`;
        const accept = 'application/json, application/problem+json';
        const gridClassName = 'grid grid-cols-1 gap-4';
        const minColWidth = narrow ? 'min-w-[40px]' : 'min-w-0 flex-1';
        if (id === 'Enter') return null;
        return (
          <div
            className={\`flex items-center gap-2 \${active ? 'bg-yellow' : 'bg-paper'} \${minColWidth}\`}
            data-accept={accept}
            data-tz={tz}
            data-code={\`\${method}-\${code}-\${httpErr}-\${qs}\`}
          >
            <picture>
              <source media="(min-width: 768px)" type="image/avif" srcSet={HERO_SRCSET} sizes={HERO_SIZES} />
              <img src="/hero.svg" sizes="(min-width: 768px) 50vw, 100vw" srcSet="hero.png 1x" alt="" />
            </picture>
            <a href={href} rel="noopener noreferrer nofollow">
              <span aria-hidden="true">i</span>
            </a>
            <span>{id} · v{1}</span>
            <button type="button" aria-hidden="true">×</button>
          </div>
        );
      }
    `,
  );
  if (allowedTechnical.length !== 0) {
    throw new Error(`Self-test failed: expected 0 technical findings, got ${JSON.stringify(allowedTechnical)}`);
  }

  if (shouldScanFile('app/api/[...path]/route.ts')) {
    throw new Error('Self-test failed: app/api/** must be excluded');
  }
  if (!shouldScanFile('components/kitchen/KitchenPicker.tsx')) {
    throw new Error('Self-test failed: feature components must be scanned');
  }
  console.log('check-ui-strings self-test: PASSED');
}

function main() {
  const args = process.argv.slice(2);
  if (args.includes('--self-test')) {
    runSelfTest();
    if (!args.includes('--scan')) {
      return;
    }
  }

  const files = walkFiles(srcRoot)
    .map((abs) => ({
      abs,
      rel: path.relative(srcRoot, abs).split(path.sep).join('/'),
    }))
    .filter(({ rel }) => shouldScanFile(rel))
    .sort((a, b) => a.rel.localeCompare(b.rel));

  const allFindings = [];
  for (const file of files) {
    const content = fs.readFileSync(file.abs, 'utf8');
    allFindings.push(...scanSourceText(file.rel, content));
  }

  if (allFindings.length > 0) {
    console.error(`Found ${allFindings.length} hardcoded UI string candidate(s):`);
    for (const f of allFindings) {
      console.error(`  ${f.file}:${f.line}:${f.column} [${f.reason}] "${f.text}"`);
    }
    process.exitCode = 1;
    return;
  }

  console.log(`check-ui-strings: PASSED (${files.length} files scanned, 0 hardcoded UI strings)`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main();
}
