import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { MemberSessionProvider } from '@/components/member/MemberSessionProvider';
import { getMessages } from '@/lib/i18n';
import { ReportButton } from './ReportButton';
vi.mock('next/navigation', () => ({ usePathname: () => '/vi/posts/1' }));
describe('report dialog initial states', () => {
  it('keeps the guest dialog closed until an explicit click', () => {
    const html = renderToStaticMarkup(<ReportButton type="post" id={1} locale="vi" m={getMessages('vi')} />);
    expect(html).toContain('Báo cáo');
    expect(html).not.toContain('role="dialog"');
    expect(html).not.toContain('href=');
  });
  it('renders no report control for an author or unverified member ownership', () => {
    expect(renderToStaticMarkup(<ReportButton type="comment" id={1} locale="vi" m={getMessages('vi')} mine />)).toBe('');
    expect(renderToStaticMarkup(<MemberSessionProvider initialMember={{ email: 'reader@example.test', displayName: 'Reader' }}><ReportButton type="post" id={1} locale="vi" m={getMessages('vi')} /></MemberSessionProvider>)).toBe('');
  });
});
