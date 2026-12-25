import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { MemberSessionProvider } from '@/components/member/MemberSessionProvider';
import { getMessages } from '@/lib/i18n';

let mockPathname = '/vi';
vi.mock('next/navigation', () => ({
  usePathname: () => mockPathname,
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

import { Footer } from './Footer';
import { Header } from './Header';

describe('Header and Footer member entrypoints and omission of unimplemented items (VI/EN)', () => {
  it.each(['vi', 'en'] as const)(
    'renders guest navigation with real member entrypoints and omits unimplemented community/discover/policy items in %s',
    (locale) => {
      mockPathname = `/${locale}`;
      const m = getMessages(locale);
      const headerHtml = renderToStaticMarkup(createElement(Header, { locale, m }));
      const footerHtml = renderToStaticMarkup(createElement(Footer, { locale, m }));

      expect(headerHtml).toContain(`href="/${locale}"`);
      expect(headerHtml).toContain(`✓ ${m.nav.findRecipes}`);
      expect(headerHtml).toContain(`href="/${locale}/community"`);
      expect(headerHtml).toContain(m.nav.community);
      expect(headerHtml).toContain(`href="/${locale}/my-posts"`);
      expect(headerHtml).toContain(`href="/${locale}/posts/new"`);
      expect(headerHtml).toContain(`href="/${locale}/login"`);
      expect(headerHtml).toContain(m.nav.signIn);
      expect(headerHtml).toContain('data-locale-switch');
      expect(headerHtml).not.toContain('aria-disabled');
      expect(headerHtml).not.toContain('disabled=');
      expect(headerHtml).not.toContain('/admin');
      expect(headerHtml).not.toMatch(/Thông báo|Notifications|Đăng công thức/i);

      expect(footerHtml).toContain(`href="/${locale}"`);
      expect(footerHtml).toContain(m.app.footerRecipesHeading);
      expect(footerHtml).toContain(m.app.footerFindRecipes);
      expect(footerHtml).toContain(m.app.footerCommunityHeading);
      expect(footerHtml).toContain(`href="/${locale}/community"`);
      expect(footerHtml).toContain(m.app.footerCommunityFeed);
      expect(footerHtml).toContain(`href="/${locale}/my-posts"`);
      expect(footerHtml).toContain(`href="/${locale}/posts/new"`);
      expect(footerHtml).toContain(m.app.footerAccountHeading);
      expect(footerHtml).toContain(`href="/${locale}/login"`);
      expect(footerHtml).toContain(`href="/${locale}/register"`);
      expect(footerHtml).toContain(m.app.footerLegal);
      expect(footerHtml).toContain('data-locale-switch');
      expect(footerHtml).not.toContain('aria-disabled');
      expect(footerHtml).not.toContain('disabled=');
      expect(footerHtml).not.toContain('/admin');
      expect(footerHtml).not.toMatch(
        /Góp ý|Feedback|Chính sách|Content policy|Điều khoản|Terms|Quyền riêng tư|Privacy|Đăng công thức/i,
      );
    },
  );

  it.each(['vi', 'en'] as const)(
    'renders authenticated owner account state in Header and Footer without exposing email in %s',
    (locale) => {
      mockPathname = `/${locale}`;
      const m = getMessages(locale);
      const owner = { email: 'private-owner@example.test', displayName: 'Linh Kitchen' };

      const headerHtml = renderToStaticMarkup(
        createElement(
          MemberSessionProvider,
          { initialMember: owner },
          createElement(Header, { locale, m }),
        ),
      );
      const footerHtml = renderToStaticMarkup(
        createElement(
          MemberSessionProvider,
          { initialMember: owner },
          createElement(Footer, { locale, m }),
        ),
      );

      expect(headerHtml).toContain(`href="/${locale}/account"`);
      expect(headerHtml).toContain('Linh Kitchen');
      expect(headerHtml).not.toContain('private-owner@example.test');
      expect(headerHtml).not.toContain(`href="/${locale}/login"`);

      expect(footerHtml).toContain(`href="/${locale}/account"`);
      expect(footerHtml).toContain(m.nav.account);
      expect(footerHtml).not.toContain('private-owner@example.test');
      expect(footerHtml).not.toContain(`href="/${locale}/login"`);
      expect(footerHtml).not.toContain(`href="/${locale}/register"`);
    },
  );

  it.each(['vi', 'en'] as const)(
    'renders only published policy links in Footer for %s without dead links or third policy',
    (locale) => {
      mockPathname = `/${locale}`;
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
      expect(onlyTermsHtml).not.toContain('policies/privacy');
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
