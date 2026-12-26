package com.whattocook.post;

import com.whattocook.catalog.CatalogController.RefDto;
import java.time.Instant;
import java.util.List;

/** DTO allowlist cho Khám phá, Đang theo dõi và bài viết theo thành viên (T35). */
public final class PostFeedDtos {

    private PostFeedDtos() {}

    public record FeedAuthorDto(long id, String displayName) {}

    public record FeedRecipeDto(String id, String title, RefDto cuisine) {}

    public record FeedVideoDto(String provider) {}

    /** Phần tử dòng bài công khai: không trả visibility, status, body đầy đủ, hidden_reason, version, email. */
    public record PublicFeedItemDto(
            long postId,
            FeedAuthorDto author,
            String excerpt,
            Instant createdAt,
            boolean hasRecipe,
            FeedRecipeDto recipe,
            FeedVideoDto video, ReactionSummaryDto.PublicSummary reactions, long commentCount) {}

    /** Phần tử dòng bài cho thành viên: thêm visibility (và status/hiddenNotice khi chính chủ xem bài hidden). */
    public record MemberFeedItemDto(
            long postId,
            FeedAuthorDto author,
            String excerpt,
            String visibility,
            String status,
            String hiddenNotice,
            Instant createdAt,
            boolean hasRecipe,
            FeedRecipeDto recipe,
            FeedVideoDto video, ReactionSummaryDto.PublicSummary reactions, long commentCount) {}

    public record FeedPageResponse<T>(
            List<T> items,
            String nextCursor,
            boolean hasMore) {
        public FeedPageResponse {
            items = items == null ? List.of() : List.copyOf(items);
        }
    }
}
