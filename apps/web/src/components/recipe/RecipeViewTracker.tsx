'use client';

import { useEffect, useRef } from 'react';
import { sendRecipeViewEvent } from '@/lib/analytics/viewTracker';

/** Chỉ gửi sự kiện sau khi trang chi tiết công thức đã hiển thị thật trên trình duyệt; không retry khi lỗi. */
export function RecipeViewTracker({ recipeId }: { recipeId: string }) {
  const trackedForRef = useRef<string | null>(null);

  useEffect(() => {
    if (!recipeId || trackedForRef.current === recipeId) {
      return;
    }
    trackedForRef.current = recipeId;
    void sendRecipeViewEvent(recipeId);
  }, [recipeId]);

  return null;
}
