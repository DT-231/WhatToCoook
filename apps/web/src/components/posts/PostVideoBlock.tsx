'use client';

import { useState } from 'react';
import { formatMessage, type Messages } from '@/lib/i18n';
import type { PostVideoDto } from '@/lib/posts/types';
import { buildPostVideoEmbedUrl, isValidPostVideoDto } from '@/lib/posts/validation';

const IFRAME_SANDBOX = ['allow-scripts', 'allow-same-origin', 'allow-presentation'].join(' ');
const IFRAME_ALLOW = ['encrypted-media', 'picture-in-picture'].join('; ');

export function PostVideoBlock({
  video,
  m,
}: {
  video: PostVideoDto | null | undefined;
  m: Messages;
}) {
  const [loaded, setLoaded] = useState(false);
  const [unavailable, setUnavailable] = useState(false);

  if (!video || !isValidPostVideoDto(video)) {
    return null;
  }

  const pd = m.posts.detail;
  const providerLabel =
    video.provider === 'youtube' ? pd.videoProviderYoutube : pd.videoProviderTiktok;
  const embedUrl = buildPostVideoEmbedUrl(video);
  const safeSourceUrl = video.sourceUrl;

  if (unavailable || !video.embeddable || !embedUrl) {
    const isShortLink = !video.embeddable && video.provider === 'tiktok';
    return (
      <section
        aria-label={pd.videoTag}
        data-testid="post-video-fallback"
        data-video-provider={video.provider}
        data-video-embeddable="false"
        className="flex w-full max-w-[640px] flex-col overflow-hidden rounded-nb border-3 border-black bg-white shadow-nb-lg"
      >
        <div className="flex min-h-[160px] flex-col items-center justify-center gap-3 border-b-3 border-black bg-disabled-bg px-4 py-6 text-center">
          <span className="inline-flex size-12 items-center justify-center rounded-nb border-3 border-black bg-white font-mono text-lg font-bold text-black shadow-nb-sm">
            {isShortLink ? '↗' : '!'}
          </span>
          <a
            href={safeSourceUrl}
            target="_blank"
            rel="noopener noreferrer nofollow"
            referrerPolicy="no-referrer"
            data-testid="post-video-open-source"
            className="inline-flex min-h-11 items-center justify-center rounded-nb border-3 border-black bg-yellow px-4 py-2 font-mono text-[13px] font-bold text-black no-underline shadow-nb-sm hover:bg-paper"
          >
            {pd.videoOpenOriginal}
          </a>
        </div>

        <div className="flex flex-col gap-1.5 px-4 py-3.5">
          <span className="font-mono text-xs font-bold tracking-[0.04em] text-ink-muted uppercase">
            {pd.videoTag} · {providerLabel}
          </span>
          <p className="!m-0 font-display text-lg leading-snug font-bold text-black">
            {isShortLink ? pd.videoShortLinkTitle : m.msg.m07}
          </p>
          <p className="!m-0 font-body text-[13px] leading-normal text-ink-muted">
            {isShortLink ? pd.videoShortLinkHint : pd.videoFallbackHint}
          </p>
        </div>
      </section>
    );
  }

  return (
    <section
      aria-label={pd.videoTag}
      data-testid="post-video-card"
      data-video-provider={video.provider}
      data-video-embeddable="true"
      className="flex w-full max-w-[640px] flex-col overflow-hidden rounded-nb border-3 border-black bg-white shadow-nb-lg"
    >
      {loaded ? (
        <div className="relative aspect-video w-full border-b-3 border-black bg-black">
          <iframe
            src={embedUrl}
            title={formatMessage(pd.videoIframeTitle, { provider: providerLabel })}
            sandbox={IFRAME_SANDBOX}
            referrerPolicy="no-referrer"
            loading="lazy"
            allow={IFRAME_ALLOW}
            allowFullScreen
            onError={() => setUnavailable(true)}
            data-testid="post-video-iframe"
            className="absolute inset-0 size-full border-0"
          />
        </div>
      ) : (
        <div className="relative flex aspect-video w-full items-center justify-center border-b-3 border-black bg-disabled-bg px-4">
          <button
            type="button"
            data-testid="post-video-play-btn"
            onClick={() => setLoaded(true)}
            className="inline-flex min-h-12 cursor-pointer items-center gap-2.5 rounded-nb border-3 border-black bg-yellow px-5 py-3 font-mono text-sm font-bold text-black shadow-nb transition-[transform,box-shadow] duration-(--dur) ease-(--ease) hover:shadow-nb-hover motion-safe:hover:[transform:translate(-2px,-2px)] motion-reduce:transition-none"
          >
            <span aria-hidden="true" className="text-base leading-none">
              ▶
            </span>
            <span>{formatMessage(pd.videoPlayAria, { provider: providerLabel })}</span>
          </button>
        </div>
      )}

      <div className="flex flex-col gap-2 px-4 py-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-mono text-xs font-bold tracking-[0.04em] text-ink-muted uppercase">
            {pd.videoTag} · {providerLabel}
          </span>
          <div className="flex flex-wrap items-center gap-3">
            {loaded && (
              <button
                type="button"
                data-testid="post-video-unavailable-btn"
                onClick={() => setUnavailable(true)}
                className="inline-flex min-h-11 cursor-pointer items-center font-mono text-xs font-bold text-ink underline hover:text-black"
              >
                {pd.videoCannotPlayAction}
              </button>
            )}
            <a
              href={safeSourceUrl}
              target="_blank"
              rel="noopener noreferrer nofollow"
              referrerPolicy="no-referrer"
              data-testid="post-video-open-source"
              className="inline-flex min-h-11 items-center font-mono text-xs font-bold text-black underline hover:bg-yellow"
            >
              {pd.videoOpenOriginal}
            </a>
          </div>
        </div>
        <p className="!m-0 font-body text-[13px] leading-normal text-ink-muted">
          {pd.videoProvidedByAuthor}
        </p>
      </div>
    </section>
  );
}
