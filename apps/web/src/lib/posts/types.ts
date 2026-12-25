import type { PublicRecipeDetail } from '@/lib/recipe/detail';

export type PostVisibility = 'public' | 'friends' | 'private';
export type PostStatus = 'published' | 'hidden' | 'deleted';
export type PostVideoProvider = 'youtube' | 'tiktok';

export type PostVideoInput = {
  url: string;
};

export type PostVideoDto = {
  provider: PostVideoProvider;
  videoId: string | null;
  sourceUrl: string;
  embeddable: boolean;
};

export type PostIngredientLineInput = {
  ingredientId: string;
  amountText: string;
  unitId: string | null;
  role: 'main' | 'secondary';
  optional: boolean;
};

export type PostRecipeInput = {
  title: string;
  language: 'vi' | 'en';
  cuisineId: string;
  servings: number;
  ingredients: PostIngredientLineInput[];
  steps: string[];
};

export type CreatePostRequest = {
  body: string;
  visibility: PostVisibility;
  recipe: PostRecipeInput | null;
  video?: PostVideoInput | null;
};

export type UpdatePostRequest = {
  body: string;
  visibility: PostVisibility;
  recipe: PostRecipeInput | null;
  removeRecipe: boolean;
  video?: PostVideoInput | null;
  removeVideo?: boolean;
  version: number;
};

export type MemberPostDto = {
  id: number;
  isAuthor: boolean;
  authorId: number;
  authorDisplayName: string | null;
  body: string | null;
  visibility: PostVisibility;
  status: PostStatus;
  hiddenNotice: string | null;
  recipe: PublicRecipeDetail | null;
  video: PostVideoDto | null;
  version: number | null;
  createdAt: string;
  updatedAt: string;
};

export type MemberPostListResponse = {
  items: MemberPostDto[];
  nextCursor: string | null;
  hasMore: boolean;
};

export type PublicPostDto = {
  id: number;
  authorId: number;
  authorDisplayName: string | null;
  body: string;
  visibility: 'public';
  recipe: PublicRecipeDetail | null;
  video: PostVideoDto | null;
  createdAt: string;
  updatedAt: string;
};
