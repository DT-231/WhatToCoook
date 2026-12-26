import type { PostStatus, PostVideoProvider, PostVisibility } from '@/lib/posts/types';

export type FeedAuthorDto = {
  id: number;
  displayName: string;
};

export type FeedRecipeDto = {
  id: string;
  title: string;
  cuisine: {
    id: string;
    name: { vi: string; en: string };
  };
};

export type FeedVideoDto = {
  provider: PostVideoProvider;
};

export type PublicFeedItemDto = {
  postId: number;
  reactions?: { counts: Record<'like' | 'love' | 'yum' | 'wow', number>; total: number };
  author: FeedAuthorDto;
  excerpt: string;
  createdAt: string;
  hasRecipe: boolean;
  recipe: FeedRecipeDto | null;
  video: FeedVideoDto | null;
};

export type MemberFeedItemDto = {
  postId: number;
  reactions?: { counts: Record<'like' | 'love' | 'yum' | 'wow', number>; total: number };
  author: FeedAuthorDto;
  excerpt: string | null;
  visibility: PostVisibility;
  status: PostStatus;
  hiddenNotice: string | null;
  createdAt: string;
  hasRecipe: boolean;
  recipe: FeedRecipeDto | null;
  video: FeedVideoDto | null;
};

export type FeedPageResponse<T> = {
  items: T[];
  nextCursor: string | null;
  hasMore: boolean;
};

export type PublicMemberProfileDto = {
  id: number;
  displayName: string;
  publicPostCount: number;
};

export type MemberRelationDto = {
  following: boolean;
  followedBy: boolean;
  mutual: boolean;
  self: boolean;
};

export type CommentDto = { id: number; author: FeedAuthorDto; body: string; createdAt: string; updatedAt: string; editedAt: string | null; mine?: boolean };
export type CommentPage = { items: CommentDto[]; nextCursor: string | null; hasMore: boolean; total: number; syncToken: string };
export type CommentChanges = { changes: (CommentDto | { id: number; status: 'removed' })[]; syncToken: string; resync: boolean; typing: { count: number; names: string[] } };
