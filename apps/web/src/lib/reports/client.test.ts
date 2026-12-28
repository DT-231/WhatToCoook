import { describe, expect, it } from 'vitest';
import { validNote, noteLength, isReportPage, isReportDetail } from './client';
describe('report boundaries', () => {
  it('counts code points and rejects unsafe notes without stripping text', () => {
    expect(noteLength('😀')).toBe(1);
    expect(validNote('😀'.repeat(500), true)).toBe(true);
    expect(validNote('😀'.repeat(501))).toBe(false);
    expect(validNote(' ', true)).toBe(false);
    expect(validNote('<script>')).toBe(false);
    expect(validNote('\u0000')).toBe(false);
  });
  it('rejects malformed responses and missing cursors', () => {
    expect(isReportPage({items: [], nextCursor: null, hasMore: false})).toBe(true);
    expect(isReportPage({items: [], nextCursor: null, hasMore: true})).toBe(false);
    expect(isReportPage({items: [{}], nextCursor: null, hasMore: false})).toBe(false);
    expect(isReportDetail({})).toBe(false);
  });
});
