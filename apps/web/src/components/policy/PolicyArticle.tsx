import Link from 'next/link';
import { Fragment } from 'react';
import { formatMessage, getMessages, type Locale } from '@/lib/i18n';
import { extractPolicyToc, parsePolicyMarkdown, type PolicyInlineRun } from '@/lib/policy/markdown';
import { formatPolicyDate, type PolicyType, type PublicPolicySummary } from '@/lib/policy/types';

function renderInlineRuns(runs: readonly PolicyInlineRun[]) {
  return runs.map((run, idx) =>
    run.type === 'link' ? (
      <a
        key={idx}
        href={run.href}
        target="_blank"
        rel="noopener noreferrer nofollow"
        className="font-bold text-ink underline decoration-2 underline-offset-4 hover:bg-yellow"
      >
        {run.label}
      </a>
    ) : (
      <Fragment key={idx}>{run.text}</Fragment>
    ),
  );
}

export function PolicyMarkdownContent({ bodyMarkdown }: { bodyMarkdown: string }) {
  const blocks = parsePolicyMarkdown(bodyMarkdown);

  return (
    <div lang="vi" data-policy-body="true" className="flex min-w-0 flex-1 flex-col gap-6">
      {blocks.map((block, idx) => {
        if (block.type === 'heading') {
          const HeadingTag = block.level === 2 ? 'h2' : 'h3';
          const headingClass =
            block.level === 2
              ? 'm-0 scroll-mt-6 font-display text-[22px] leading-[28px] font-bold break-words text-black lg:text-[24px] lg:leading-[30px]'
              : 'm-0 scroll-mt-6 font-display text-[19px] leading-[26px] font-bold break-words text-black';
          return (
            <HeadingTag key={block.id} id={block.id} className={headingClass}>
              {renderInlineRuns(block.runs)}
            </HeadingTag>
          );
        }

        if (block.type === 'list') {
          const ListTag = block.ordered ? 'ol' : 'ul';
          const listClass = block.ordered
            ? 'm-0 flex max-w-[65ch] list-decimal flex-col gap-2 pl-6 font-body text-[17px] leading-[28px] break-words text-black'
            : 'm-0 flex max-w-[65ch] list-disc flex-col gap-2 pl-6 font-body text-[17px] leading-[28px] break-words text-black';
          return (
            <ListTag key={idx} className={listClass}>
              {block.items.map((itemRuns, itemIdx) => (
                <li key={itemIdx}>{renderInlineRuns(itemRuns)}</li>
              ))}
            </ListTag>
          );
        }

        return (
          <p
            key={idx}
            className="m-0 max-w-[65ch] font-body text-[17px] leading-[28px] break-words text-black"
          >
            {renderInlineRuns(block.runs)}
          </p>
        );
      })}
    </div>
  );
}

type PolicyArticleProps = {
  uiLocale: Locale;
  type: PolicyType;
  title: string;
  bodyMarkdown: string;
  versionBadgeText: string;
  effectiveBadgeText: string;
  publishedSiblings?: readonly PublicPolicySummary[];
  extraBadges?: React.ReactNode;
  isPreview?: boolean;
};

