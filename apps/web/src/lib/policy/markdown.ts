import { formatMessage, type AdminPolicyMessages } from '@/lib/i18n';

export const MAX_POLICY_TITLE_LENGTH = 200;
export const MAX_POLICY_SUMMARY_LENGTH = 500;
export const MAX_POLICY_BODY_LENGTH = 50_000;
export const MAX_POLICY_LINK_URL_LENGTH = 1_000;

export type PolicyInlineRun =
  | { type: 'text'; text: string }
  | { type: 'link'; label: string; href: string };

export type PolicyBlock =
  | { type: 'heading'; id: string; level: 2 | 3; text: string; runs: PolicyInlineRun[] }
  | { type: 'paragraph'; runs: PolicyInlineRun[] }
  | { type: 'list'; ordered: boolean; items: PolicyInlineRun[][] };

export type PolicyTocItem = {
  id: string;
  level: 2 | 3;
  text: string;
};

export type PolicyFormValues = {
  title: string;
  bodyMarkdown: string;
  changeSummary: string;
};

export type PolicyFieldErrors = Partial<Record<'title' | 'bodyMarkdown' | 'changeSummary', string>>;

const HTML_OR_AUTOLINK_RE =
  /<(?:\/?[a-zA-Z][a-zA-Z0-9:-]*(?:\s|\/|>|$)|!--|!DOCTYPE|\?|[a-zA-Z][a-zA-Z0-9+.-]*:[^>]*>|\/\/[^>]*>)/i;
