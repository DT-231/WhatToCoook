import { ApiError, apiGet } from '@/lib/api/client';
import { isPositivePostId } from '@/lib/posts/validation';
import type {
  FeedPageResponse,
  PublicFeedItemDto,
  PublicMemberProfileDto,
} from './types';
import {
  isValidFeedPageResponse,
  isValidPublicFeedItemDto,
  isValidPublicMemberProfileDto,
} from './validation';

export type PublicFeedLoadResult =
  | { kind: 'ok'; page: FeedPageResponse<PublicFeedItemDto> }
  | { kind: 'error' };

export type PublicMemberProfileLookupResult =
  | { kind: 'ok'; profile: PublicMemberProfileDto }
  | { kind: 'not_found' };

export async function loadPublicFeedFirstPage(size?: number): Promise<PublicFeedLoadResult> {
  const qs = size !== undefined ? `?size=${encodeURIComponent(String(size))}` : '';
  try {
    const data = await apiGet<unknown>(`/api/public/feed${qs}`);
    if (!isValidFeedPageResponse(data, isValidPublicFeedItemDto)) {
      return { kind: 'error' };
    }
    return { kind: 'ok', page: data };
  } catch {
    return { kind: 'error' };
  }
}

export async function loadPublicMemberProfileResult(
  id: string,
): Promise<PublicMemberProfileLookupResult> {
  if (!isPositivePostId(id)) {
    return { kind: 'not_found' };
  }
  try {
    const data = await apiGet<unknown>(`/api/public/members/${encodeURIComponent(id)}`);
    if (!isValidPublicMemberProfileDto(data)) {
      throw new Error('INVALID_PUBLIC_MEMBER_PROFILE_PAYLOAD');
    }
    return { kind: 'ok', profile: data };
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) {
      return { kind: 'not_found' };
    }
    throw err;
  }
}

export async function loadPublicMemberPostsFirstPage(
  id: string,
  size?: number,
): Promise<FeedPageResponse<PublicFeedItemDto> | null> {
  if (!isPositivePostId(id)) {
    return null;
  }
  const qs = size !== undefined ? `?size=${encodeURIComponent(String(size))}` : '';
  try {
    const data = await apiGet<unknown>(
      `/api/public/members/${encodeURIComponent(id)}/posts${qs}`,
    );
    if (!isValidFeedPageResponse(data, isValidPublicFeedItemDto)) {
      throw new Error('INVALID_PUBLIC_MEMBER_POSTS_PAYLOAD');
    }
    return data;
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) {
      return null;
    }
    throw err;
  }
}

export async function loadPublicComments(postId: number): Promise<import('./types').CommentPage | null> {
  try {
    const data = await apiGet<unknown>(`/api/public/posts/${postId}/comments`);
    const { isCommentPage } = await import('./validation');
    return isCommentPage(data) ? data : null;
  } catch { return null; }
}
