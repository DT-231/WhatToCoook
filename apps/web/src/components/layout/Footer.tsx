'use client';

import Link from 'next/link';
import { useMemberSession } from '@/components/member/MemberSessionProvider';
import type { Locale, Messages } from '@/lib/i18n';
import type { PublicPolicySummary } from '@/lib/policy/types';
import { LocaleSwitch } from './LocaleSwitch';

export function Footer({
  locale,
  m,
  publishedPolicies = [],
}: {
  locale: Locale;
  m: Messages;
  publishedPolicies?: readonly PublicPolicySummary[];
}) {
  const { member } = useMemberSession();
  const policyLinks = publishedPolicies
    .filter((item) => item.type === 'terms' || item.type === 'privacy')
    .map((item) => ({
      type: item.type,
      label: item.type === 'terms' ? m.app.footerTerms : m.app.footerPrivacy,
    }));

  return (
    <footer className="border-t-3 border-black bg-paper">
      <div className="mx-auto flex max-w-[1280px] flex-col gap-7 px-4 py-7 lg:flex-row lg:justify-between lg:gap-16 lg:px-8 lg:py-10">
        <div className="flex flex-col items-start gap-3.5 lg:w-[300px] lg:shrink-0">
          <Link
            href={`/${locale}`}
            className="inline-flex min-h-11 items-center rounded-nb border-3 border-black bg-orange px-4 py-2 font-body text-[22px] leading-[28px] font-bold whitespace-nowrap text-ink no-underline shadow-nb"
          >
            {m.app.logoBadge}
          </Link>
          <p className="m-0 font-body text-base leading-6 text-black">{m.app.tagline}</p>
          <LocaleSwitch
            locale={locale}
            label={m.nav.language}
            buttonText={m.nav.localeSwitchLabel}
            ariaLabel={m.nav.localeSwitchAria}
          />
        </div>

        <div className="flex flex-wrap gap-8 sm:gap-16">
          <div className="flex flex-col items-start gap-1">
            <p className="m-0 font-mono text-xs leading-[18px] font-bold text-ink-muted uppercase">
              {m.app.footerRecipesHeading}
            </p>
            <Link
              href={`/${locale}`}
              className="inline-flex min-h-11 items-center py-2.5 font-body text-[15px] leading-[22px] text-black no-underline hover:underline"
            >
              {m.app.footerFindRecipes}
            </Link>
          </div>

          <div className="flex flex-col items-start gap-1">
            <p className="m-0 font-mono text-xs leading-[18px] font-bold text-ink-muted uppercase">
              {m.app.footerCommunityHeading}
            </p>
            <Link
              href={`/${locale}/community`}
              data-testid="footer-community"
              className="inline-flex min-h-11 items-center py-2.5 font-body text-[15px] leading-[22px] text-black no-underline hover:underline"
            >
              {m.app.footerCommunityFeed}
            </Link>
            <Link
              href={`/${locale}/my-posts`}
              className="inline-flex min-h-11 items-center py-2.5 font-body text-[15px] leading-[22px] text-black no-underline hover:underline"
            >
              {m.app.footerMyPosts}
            </Link>
            <Link
              href={`/${locale}/posts/new`}
              className="inline-flex min-h-11 items-center py-2.5 font-body text-[15px] leading-[22px] text-black no-underline hover:underline"
            >
              {m.app.footerCreatePost}
            </Link>
          </div>

          <div className="flex flex-col items-start gap-1">
            <p className="m-0 font-mono text-xs leading-[18px] font-bold text-ink-muted uppercase">
              {m.app.footerAccountHeading}
            </p>
            {member ? (
              <Link
                href={`/${locale}/account`}
                className="inline-flex min-h-11 items-center py-2.5 font-body text-[15px] leading-[22px] text-black no-underline hover:underline"
              >
                {m.nav.account}
              </Link>
            ) : (
              <>
                <Link
                  href={`/${locale}/login`}
                  className="inline-flex min-h-11 items-center py-2.5 font-body text-[15px] leading-[22px] text-black no-underline hover:underline"
                >
                  {m.nav.signIn}
                </Link>
                <Link
                  href={`/${locale}/register`}
                  className="inline-flex min-h-11 items-center py-2.5 font-body text-[15px] leading-[22px] text-black no-underline hover:underline"
                >
                  {m.nav.signUp}
                </Link>
              </>
            )}
          </div>

          {policyLinks.length > 0 && (
            <div className="flex flex-col items-start gap-1">
              <p className="m-0 font-mono text-xs leading-[18px] font-bold text-ink-muted uppercase">
                {m.app.footerInfoHeading}
              </p>
              {policyLinks.map((item) => (
                <Link
                  key={item.type}
                  href={`/${locale}/policies/${item.type}`}
                  className="inline-flex min-h-11 items-center py-2.5 font-body text-[15px] leading-[22px] text-black no-underline hover:underline"
                >
                  {item.label}
                </Link>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="border-t-3 border-black bg-white">
        <div className="mx-auto flex max-w-[1280px] flex-col gap-1.5 px-4 py-4 font-mono text-[13px] leading-5 font-medium md:flex-row md:items-center md:justify-between md:gap-6 md:px-8">
          <p className="m-0 text-black">{m.app.footerLegal}</p>
          <p className="m-0 text-ink-muted">{m.app.footerNoAccount}</p>
        </div>
      </div>
    </footer>
  );
}
