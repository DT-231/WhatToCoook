import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { getMessages } from '@/lib/i18n';

vi.mock('next/navigation', () => ({
  usePathname: () => '/vi',
  useRouter: () => ({ push: vi.fn() }),
}));

import { Footer } from './Footer';
import { Header } from './Header';

describe('Header and Footer UI01 omission of unimplemented entry points (VI/EN)', () => {
  it.each(['vi', 'en'] as const)(
    'renders only real navigation and omits unimplemented discover/member/community/policy items in %s',
    (locale) => {
      const m = getMessages(locale);
      const headerHtml = renderToStaticMarkup(createElement(Header, { locale, m }));
      const footerHtml = renderToStaticMarkup(createElement(Footer, { locale, m }));

      expect(headerHtml).toContain(`href="/${locale}"`);
      expect(headerHtml).toContain(`✓ ${m.nav.findRecipes}`);
      expect(headerHtml).toContain('data-locale-switch');
      expect(headerHtml).not.toContain('aria-disabled');
      expect(headerHtml).not.toContain('disabled=');
      expect(headerHtml).not.toContain('/admin');
      expect(headerHtml).not.toMatch(/Khám phá|Discover|Đăng nhập|Sign in/i);

      expect(footerHtml).toContain(`href="/${locale}"`);
      expect(footerHtml).toContain(m.app.footerRecipesHeading);
      expect(footerHtml).toContain(m.app.footerFindRecipes);
      expect(footerHtml).toContain(m.app.footerLegal);
      expect(footerHtml).toContain('data-locale-switch');
      expect(footerHtml).not.toContain('aria-disabled');
      expect(footerHtml).not.toContain('disabled=');
      expect(footerHtml).not.toContain('/admin');
      expect(footerHtml).not.toMatch(
        /Khám phá|Discover|CỘNG ĐỒNG|COMMUNITY|THÔNG TIN|INFORMATION|Đăng nhập|Sign in|Đăng ký|Sign up|Góp ý|Feedback|Chính sách|Content policy|Điều khoản|Terms|Quyền riêng tư|Privacy/i,
      );
    },
  );

  it.each(['vi', 'en'] as const)(
    'renders only published policy links in Footer for %s without dead links or third policy',
    (locale) => {
      const m = getMessages(locale);

      const onlyTermsHtml = renderToStaticMarkup(
        createElement(Footer, {
          locale,
          m,
          publishedPolicies: [
            {
              type: 'terms',
              title: 'Điều khoản test',
              versionNumber: 1,
              effectiveFrom: '2026-12-21T00:00:00Z',
            },
          ],
        }),
      );
      expect(onlyTermsHtml).toContain(m.app.footerInfoHeading);
      expect(onlyTermsHtml).toContain(`href="/${locale}/policies/terms"`);
      expect(onlyTermsHtml).toContain(m.app.footerTerms);
      expect(onlyTermsHtml).not.toContain(`policies/privacy`);
      expect(onlyTermsHtml).not.toMatch(/Chính sách nội dung|Content policy/i);

      const bothHtml = renderToStaticMarkup(
        createElement(Footer, {
          locale,
          m,
          publishedPolicies: [
            {
              type: 'terms',
              title: 'Điều khoản test',
              versionNumber: 1,
              effectiveFrom: '2026-12-21T00:00:00Z',
            },
            {
              type: 'privacy',
              title: 'Quyền riêng tư test',
              versionNumber: 1,
              effectiveFrom: '2026-12-21T00:00:00Z',
            },
          ],
        }),
      );
      expect(bothHtml).toContain(`href="/${locale}/policies/terms"`);
      expect(bothHtml).toContain(`href="/${locale}/policies/privacy"`);
      expect(bothHtml).not.toMatch(/Chính sách nội dung|Content policy/i);
    },
  );
});
