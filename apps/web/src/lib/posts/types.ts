import type { PublicRecipeDetail } from '@/lib/recipe/detail';

export type PostVisibility = 'public' | 'friends' | 'private';
export type PostStatus = 'published' | 'hidden' | 'deleted';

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
};

export type UpdatePostRequest = {
  body: string;
  visibility: PostVisibility;
  recipe: PostRecipeInput | null;
  removeRecipe: boolean;
  version: number;
};

export type MemberPostDto = {
  id: number;
  isAuthor: boolean;
  authorDisplayName: string | null;
  body: string | null;
  visibility: PostVisibility;
  status: PostStatus;
  hiddenNotice: string | null;
  recipe: PublicRecipeDetail | null;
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
  authorDisplayName: string | null;
  body: string;
  visibility: 'public';
  recipe: PublicRecipeDetail | null;
  createdAt: string;
  updatedAt: string;
};
