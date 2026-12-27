'use client';

import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { sharePostUrl } from '@/lib/posts/share';
import type { Messages } from '@/lib/i18n';

export function ShareButton({ url, m }: { url: string; m: Messages }) {
  const [pending, setPending] = useState(false);
  const [copied, setCopied] = useState(false);
  const [fallback, setFallback] = useState(false);
  const guard = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const text = m.posts.share;

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 3000);
    return () => clearTimeout(timer);
  }, [copied]);
  useEffect(() => {
    if (fallback) {
      input.current?.focus();
      input.current?.select();
    }
  }, [fallback]);

  async function share() {
    if (guard.current) return;
    guard.current = true;
    setPending(true);
    setCopied(false);
    setFallback(false);
    try {
      const result = await sharePostUrl(url);
      setCopied(result === 'copied');
      setFallback(result === 'manual');
    } finally {
      guard.current = false;
      setPending(false);
    }
  }

  return (
    <div className="flex min-w-0 flex-col items-start gap-3">
      <Button variant="secondary" aria-disabled={pending} onClick={() => void share()}>{text.label}</Button>
      <span role="status" className="flex min-h-11 items-center">{copied ? text.copied : ''}</span>
      {fallback && <label className="flex w-full min-w-0 flex-col gap-2 font-body">
        {text.manual}
        <input ref={input} aria-label={text.urlLabel} readOnly value={url} className="min-h-11 w-full min-w-0 rounded-nb border-3 border-ink bg-white px-3 text-ink" />
      </label>}
    </div>
  );
}