export function PolicyArticle({
  uiLocale,
  type,
  title,
  bodyMarkdown,
  versionBadgeText,
  effectiveBadgeText,
  publishedSiblings = [],
  extraBadges,
  isPreview = false,
}: PolicyArticleProps) {
  const m = getMessages(uiLocale);
  const p = m.policies;
  const blocks = parsePolicyMarkdown(bodyMarkdown);
  const toc = extractPolicyToc(blocks);
  const otherPolicies = publishedSiblings.filter((item) => item.type !== type);

  return (
    <article
      lang={uiLocale}
      data-policy-page={type}
      className="mx-auto flex w-full max-w-[1100px] min-w-0 flex-col gap-6"
    >
      {!isPreview && publishedSiblings.length > 0 && (
        <nav
          aria-label={p.switcherLabel}
          className="flex flex-wrap items-start gap-2.5"
        >
          {publishedSiblings.map((item) => {
            const active = item.type === type;
            const label = p.types[item.type];
            if (active) {
              return (
                <span
                  key={item.type}
                  aria-current="page"
                  className="inline-flex min-h-11 items-center justify-center rounded-nb border-3 border-ink bg-yellow px-4 py-2.5 font-body text-sm font-bold text-ink shadow-nb-sm"
                >
                  ✓ {label}
                </span>
              );
            }
            return (
              <Link
                key={item.type}
                href={`/${uiLocale}/policies/${item.type}`}
                className="inline-flex min-h-11 items-center justify-center rounded-nb border-3 border-ink bg-white px-4 py-2.5 font-body text-sm font-bold text-ink no-underline shadow-nb-sm transition-[transform,box-shadow] duration-(--dur) ease-(--ease) hover:bg-yellow hover:shadow-nb motion-safe:hover:[transform:translate(-1px,-1px)]"
              >
                {label}
              </Link>
            );
          })}
        </nav>
      )}

      <header className="flex flex-col gap-2.5">
        <h1
          lang="vi"
          className="m-0 font-display text-[30px] leading-[36px] font-extrabold break-words text-black lg:text-[44px] lg:leading-[52px]"
        >
          {title}
        </h1>

        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center rounded-nb border-2 border-black bg-yellow px-2.5 py-1 font-mono text-xs leading-[18px] font-bold text-black">
            {versionBadgeText}
          </span>
          <span className="inline-flex items-center rounded-nb border-2 border-black bg-white px-2.5 py-1 font-mono text-xs leading-[18px] font-medium text-black">
            {effectiveBadgeText}
          </span>
          {extraBadges}
        </div>

        {uiLocale === 'en' && (
          <p className="m-0 w-fit rounded-nb border-2 border-black bg-white px-3 py-1.5 font-mono text-xs text-ink-muted">
            {p.viOnlyNotice}
          </p>
        )}
      </header>

      <div className="flex flex-col gap-7 lg:flex-row lg:items-start">
        {toc.length > 0 && (
          <nav
            aria-label={p.tocAriaLabel}
            className="flex flex-col gap-1.5 rounded-nb border-3 border-black bg-white p-4 shadow-nb lg:w-[260px] lg:shrink-0"
          >
            <p className="m-0 font-mono text-xs leading-[18px] font-bold text-ink-muted">
              {p.tocHeading}
            </p>
            <ol className="m-0 flex list-none flex-col gap-1 p-0">
              {toc.map((entry, idx) => (
                <li key={entry.id}>
                  <a
                    href={`#${entry.id}`}
                    className="flex min-h-11 items-center gap-2 py-2 text-[15px] leading-[22px] text-black no-underline hover:underline"
                  >
                    {!/^\d+[.)]\s/.test(entry.text) && (
                      <span className="shrink-0 font-mono text-[13px] leading-5 font-bold">
                        {idx + 1}.
                      </span>
                    )}
                    <span lang="vi" className="min-w-0 flex-1 font-body break-words">
                      {entry.text}
                    </span>
                  </a>
                </li>
              ))}
            </ol>
          </nav>
        )}

        <PolicyMarkdownContent bodyMarkdown={bodyMarkdown} />
      </div>

      {!isPreview && otherPolicies.length > 0 && (
        <section
          aria-labelledby="other-policies-heading"
          className="flex flex-col gap-2.5 rounded-nb border-3 border-black bg-white p-5 shadow-nb"
        >
          <h2
            id="other-policies-heading"
            className="m-0 font-display text-xl leading-[26px] font-bold text-black"
          >
            {p.otherPoliciesHeading}
          </h2>
          <div className="flex flex-wrap items-start gap-2">
            {otherPolicies.map((item) => (
              <Link
                key={item.type}
                href={`/${uiLocale}/policies/${item.type}`}
                className="inline-flex min-h-11 items-center justify-center rounded-nb border-2 border-black bg-white px-4 py-2 font-mono text-[13px] leading-5 font-bold text-black no-underline shadow-nb-sm hover:bg-yellow"
              >
                {p.types[item.type]} ·{' '}
                {formatMessage(p.versionBadge, { version: item.versionNumber })} (
                {formatPolicyDate(item.effectiveFrom, uiLocale)})
              </Link>
            ))}
          </div>
        </section>
      )}
    </article>
  );
}
