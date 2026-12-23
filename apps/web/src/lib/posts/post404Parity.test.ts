import { describe, expect, it } from 'vitest';
import { compare404Responses, normalize404Response } from '../../../e2e/post404Parity';

function buildHtml(flightChunks: string[], extraBody = '', extraScript = ''): string {
  const scripts = flightChunks
    .map((chunk) => `<script>self.__next_f.push([1,${JSON.stringify(chunk)}])</script>`)
    .join('');
  return `<!DOCTYPE html><html lang="vi"><head><title>Nội dung không còn khả dụng. · WhatToCook</title></head><body><main><h1>Nội dung không còn khả dụng.</h1>${extraBody}</main><script>(self.__next_f=self.__next_f||[]).push([0])</script>${scripts}${extraScript}</body></html>`;
}

const BASE_HEADERS = {
  'cache-control': 'private, no-cache, no-store, max-age=0, must-revalidate',
  'content-type': 'text/html; charset=utf-8',
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'permissions-policy': 'camera=(), microphone=(), geolocation=()',
  'content-security-policy-report-only': "default-src 'self'",
  'strict-transport-security': 'max-age=31536000; includeSubDomains',
  vary: 'rsc',
};

function makeMissingRsc(id: string | number): string {
  return [
    '1:"$Sreact.fragment"',
    `8:[["children",{"s":{"n":"id","t":"d","k":"${id}","s":["new"]},"d":{"r":["$","$1","c",{"children":["$@12"]}]}]]`,
    `0:{"P":null,"c":["","vi","posts","${id}"],"q":""}`,
    '12:null',
    '18:[["$","title","0",{"children":"Nội dung không còn khả dụng. · WhatToCook"}]]',
    'f:E{"digest":"NEXT_HTTP_ERROR_FALLBACK;404"}',
    '22:"static/chunks/error.js"',
    '25:I[7694,["8500","$22"],"Footer"]',
    '21:["$","$L25",null,{"locale":"vi"}]',
  ].join('\n');
}

