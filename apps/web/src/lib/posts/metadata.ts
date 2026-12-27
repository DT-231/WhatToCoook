import type { Metadata } from 'next';
import { getMessages, type Locale } from '@/lib/i18n';
import { resolveRecipeContentLocale } from '@/lib/recipe/detail';
import { buildAbsoluteUrl } from '@/lib/seo/siteUrl';
import type { PublicPostDto } from './types';

export function previewText(value: string, fallback: string, limit: number): string {
  // shortcut: bare domains, whitespace-separated fragments and blank lookalikes outside the probe properties remain; revisit if text-only preview policy changes.
  const invisible = new Set([0x00ad, 0x034f, 0x061c, 0x180e, 0x200b, 0x200e, 0x200f, 0x2065, 0xfeff]);
  const whitespace = new Set([0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x20, 0x85, 0xa0, 0x1680, 0x2028, 0x2029, 0x202f, 0x205f, 0x3000]);
  let bounded = '';
  let count = 0;
  for (const c of value) {
    if (count++ === 2000) break;
    bounded += c;
  }
  let plain = '';
  for (const c of bounded) {
    const cp = c.codePointAt(0)!;
    plain += whitespace.has(cp) || (cp >= 0x2000 && cp <= 0x200a) ? ' ' : c;
  }
  const display = (token: string) => Array.from(token).filter(c => {
    const cp = c.codePointAt(0)!;
    return !(cp < 0x20 || (cp >= 0x7f && cp <= 0x9f) || invisible.has(cp) ||
      (cp >= 0x202a && cp <= 0x202e) || (cp >= 0x2060 && cp <= 0x2064) ||
      (cp >= 0x2066 && cp <= 0x2069));
  }).join('');
  const words: string[] = [];
  let token = '';
  let tokenLength = 0;
  const flush = () => {
    if (token && tokenLength <= 256) {
      const stripProbe = (text: string) => Array.from(text).filter((c, i, chars) =>
        !/^[\p{Default_Ignorable_Code_Point}\p{Cf}\p{Cc}\p{Mn}\p{Me}]$/u.test(c) &&
        c !== '\u2800' && c !== '\u3164' &&
        !(/^\p{Mc}$/u.test(c) && /^[\x00-\x7f]$/.test(chars[i - 1] ?? '') && /^[\x00-\x7f]$/.test(chars[i + 1] ?? ''))
      ).join('');
      const chars = Array.from(stripProbe(stripProbe(token).normalize('NFKC')));
      let start = 0;
      let end = chars.length;
      const hadLeadingSlash = chars.length >= 2 && (chars[0] === '/' || chars[0] === '\\') && chars[1] === chars[0];
      while (start < end && !/[\p{L}\p{N}]/u.test(chars[start])) start++;
      const leading = chars.slice(start).join('').toLowerCase();
      while (end > start && !/[\p{L}\p{N}]/u.test(chars[end - 1])) end--;
      const probe = chars.slice(start, end).join('').toLowerCase();
      const unsafe = [token.toLowerCase(), chars.join('').toLowerCase(), probe].some(word =>
        word.includes('//') || word.includes('\\') ||
        (word.includes('.') && word.includes('/')) ||
        (word.includes('@') && (word.includes('.') || word.includes(':'))) ||
        word.includes('%2f') || word.includes('%5c') ||
        word.includes('&colon;') || word.includes('&#') || word.includes('&sol;') || word.includes('&newline;'));
      if (chars.length && !hadLeadingSlash && !unsafe && !/^[a-z][a-z0-9+.-]*:[^\s]/i.test(leading) && !leading.startsWith('www.')) words.push(display(token.normalize('NFKC')));
    }
    token = '';
    tokenLength = 0;
  };
  for (const c of plain) {
    if (c === ' ') flush();
    else { tokenLength++; if (tokenLength <= 256) token += c; }
  }
  flush();
  let clean = words.filter(Boolean).join(' ');
  // Reject remaining markup after URL tokens, including entity-like tokens, are removed.
  for (const c of clean) if ('<>[]`*_'.includes(c)) { clean = ''; break; }
  const text = clean || fallback;
  const segments = Array.from(new Intl.Segmenter('und', { granularity: 'grapheme' }).segment(text), item => item.segment);
  if (Array.from(text).length <= limit) return text.trim();
  let result = '';
  let length = 0;
  for (const segment of segments) {
    const size = Array.from(segment).length;
    if (length + size > limit - 1) break;
    result += segment;
    length += size;
  }
  return result.trimEnd() + '…';
}

export function buildPostShareUrl(post: Pick<PublicPostDto, 'id' | 'recipe'>, locale: Locale): string {
  const canonicalLocale = post.recipe ? resolveRecipeContentLocale(post.recipe.language, locale) : locale;
  return buildAbsoluteUrl(`/${canonicalLocale}/posts/${post.id}`);
}

export function buildPublicPostMetadata(post: PublicPostDto, locale: Locale): Metadata {
  const m = getMessages(locale);
  const title = previewText(post.recipe?.title || post.body.split('\n')[0] || '', m.posts.detail.metaPlainTitle, 70);
  const description = previewText(post.body, m.posts.detail.metaPlainFallback, 200);
  const url = buildPostShareUrl(post, locale);
  return {
    title: { absolute: title }, description,
    alternates: { canonical: url },
    openGraph: {
      type: 'article', title, description, url, siteName: m.app.name,
      locale: new URL(url).pathname.split('/')[1] === 'vi' ? 'vi_VN' : 'en_US',
      publishedTime: post.createdAt, modifiedTime: post.updatedAt,
    },
    twitter: { card: 'summary', title, description },
  };
}
