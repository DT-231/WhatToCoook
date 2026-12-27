import { afterEach, expect, it, vi } from 'vitest';
import { sharePostUrl } from './share';
afterEach(() => vi.unstubAllGlobals());
it('prefers native share and treats cancellation silently', async () => {
  const writeText = vi.fn();
  const share = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('navigator', { share, clipboard: { writeText } });
  expect(await sharePostUrl('https://site.test/vi/posts/1')).toBe('shared');
  expect(share).toHaveBeenCalledWith({ url: 'https://site.test/vi/posts/1' });
  share.mockRejectedValue(new DOMException('cancel', 'AbortError'));
  expect(await sharePostUrl('url')).toBe('cancelled');
  expect(writeText).not.toHaveBeenCalled();
});
it('copies after share errors or without share, falls back without false success', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('navigator', { share: vi.fn().mockRejectedValue(new Error()), clipboard: { writeText } });
  expect(await sharePostUrl('url')).toBe('copied');
  expect(writeText).toHaveBeenCalledWith('url');
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  expect(await sharePostUrl('url')).toBe('copied');
  writeText.mockRejectedValue(new Error());
  expect(await sharePostUrl('url')).toBe('manual');
  vi.stubGlobal('navigator', {});
  expect(await sharePostUrl('url')).toBe('manual');
});