describe('post404Parity normalization and security comparison', () => {
  it('treats identical 404 pages with reordered RSC records, split flight scripts, and ephemeral headers as equal', () => {
    const missing = normalize404Response({
      status: 404,
      headers: {
        ...BASE_HEADERS,
        date: 'Wed, 23 Dec 2026 11:54:05 GMT',
        etag: '"abc-1"',
        'x-nextjs-cache': 'MISS',
      },
      html: buildHtml([makeMissingRsc(999999)]),
      postId: 999999,
    });

    // Reorder MetadataOutlet (12:null, 18, f:E) after Footer (22, 25, 21) and split into 2 flight scripts
    const reorderedPart1 = [
      '1:"$Sreact.fragment"',
      '8:[["children",{"s":{"n":"id","t":"d","k":"42","s":["new"]},"d":{"r":["$","$1","c",{"children":["$@12"]}]}]]',
      '0:{"P":null,"c":["","vi","posts","42"],"q":""}',
      '22:"static/chunks/error.js"',
      '25:I[7694,["8500","$22"],"Footer"]',
      '21:["$","$L25",null,{"locale":"vi"}]',
    ].join('\n');
    const reorderedPart2 = [
      '',
      '12:null',
      '18:[["$","title","0",{"children":"Nội dung không còn khả dụng. · WhatToCook"}]]',
      'f:E{"digest":"NEXT_HTTP_ERROR_FALLBACK;404"}',
    ].join('\n');

    const denied = normalize404Response({
      status: 404,
      headers: {
        ...BASE_HEADERS,
        date: 'Wed, 23 Dec 2026 11:54:09 GMT',
        etag: '"xyz-2"',
        'x-nextjs-cache': 'BYPASS',
        'x-nextjs-matched-path': '/[locale]/posts/[id]',
      },
      html: buildHtml([reorderedPart1, reorderedPart2]),
      postId: 42,
    });

    expect(compare404Responses(denied, missing)).toEqual({ equal: true, diffs: [] });
  });

  it('treats identical 404 pages with reassigned RSC chunk IDs as equal', () => {
    const missing = normalize404Response({
      status: 404,
      headers: BASE_HEADERS,
      html: buildHtml([makeMissingRsc(999999)]),
      postId: 999999,
    });

    const reassigned = [
      '1:"$Sreact.fragment"',
      '8:[["children",{"s":{"n":"id","t":"d","k":"42","s":["new"]},"d":{"r":["$","$1","c",{"children":["$@1a"]}]}]]',
      '0:{"P":null,"c":["","vi","posts","42"],"q":""}',
      '1a:null',
      '18:[["$","title","0",{"children":"Nội dung không còn khả dụng. · WhatToCook"}]]',
      'f:E{"digest":"NEXT_HTTP_ERROR_FALLBACK;404"}',
      '29:"static/chunks/error.js"',
      '30:I[7694,["8500","$29"],"Footer"]',
      '21:["$","$L30",null,{"locale":"vi"}]',
    ].join('\n');

    const denied = normalize404Response({
      status: 404,
      headers: BASE_HEADERS,
      html: buildHtml([reassigned]),
      postId: 42,
    });

    expect(compare404Responses(denied, missing)).toEqual({ equal: true, diffs: [] });
  });

  it('FAILS when denied page leaks post title, body, author, or id in RSC records', () => {
    const missing = normalize404Response({
      status: 404,
      headers: BASE_HEADERS,
      html: buildHtml([makeMissingRsc(999999)]),
      postId: 999999,
    });

    // Extra RSC record containing leaked post payload
    const leakedRsc = `${makeMissingRsc(42)}\n2a:{"id":42,"title":"Món bí mật","author":"Linh Bếp Nhà","body":"PRIVATE_ONLY_SECRET_BODY_E2E"}`;
    const deniedWithExtraRecord = normalize404Response({
      status: 404,
      headers: BASE_HEADERS,
      html: buildHtml([leakedRsc]),
      postId: 42,
    });
    const extraResult = compare404Responses(deniedWithExtraRecord, missing);
    expect(extraResult.equal).toBe(false);
    expect(extraResult.diffs.join('\n')).toContain('rscRecords');

    // Leaked post title in RSC metadata record (18)
    const leakedMetaRsc = makeMissingRsc(42).replace(
      'Nội dung không còn khả dụng. · WhatToCook',
      'Món bí mật · WhatToCook',
    );
    const deniedWithLeakedMeta = normalize404Response({
      status: 404,
      headers: BASE_HEADERS,
      html: buildHtml([leakedMetaRsc]),
      postId: 42,
    });
    const metaResult = compare404Responses(deniedWithLeakedMeta, missing);
    expect(metaResult.equal).toBe(false);
    expect(metaResult.diffs.join('\n')).toContain('rscRecords');

    // Leaked postId outside exact Next.js router state markers (and in canonical URL)
    const leakedIdRsc = `${makeMissingRsc(42)}\n2b:{"leakedPostId":"42"}`;
    const deniedWithLeakedId = normalize404Response({
      status: 404,
      headers: BASE_HEADERS,
      html: buildHtml([leakedIdRsc]),
      postId: 42,
    });
    const idResult = compare404Responses(deniedWithLeakedId, missing);
    expect(idResult.equal).toBe(false);
    expect(idResult.diffs.join('\n')).toContain('rscRecords');

    const leakedCanonicalRsc = `${makeMissingRsc(42)}\n2c:["$","link","0",{"rel":"canonical","href":"https://whattocook.vn/vi/posts/42"}]`;
    const deniedWithCanonicalId = normalize404Response({
      status: 404,
      headers: BASE_HEADERS,
      html: buildHtml([leakedCanonicalRsc]),
      postId: 42,
    });
    expect(compare404Responses(deniedWithCanonicalId, missing).equal).toBe(false);

    // Leaked body alone in RSC record
    const leakedBodyRsc = `${makeMissingRsc(42)}\n2d:{"body":"PRIVATE_ONLY_SECRET_BODY_E2E"}`;
    const deniedWithLeakedBody = normalize404Response({
      status: 404,
      headers: BASE_HEADERS,
      html: buildHtml([leakedBodyRsc]),
      postId: 42,
    });
    const bodyResult = compare404Responses(deniedWithLeakedBody, missing);
    expect(bodyResult.equal).toBe(false);
    expect(bodyResult.diffs.join('\n')).toContain('rscRecords');

    // Leaked author alone in RSC record
    const leakedAuthorRsc = `${makeMissingRsc(42)}\n2e:{"author":"Linh Bếp Nhà"}`;
    const deniedWithLeakedAuthor = normalize404Response({
      status: 404,
      headers: BASE_HEADERS,
      html: buildHtml([leakedAuthorRsc]),
      postId: 42,
    });
    const authorResult = compare404Responses(deniedWithLeakedAuthor, missing);
    expect(authorResult.equal).toBe(false);
    expect(authorResult.diffs.join('\n')).toContain('rscRecords');
  });

  it('FAILS when denied page differs in HTTP status, allowlisted headers, or static HTML/scripts', () => {
    const missing = normalize404Response({
      status: 404,
      headers: BASE_HEADERS,
      html: buildHtml([makeMissingRsc(999999)]),
      postId: 999999,
    });

    // Different status (403 or 200 vs 404)
    for (const badStatus of [403, 200]) {
      const wrongStatus = normalize404Response({
        status: badStatus,
        headers: BASE_HEADERS,
        html: buildHtml([makeMissingRsc(42)]),
        postId: 42,
      });
      const statusResult = compare404Responses(wrongStatus, missing);
      expect(statusResult.equal).toBe(false);
      expect(statusResult.diffs.join('\n')).toContain(`status: ${badStatus} !== 404`);
    }

    // Different allowlisted headers (x-robots-tag, cache-control, set-cookie)
    const headerPatches: Array<Record<string, string>> = [
      { 'x-robots-tag': 'index, follow' },
      { 'cache-control': 'public, max-age=60' },
      { 'set-cookie': 'wtc_hint=denied; Path=/' },
    ];
    for (const headerPatch of headerPatches) {
      const wrongHeader = normalize404Response({
        status: 404,
        headers: { ...BASE_HEADERS, ...headerPatch },
        html: buildHtml([makeMissingRsc(42)]),
        postId: 42,
      });
      const headerResult = compare404Responses(wrongHeader, missing);
      expect(headerResult.equal).toBe(false);
      expect(headerResult.diffs.join('\n')).toContain('headers:');
    }

    // Leaked content (title, body, author, postId) in static HTML or unexpected inline script
    for (const snippet of [
      '<p>Món bí mật</p>',
      '<p>PRIVATE_ONLY_SECRET_BODY_E2E</p>',
      '<span>Linh Bếp Nhà</span>',
      '<link rel="canonical" href="https://whattocook.vn/vi/posts/42">',
    ]) {
      const leakedHtml = normalize404Response({
        status: 404,
        headers: BASE_HEADERS,
        html: buildHtml([makeMissingRsc(42)], snippet),
        postId: 42,
      });
      expect(compare404Responses(leakedHtml, missing)).toEqual({
        equal: false,
        diffs: ['staticHtml differs'],
      });
    }

    const leakedScript = normalize404Response({
      status: 404,
      headers: BASE_HEADERS,
      html: buildHtml([makeMissingRsc(42)], '', '<script>window.__leakedTitle="Món bí mật";</script>'),
      postId: 42,
    });
    expect(compare404Responses(leakedScript, missing)).toEqual({
      equal: false,
      diffs: ['staticHtml differs'],
    });

    // Empty RSC stream must fail instead of comparing [] === []
    const emptyRsc = normalize404Response({
      status: 404,
      headers: BASE_HEADERS,
      html: '<!DOCTYPE html><html><head><title>404</title></head><body><main>404</main></body></html>',
      postId: 42,
    });
    const emptyResult = compare404Responses(emptyRsc, missing);
    expect(emptyResult.equal).toBe(false);
    expect(emptyResult.diffs.join('\n')).toContain('empty rscRecords');
  });

  it('parses HTML script tag boundaries per HTML rules without regex tag filters', () => {
    const missing = normalize404Response({
      status: 404,
      headers: BASE_HEADERS,
      html: buildHtml([makeMissingRsc(999999)]),
      postId: 999999,
    });

    // End-tag variations: </script >, </SCRIPT\n>, </script/>, </script data-x=">">, whitespace-only opening tag
    const variantHtml =
      '<!DOCTYPE html><html lang="vi"><head><title>Nội dung không còn khả dụng. · WhatToCook</title></head>' +
      '<body><main><h1>Nội dung không còn khả dụng.</h1></main>' +
      '<script   >(self.__next_f=self.__next_f||[]).push([0])</script >' +
      `<SCRIPT\t>self.__next_f.push([1,${JSON.stringify(makeMissingRsc(42))}])</SCRIPT\n>` +
      '<script>self.__next_f.push([1,""])</script data-x=">">' +
      '<script>self.__next_f.push([1,""])</script/>' +
      '</body></html>';
    const variantNormalized = normalize404Response({
      status: 404,
      headers: BASE_HEADERS,
      html: variantHtml,
      postId: 42,
    });
    expect(compare404Responses(variantNormalized, missing)).toEqual({ equal: true, diffs: [] });

    // Non-script tags like <scripting> and quoted `>` in <script data-x=">"> are preserved intact
    const attrScriptMissing = normalize404Response({
      status: 404,
      headers: BASE_HEADERS,
      html: buildHtml([makeMissingRsc(999999)], '<scripting>ok</scripting>', '<script data-x=">"></script>'),
      postId: 999999,
    });
    const attrScriptDenied = normalize404Response({
      status: 404,
      headers: BASE_HEADERS,
      html: buildHtml([makeMissingRsc(42)], '<scripting>ok</scripting>', '<script data-x=">"></script>'),
      postId: 42,
    });
    expect(compare404Responses(attrScriptDenied, attrScriptMissing)).toEqual({ equal: true, diffs: [] });

    // Unexpected inline script with `>` inside string or </scripting> does not strip or bypass staticHtml diff
    const trickyScript = normalize404Response({
      status: 404,
      headers: BASE_HEADERS,
      html: buildHtml([makeMissingRsc(42)], '', '<script>const tag = "</scripting>";</script>'),
      postId: 42,
    });
    expect(compare404Responses(trickyScript, missing)).toEqual({
      equal: false,
      diffs: ['staticHtml differs'],
    });

    // Nested <scr<script>...</script>ipt> leaves <script> in staticHtml and fails parity
    const nestedHtml =
      '<!DOCTYPE html><html lang="vi"><head><title>Nội dung không còn khả dụng. · WhatToCook</title></head>' +
      '<body><main><h1>Nội dung không còn khả dụng.</h1></main>' +
      `<scr<script>(self.__next_f=self.__next_f||[]).push([0]);self.__next_f.push([1,${JSON.stringify(makeMissingRsc(42))}])</script>ipt>` +
      '</body></html>';
    const nestedResult = normalize404Response({
      status: 404,
      headers: BASE_HEADERS,
      html: nestedHtml,
      postId: 42,
    });
    expect(nestedResult.staticHtml).toContain('<script>');
    expect(compare404Responses(nestedResult, missing)).toEqual({
      equal: false,
      diffs: ['staticHtml differs'],
    });

    // Unclosed <script> tag is never stripped and fails parity
    const unclosedHtml =
      '<!DOCTYPE html><html lang="vi"><head><title>Nội dung không còn khả dụng. · WhatToCook</title></head>' +
      '<body><main><h1>Nội dung không còn khả dụng.</h1></main>' +
      '<script>(self.__next_f=self.__next_f||[]).push([0])</body></html>';
    const unclosedResult = normalize404Response({
      status: 404,
      headers: BASE_HEADERS,
      html: unclosedHtml,
      postId: 42,
    });
    expect(unclosedResult.staticHtml).toContain('<script>');
    expect(compare404Responses(unclosedResult, missing).equal).toBe(false);
  });
});