const REFERENCE_LINK_DEF_RE = /^\s{0,3}\[[^\]]+\]:\s*\S/;
const HEADING_RE = /^(#{1,6})\s+(.+?)\s*#*\s*$/;
const UNORDERED_LIST_RE = /^[-*]\s+(.+)$/;
const ORDERED_LIST_RE = /^\d+\.\s+(.+)$/;

function codePointLength(value: string): number {
  return [...value].length;
}

function hasControlChars(text: string, allowLineBreaksAndTab: boolean): boolean {
  for (let i = 0; i < text.length; ) {
    const cp = text.codePointAt(i)!;
    if (
      cp === 0x7f ||
      (cp < 0x20 && (!allowLineBreaksAndTab || (cp !== 0x0a && cp !== 0x0d && cp !== 0x09)))
    ) {
      return true;
    }
    i += cp > 0xffff ? 2 : 1;
  }
  return false;
}

/** Chỉ chấp nhận URL `https://` hợp lệ, không chứa userInfo, khoảng trắng hoặc ký tự nguy hiểm (SEC-45). */
export function isSafePolicyHttpsUrl(rawTarget: string): boolean {
  if (typeof rawTarget !== 'string') return false;
  const trimmed = rawTarget.trim();
  if (!trimmed || codePointLength(trimmed) > MAX_POLICY_LINK_URL_LENGTH) return false;
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i]!;
    if (/\s/.test(ch) || ch === '<' || ch === '>' || ch === '"' || ch === "'" || ch === '\\') {
      return false;
    }
  }
  if (!/^https:\/\//i.test(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return false;
    if (parsed.username !== '' || parsed.password !== '') return false;
    if (!parsed.hostname || parsed.hostname.startsWith('.') || parsed.hostname.endsWith('.')) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function findClosingBracket(line: string, start: number): number {
  for (let i = start; i < line.length; i++) {
    const ch = line[i]!;
    if (ch === '\\') {
      i += 1;
      continue;
    }
    if (ch === '[') return -1;
    if (ch === ']') return i;
  }
  return -1;
}

function findClosingParen(line: string, start: number): number {
  let depth = 1;
  for (let i = start; i < line.length; i++) {
    const ch = line[i]!;
    if (ch === '\\') {
      i += 1;
      continue;
    }
    if (ch === '(') {
      depth += 1;
    } else if (ch === ')') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function validateLineMarkdownLinks(
  line: string,
  lineNumber: number,
  v: AdminPolicyMessages['validation'],
): string | null {
  let i = 0;
  while (i < line.length) {
    const ch = line[i]!;
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === '!' && i + 1 < line.length && line[i + 1] === '[') {
      return formatMessage(v.bodyNoImage, { line: lineNumber });
    }
    if (ch === '[') {
      const closeBracket = findClosingBracket(line, i + 1);
      if (closeBracket > i && closeBracket + 1 < line.length && line[closeBracket + 1] === '(') {
        const closeParen = findClosingParen(line, closeBracket + 2);
        if (closeParen < 0) {
          return formatMessage(v.bodyUnclosedLink, { line: lineNumber });
        }
        const label = line.slice(i + 1, closeBracket);
        const target = line.slice(closeBracket + 2, closeParen);
        if (!label.trim()) {
          return formatMessage(v.bodyEmptyLinkLabel, { line: lineNumber });
        }
        if (!isSafePolicyHttpsUrl(target)) {
          return formatMessage(v.bodyInvalidLinkUrl, { line: lineNumber });
        }
        i = closeParen + 1;
        continue;
      }
    }
    i += 1;
  }
  return null;
}

/** Kiểm dữ liệu biểu mẫu chính sách ở FE trước khi gửi API (đồng bộ quy tắc BE PolicyValidator). */
export function validatePolicyFormClient(
  values: PolicyFormValues,
  v: AdminPolicyMessages['validation'],
): PolicyFieldErrors {
  const errors: PolicyFieldErrors = {};

  const trimmedTitle = values.title.trim();
  if (!trimmedTitle) {
    errors.title = v.titleRequired;
  } else if (codePointLength(trimmedTitle) > MAX_POLICY_TITLE_LENGTH) {
    errors.title = formatMessage(v.titleTooLong, { max: MAX_POLICY_TITLE_LENGTH });
  } else if (hasControlChars(trimmedTitle, false)) {
    errors.title = v.titleControlChars;
  } else if (HTML_OR_AUTOLINK_RE.test(trimmedTitle)) {
    errors.title = v.titleUnsafeHtml;
  }

  const normalizedBody = values.bodyMarkdown.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  if (!normalizedBody.trim()) {
    errors.bodyMarkdown = v.bodyRequired;
  } else if (codePointLength(normalizedBody) > MAX_POLICY_BODY_LENGTH) {
    errors.bodyMarkdown = formatMessage(v.bodyTooLong, { max: MAX_POLICY_BODY_LENGTH });
  } else if (hasControlChars(normalizedBody, true)) {
    errors.bodyMarkdown = v.bodyControlChars;
  } else if (HTML_OR_AUTOLINK_RE.test(normalizedBody)) {
    errors.bodyMarkdown = v.bodyUnsafeHtml;
  } else {
    const lines = normalizedBody.split('\n');
    for (let idx = 0; idx < lines.length; idx++) {
      const line = lines[idx]!;
      if (REFERENCE_LINK_DEF_RE.test(line)) {
        errors.bodyMarkdown = formatMessage(v.bodyNoReferenceLink, { line: idx + 1 });
        break;
      }
      const linkErr = validateLineMarkdownLinks(line, idx + 1, v);
      if (linkErr) {
        errors.bodyMarkdown = linkErr;
        break;
      }
    }
  }

  const trimmedSummary = values.changeSummary.trim();
  if (trimmedSummary) {
    if (codePointLength(trimmedSummary) > MAX_POLICY_SUMMARY_LENGTH) {
      errors.changeSummary = formatMessage(v.summaryTooLong, { max: MAX_POLICY_SUMMARY_LENGTH });
    } else if (hasControlChars(trimmedSummary, true)) {
      errors.changeSummary = v.summaryControlChars;
    } else if (HTML_OR_AUTOLINK_RE.test(trimmedSummary)) {
      errors.changeSummary = v.summaryUnsafeHtml;
    }
  }

  return errors;
}

function unescapeInlineText(raw: string): string {
  return raw.replace(/\\([\\[\]()#*`_-])/g, '$1');
}

function parseInlineRuns(text: string): PolicyInlineRun[] {
  const runs: PolicyInlineRun[] = [];
  let textStart = 0;
  let i = 0;

  const pushText = (slice: string) => {
    if (!slice) return;
    const clean = unescapeInlineText(slice);
    const prev = runs[runs.length - 1];
    if (prev && prev.type === 'text') {
      prev.text += clean;
    } else {
      runs.push({ type: 'text', text: clean });
    }
  };

  while (i < text.length) {
    const ch = text[i]!;
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === '[') {
      const closeBracket = findClosingBracket(text, i + 1);
      if (closeBracket > i && closeBracket + 1 < text.length && text[closeBracket + 1] === '(') {
        const closeParen = findClosingParen(text, closeBracket + 2);
        if (closeParen >= 0) {
          const label = text.slice(i + 1, closeBracket).trim();
          const rawTarget = text.slice(closeBracket + 2, closeParen).trim();
          if (label && isSafePolicyHttpsUrl(rawTarget)) {
            pushText(text.slice(textStart, i));
            runs.push({ type: 'link', label: unescapeInlineText(label), href: rawTarget });
            i = closeParen + 1;
            textStart = i;
            continue;
          }
        }
      }
    }
    i += 1;
  }

  pushText(text.slice(textStart));
  return runs.length > 0 ? runs : [{ type: 'text', text: '' }];
}

function runsToPlainText(runs: PolicyInlineRun[]): string {
  return runs.map((r) => (r.type === 'link' ? r.label : r.text)).join('');
}

/**
 * Phân tích cú pháp Markdown giới hạn thành AST an toàn để render bằng React JSX:
 * chỉ hỗ trợ tiêu đề, đoạn văn, danh sách có/không thứ tự và liên kết `https://`.
 * Không sinh HTML thô hay `dangerouslySetInnerHTML`.
 */
export function parsePolicyMarkdown(rawMarkdown: string): PolicyBlock[] {
  const normalized = rawMarkdown.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = normalized.split('\n');
  const blocks: PolicyBlock[] = [];
  let paragraphLines: string[] = [];
  let headingCounter = 0;

  const flushParagraph = () => {
    if (paragraphLines.length === 0) return;
    const joined = paragraphLines.join(' ').trim();
    paragraphLines = [];
    if (joined) {
      blocks.push({ type: 'paragraph', runs: parseInlineRuns(joined) });
    }
  };

  let idx = 0;
  while (idx < lines.length) {
    const rawLine = lines[idx]!;
    const trimmed = rawLine.trim();

    if (!trimmed) {
      flushParagraph();
      idx += 1;
      continue;
    }

    const headingMatch = HEADING_RE.exec(trimmed);
    if (headingMatch) {
      flushParagraph();
      headingCounter += 1;
      const hashCount = headingMatch[1]!.length;
      const runs = parseInlineRuns(headingMatch[2]!);
      blocks.push({
        type: 'heading',
        id: `sec-${headingCounter}`,
        level: hashCount <= 2 ? 2 : 3,
        text: runsToPlainText(runs),
        runs,
      });
      idx += 1;
      continue;
    }

    const unorderedMatch = UNORDERED_LIST_RE.exec(trimmed);
    const orderedMatch = ORDERED_LIST_RE.exec(trimmed);
    if (unorderedMatch || orderedMatch) {
      flushParagraph();
      const ordered = Boolean(orderedMatch);
      const items: PolicyInlineRun[][] = [];
      while (idx < lines.length) {
        const curTrimmed = lines[idx]!.trim();
        const match = ordered ? ORDERED_LIST_RE.exec(curTrimmed) : UNORDERED_LIST_RE.exec(curTrimmed);
        if (!match) break;
        items.push(parseInlineRuns(match[1]!));
        idx += 1;
      }
      blocks.push({ type: 'list', ordered, items });
      continue;
    }

    paragraphLines.push(trimmed);
    idx += 1;
  }

  flushParagraph();
  return blocks;
}

export function extractPolicyToc(blocks: readonly PolicyBlock[]): PolicyTocItem[] {
  const toc: PolicyTocItem[] = [];
  for (const block of blocks) {
    if (block.type === 'heading' && block.text.trim()) {
      toc.push({ id: block.id, level: block.level, text: block.text });
    }
  }
  return toc;
}
