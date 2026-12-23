export const STABLE_404_HEADER_ALLOWLIST = [
  'cache-control',
  'content-security-policy',
  'content-security-policy-report-only',
  'content-type',
  'link',
  'location',
  'permissions-policy',
  'referrer-policy',
  'set-cookie',
  'strict-transport-security',
  'vary',
  'www-authenticate',
  'x-content-type-options',
  'x-frame-options',
  'x-robots-tag',
] as const;

export type Normalized404Response = {
  status: number;
  headers: Record<string, string>;
  staticHtml: string;
  rscRecords: string[];
};

const FLIGHT_INIT_MARKER = '(self.__next_f=self.__next_f||[]).push([0])';
const FLIGHT_PUSH_PREFIX = 'self.__next_f.push([1,';
const SCRIPT_TAG_RE = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;

function findJsonStringEnd(source: string, openQuoteIndex: number): number {
  for (let i = openQuoteIndex + 1; i < source.length; i++) {
    const ch = source[i];
    if (ch === '\\') {
      i++;
      continue;
    }
    if (ch === '"') return i;
  }
  return -1;
}

function parseFlightScriptBody(body: string): string[] | null {
  let cursor = 0;
  const payloads: string[] = [];

  while (cursor < body.length) {
    while (cursor < body.length && (body[cursor] === ';' || /\s/.test(body[cursor]!))) {
      cursor++;
    }
    if (cursor >= body.length) break;

    if (body.startsWith(FLIGHT_INIT_MARKER, cursor)) {
      cursor += FLIGHT_INIT_MARKER.length;
      continue;
    }

    if (body.startsWith(FLIGHT_PUSH_PREFIX, cursor)) {
      const quoteStart = cursor + FLIGHT_PUSH_PREFIX.length;
      if (body[quoteStart] !== '"') return null;
      const quoteEnd = findJsonStringEnd(body, quoteStart);
      if (quoteEnd < 0 || !body.startsWith('])', quoteEnd + 1)) return null;

      try {
        const decoded = JSON.parse(body.slice(quoteStart, quoteEnd + 1)) as unknown;
        if (typeof decoded !== 'string') return null;
        payloads.push(decoded);
      } catch {
        return null;
      }
      cursor = quoteEnd + 3;
      continue;
    }

    // Any unexpected JS inside a flight script stays unstripped in staticHtml so parity fails.
    return null;
  }

  return payloads;
}

export function extractStable404Headers(headers: Record<string, string>): Record<string, string> {
  const lowerMap = new Map<string, string>();
  for (const [key, value] of Object.entries(headers)) {
    lowerMap.set(key.toLowerCase(), value.trim());
  }
  const normalized: Record<string, string> = {};
  for (const key of STABLE_404_HEADER_ALLOWLIST) {
    const value = lowerMap.get(key);
    if (value !== undefined) {
      normalized[key] = value;
    }
  }
  return normalized;
}

export function normalizeRscRecords(rscStream: string, postId: string | number): string[] {
  const idStr = String(postId);
  const routeNormalized = rscStream
    .replaceAll(`{"n":"id","t":"d","k":"${idStr}","s":["new"]}`, '{"n":"id","t":"d","k":"_ID_","s":["new"]}')
    .replaceAll(`["","vi","posts","${idStr}"]`, '["","vi","posts","_ID_"]')
    .replaceAll(`["","en","posts","${idStr}"]`, '["","en","posts","_ID_"]');

  const lines = routeNormalized.split('\n').filter((line) => line.length > 0);
  const definedChunkIds = new Set<string>();
  for (const line of lines) {
    const match = /^([0-9a-f]+):/.exec(line);
    if (match?.[1]) {
      definedChunkIds.add(match[1]);
    }
  }

  return lines
    .map((line) => {
      const colonIdx = line.indexOf(':');
      const hasHexId = colonIdx > 0 && /^[0-9a-f]+$/.test(line.slice(0, colonIdx));
      const payload = hasHexId ? line.slice(colonIdx) : line;
      return payload.replace(
        /"\$([L@QFYh]?)([0-9a-f]+)(:[^"]*)?"/g,
        (full, prefix: string, chunkId: string, propPath: string | undefined) =>
          definedChunkIds.has(chunkId) ? `"$${prefix}REF${propPath ?? ''}"` : full,
      );
    })
    .sort();
}

export function normalize404Response(input: {
  status: number;
  headers: Record<string, string>;
  html: string;
  postId: string | number;
}): Normalized404Response {
  const rscPayloads: string[] = [];
  const staticHtml = input.html.replace(SCRIPT_TAG_RE, (full, attrs: string, body: string) => {
    if (attrs.trim().length > 0) return full;
    const parsed = parseFlightScriptBody(body);
    if (parsed === null) return full;
    rscPayloads.push(...parsed);
    return '';
  });

  return {
    status: input.status,
    headers: extractStable404Headers(input.headers),
    staticHtml,
    rscRecords: normalizeRscRecords(rscPayloads.join(''), input.postId),
  };
}

export function compare404Responses(
  actual: Normalized404Response,
  baseline: Normalized404Response,
): { equal: boolean; diffs: string[] } {
  const diffs: string[] = [];
  if (actual.status !== baseline.status) {
    diffs.push(`status: ${actual.status} !== ${baseline.status}`);
  }
  if (JSON.stringify(actual.headers) !== JSON.stringify(baseline.headers)) {
    diffs.push(`headers: ${JSON.stringify(actual.headers)} !== ${JSON.stringify(baseline.headers)}`);
  }
  if (actual.staticHtml !== baseline.staticHtml) {
    diffs.push('staticHtml differs');
  }
  if (actual.rscRecords.length === 0 || baseline.rscRecords.length === 0) {
    diffs.push(`empty rscRecords (${actual.rscRecords.length} vs ${baseline.rscRecords.length})`);
  } else if (
    actual.rscRecords.length !== baseline.rscRecords.length ||
    actual.rscRecords.some((rec, idx) => rec !== baseline.rscRecords[idx])
  ) {
    const actualSet = actual.rscRecords.filter((r) => !baseline.rscRecords.includes(r));
    const baseSet = baseline.rscRecords.filter((r) => !actual.rscRecords.includes(r));
    diffs.push(
      `rscRecords differ (len ${actual.rscRecords.length} vs ${baseline.rscRecords.length}; actualOnly=${JSON.stringify(actualSet.slice(0, 3))}; baselineOnly=${JSON.stringify(baseSet.slice(0, 3))})`,
    );
  }
  return { equal: diffs.length === 0, diffs };
}
