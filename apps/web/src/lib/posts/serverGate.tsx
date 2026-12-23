import { redirect } from 'next/navigation';
import { ErrorPageTemplate } from '@/components/ui/ErrorPageTemplate';
import { apiGet } from '@/lib/api/client';
import type { Locale, Messages } from '@/lib/i18n';
import type { PublicCatalog } from '@/lib/kitchen/catalog';
import { getServerMemberSession, type ServerMemberSession } from '@/lib/member/serverAuth';
import type { MemberProfile } from '@/lib/member/types';
import { isValidPublicCatalog } from '@/lib/results/match';

export async function requireMemberOrRedirect(
  locale: Locale,
  nextPath: string,
): Promise<
  | { kind: 'ok'; member: MemberProfile }
  | { kind: 'forbidden' }
  | { kind: 'error' }
> {
  const session: ServerMemberSession = await getServerMemberSession();
  if (session.status === 'unauthenticated') {
    const params = new URLSearchParams({ next: nextPath });
    if (session.hadSessionCookie) params.set('expired', '1');
    redirect(`/${locale}/login?${params.toString()}`);
  }
  if (session.status === 'forbidden') return { kind: 'forbidden' };
  if (session.status === 'error') return { kind: 'error' };
  return { kind: 'ok', member: session.member };
}

export function MemberGateFallback({
  kind,
  locale,
  m,
  retryHref,
}: {
  kind: 'forbidden' | 'error';
  locale: Locale;
  m: Messages;
  retryHref: string;
}) {
  if (kind === 'forbidden') {
    return (
      <ErrorPageTemplate
        symbol="!"
        errorKind="403"
        title={m.member.account.forbiddenTitle}
        description={m.member.account.forbiddenDescription}
        primaryLink={{ href: `/${locale}/login`, label: m.member.common.goSignIn }}
        secondaryLink={{ href: `/${locale}`, label: m.member.common.goHome }}
      />
    );
  }
  return (
    <ErrorPageTemplate
      symbol="!"
      errorKind="temporary"
      title={m.errors.temporaryTitle}
      description={m.msg.m03}
      primaryLink={{ href: retryHref, label: m.common.retry }}
      secondaryLink={{ href: `/${locale}`, label: m.member.common.goHome }}
    />
  );
}

export async function loadPublicCatalogSafe(): Promise<PublicCatalog | null> {
  try {
    const catalog = await apiGet<PublicCatalog>('/api/public/catalog');
    return isValidPublicCatalog(catalog) ? catalog : null;
  } catch {
    return null;
  }
}
