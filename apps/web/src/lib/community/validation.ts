import type { Locale } from '@/lib/i18n';
import { isPostStatus, isPostVisibility } from '@/lib/posts/validation';
import type {
  FeedAuthorDto,
  FeedPageResponse,
  FeedRecipeDto,
  FeedVideoDto,
  MemberFeedItemDto,
  MemberRelationDto,
  PublicFeedItemDto,
  PublicMemberProfileDto,
} from './types';

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isPositiveSafeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

export function isValidFeedAuthorDto(raw: unknown): raw is FeedAuthorDto {
  if (!isRecord(raw)) return false;
  return isPositiveSafeInt(raw.id) && typeof raw.displayName === 'string';
}

export function isValidFeedRecipeDto(raw: unknown): raw is FeedRecipeDto {
  if (!isRecord(raw)) return false;
  if (typeof raw.id !== 'string' || raw.id.length === 0) return false;
  if (typeof raw.title !== 'string') return false;
  if (!isRecord(raw.cuisine)) return false;
  if (typeof raw.cuisine.id !== 'string' || !isRecord(raw.cuisine.name)) return false;
  return typeof raw.cuisine.name.vi === 'string' && typeof raw.cuisine.name.en === 'string';
}

export function isValidFeedVideoDto(raw: unknown): raw is FeedVideoDto {
  if (!isRecord(raw)) return false;
  return raw.provider === 'youtube' || raw.provider === 'tiktok';
}

export function isValidPublicFeedItemDto(raw: unknown): raw is PublicFeedItemDto {
  if (!isRecord(raw)) return false;
  if (!isPositiveSafeInt(raw.postId)) return false;
  if (!isValidFeedAuthorDto(raw.author)) return false;
  if (typeof raw.excerpt !== 'string') return false;
  if (typeof raw.createdAt !== 'string') return false;
  if (typeof raw.hasRecipe !== 'boolean') return false;
  if (raw.recipe !== null && !isValidFeedRecipeDto(raw.recipe)) return false;
  if (raw.video !== null && !isValidFeedVideoDto(raw.video)) return false;
  return true;
}

export function isValidMemberFeedItemDto(raw: unknown): raw is MemberFeedItemDto {
  if (!isRecord(raw)) return false;
  if (!isPositiveSafeInt(raw.postId)) return false;
  if (!isValidFeedAuthorDto(raw.author)) return false;
  if (raw.excerpt !== null && typeof raw.excerpt !== 'string') return false;
  if (!isPostVisibility(raw.visibility)) return false;
  if (!isPostStatus(raw.status)) return false;
  if (raw.hiddenNotice !== null && typeof raw.hiddenNotice !== 'string') return false;
  if (typeof raw.createdAt !== 'string') return false;
  if (typeof raw.hasRecipe !== 'boolean') return false;
  if (raw.recipe !== null && !isValidFeedRecipeDto(raw.recipe)) return false;
  if (raw.video !== null && !isValidFeedVideoDto(raw.video)) return false;
  return true;
}

export function isValidFeedPageResponse<T>(
  raw: unknown,
  itemGuard: (item: unknown) => item is T,
): raw is FeedPageResponse<T> {
  if (!isRecord(raw)) return false;
  if (!Array.isArray(raw.items) || typeof raw.hasMore !== 'boolean') return false;
  if (raw.nextCursor !== null && typeof raw.nextCursor !== 'string') return false;
  return raw.items.every((item) => itemGuard(item));
}

export function isValidPublicMemberProfileDto(raw: unknown): raw is PublicMemberProfileDto {
  if (!isRecord(raw)) return false;
  if (!isPositiveSafeInt(raw.id)) return false;
  if (typeof raw.displayName !== 'string' || raw.displayName.length === 0) return false;
  return (
    typeof raw.publicPostCount === 'number' &&
    Number.isSafeInteger(raw.publicPostCount) &&
    raw.publicPostCount >= 0
  );
}

export function isValidMemberRelationDto(raw: unknown): raw is MemberRelationDto {
  if (!isRecord(raw)) return false;
  return (
    typeof raw.following === 'boolean' &&
    typeof raw.followedBy === 'boolean' &&
    typeof raw.mutual === 'boolean' &&
    typeof raw.self === 'boolean'
  );
}

export function mergeDeduplicatedFeedItems<T extends { postId: number }>(
  existing: readonly T[],
  incoming: readonly T[],
): T[] {
  const seen = new Set(existing.map((item) => item.postId));
  const merged = [...existing];
  for (const item of incoming) {
    if (!seen.has(item.postId)) {
      seen.add(item.postId);
      merged.push(item);
    }
  }
  return merged;
}

/**
 * Định dạng thời gian cố định theo múi giờ Asia/Ho_Chi_Minh để SSR và client hydration luôn khớp 100%.
 */
export function formatFeedTimestamp(iso: string, locale: Locale): string {
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return iso;
  try {
    return new Intl.DateTimeFormat(locale === 'vi' ? 'vi-VN' : 'en-US', {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: 'Asia/Ho_Chi_Minh',
    }).format(new Date(ts));
  } catch {
    return iso;
  }
}

export function isComment(raw: unknown): raw is import('./types').CommentDto {
  return isRecord(raw) && isPositiveSafeInt(raw.id) && isValidFeedAuthorDto(raw.author) && typeof raw.body === 'string' && typeof raw.createdAt === 'string' && Number.isFinite(Date.parse(raw.createdAt)) && typeof raw.updatedAt === 'string' && Number.isFinite(Date.parse(raw.updatedAt)) && (raw.editedAt === null || typeof raw.editedAt === 'string') && (raw.mine === undefined || typeof raw.mine === 'boolean');
}
export function isCommentPage(raw: unknown): raw is import('./types').CommentPage {
  return isRecord(raw) && Number.isSafeInteger(raw.total) && Number(raw.total) >= 0 && typeof raw.syncToken === 'string' && isValidFeedPageResponse(raw, isComment);
}
export function isCommentChanges(raw: unknown): raw is import('./types').CommentChanges {
  return isRecord(raw) && Array.isArray(raw.changes) && raw.changes.every(c => isComment(c) || (isRecord(c) && isPositiveSafeInt(c.id) && c.status === 'removed')) && typeof raw.syncToken === 'string' && typeof raw.resync === 'boolean' && isRecord(raw.typing) && Number.isSafeInteger(raw.typing.count) && Number(raw.typing.count) >= 0 && Array.isArray(raw.typing.names) && raw.typing.names.every(n => typeof n === 'string');
}
export function commentLength(body: string) { return Array.from(body).length; }
export function validCommentBody(body: string) { return body.trim().length > 0 && commentLength(body) <= 1000; }
export function mergeComments(existing: readonly import('./types').CommentDto[], incoming: readonly import('./types').CommentDto[], removed?: ReadonlySet<number>) {
  const map = new Map(existing.map(c => [c.id, c]));
  for (const c of incoming) if (!map.has(c.id) || Date.parse(c.updatedAt) >= Date.parse(map.get(c.id)!.updatedAt)) map.set(c.id, c);
  return [...map.values()].filter(c => !removed?.has(c.id)).sort((a,b) => Date.parse(a.createdAt)-Date.parse(b.createdAt) || a.id-b.id);
}
