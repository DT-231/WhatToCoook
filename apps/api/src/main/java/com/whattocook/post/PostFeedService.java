package com.whattocook.post;

import static com.whattocook.common.validation.ValidationResult.LIMIT_EXCEEDED;

import com.whattocook.catalog.CatalogController.Name;
import com.whattocook.catalog.CatalogController.RefDto;
import com.whattocook.common.ApiExceptionHandler.FieldError;
import com.whattocook.member.MemberFollowRepository;
import com.whattocook.member.MemberFollowService;
import com.whattocook.post.PostFeedDtos.FeedAuthorDto;
import com.whattocook.post.PostFeedDtos.FeedPageResponse;
import com.whattocook.post.PostFeedDtos.FeedRecipeDto;
import com.whattocook.post.PostFeedDtos.FeedVideoDto;
import com.whattocook.post.PostFeedDtos.MemberFeedItemDto;
import com.whattocook.post.PostFeedDtos.PublicFeedItemDto;
import com.whattocook.post.PostRepository.FeedPostRow;
import com.whattocook.post.PostRepository.FeedRecipeSummaryRow;
import com.whattocook.post.PostValidator.PostCursor;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Function;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

/**
 * Truy vấn dòng bài Khám phá, Đang theo dõi và bài viết theo thành viên (T35):
 * - Lọc quyền hoàn toàn trong SQL trước LIMIT.
 * - Dùng lại {@link PostValidator#decodeCursor} cho cursor và nạp recipe theo lô (tránh N+1).
 * - Không gọi {@code ViewAnalyticsService.recordPublicView} và không giữ khóa ghi.
 */
@Service
public class PostFeedService {

    public static final int MAX_EXCERPT_CODE_POINTS = 280;

    private final PostReactionService reactions;
    private final PostRepository posts;
    private final MemberFollowRepository follows;
    private final PostValidator postValidator;
    private final int defaultListSize;
    private final int maxListSize;

    @Autowired
    public PostFeedService(
            PostRepository posts,
            MemberFollowRepository follows,
            PostValidator postValidator,
            PostReactionService reactions,
            @Value("${whattocook.post.list.default-size:20}") int defaultListSize,
            @Value("${whattocook.post.list.max-size:50}") int maxListSize) {
        if (defaultListSize <= 0 || maxListSize < defaultListSize) {
            throw new IllegalArgumentException("Cấu hình kích thước trang dòng bài không hợp lệ");
        }
        this.reactions = reactions;
        this.posts = posts;
        this.follows = follows;
        this.postValidator = postValidator;
        this.defaultListSize = defaultListSize;
        this.maxListSize = maxListSize;
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public FeedPageResponse<PublicFeedItemDto> getPublicFeed(String rawCursor, Integer requestedSize) {
        PageParams params = validatePageParams(rawCursor, requestedSize);
        int limit = params.size() + 1;
        List<FeedPostRow> rows = params.cursor() == null
                ? posts.findPublicFeedFirstPage(limit)
                : posts.findPublicFeedAfterCursor(params.cursor().createdAt(), params.cursor().id(), limit);
        return buildPage(rows, params.size(), this::toPublicItem);
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public FeedPageResponse<MemberFeedItemDto> getFollowingFeed(
            long viewerId, String rawCursor, Integer requestedSize) {
        PageParams params = validatePageParams(rawCursor, requestedSize);
        int limit = params.size() + 1;
        List<FeedPostRow> rows = params.cursor() == null
                ? posts.findFollowingFeedFirstPage(viewerId, limit)
                : posts.findFollowingFeedAfterCursor(
                        viewerId, params.cursor().createdAt(), params.cursor().id(), limit);
        return buildPage(rows, params.size(), this::toMemberItem);
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public FeedPageResponse<PublicFeedItemDto> getPublicMemberPosts(
            long targetId, String rawCursor, Integer requestedSize) {
        PageParams params = validatePageParams(rawCursor, requestedSize);
        if (!follows.existsVerifiedWithPublicPost(targetId)) {
            throw MemberFollowService.publicMemberNotFound();
        }
        int limit = params.size() + 1;
        List<FeedPostRow> rows = params.cursor() == null
                ? posts.findPublicMemberPostsFirstPage(targetId, limit)
                : posts.findPublicMemberPostsAfterCursor(
                        targetId, params.cursor().createdAt(), params.cursor().id(), limit);
        return buildPage(rows, params.size(), this::toPublicItem);
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public FeedPageResponse<MemberFeedItemDto> getMemberProfilePosts(
            long viewerId, long targetId, String rawCursor, Integer requestedSize) {
        PageParams params = validatePageParams(rawCursor, requestedSize);
        int limit = params.size() + 1;
        List<FeedPostRow> rows;
        if (viewerId == targetId) {
            rows = params.cursor() == null
                    ? posts.findOwnProfilePostsFirstPage(targetId, limit)
                    : posts.findOwnProfilePostsAfterCursor(
                            targetId, params.cursor().createdAt(), params.cursor().id(), limit);
        } else {
            if (!follows.canMemberViewProfilePosts(viewerId, targetId)) {
                throw MemberFollowService.memberNotFound();
            }
            rows = params.cursor() == null
                    ? posts.findOtherMemberProfilePostsFirstPage(viewerId, targetId, limit)
                    : posts.findOtherMemberProfilePostsAfterCursor(
                            viewerId, targetId, params.cursor().createdAt(), params.cursor().id(), limit);
        }
        return buildPage(rows, params.size(), this::toMemberItem);
    }

    public static String buildExcerpt(String plainBody) {
        if (plainBody == null) {
            return null;
        }
        if (plainBody.codePointCount(0, plainBody.length()) <= MAX_EXCERPT_CODE_POINTS) {
            return plainBody;
        }
        return plainBody.substring(0, plainBody.offsetByCodePoints(0, MAX_EXCERPT_CODE_POINTS));
    }

    private record PageParams(PostCursor cursor, int size) {}

    private PageParams validatePageParams(String rawCursor, Integer requestedSize) {
        List<FieldError> errors = new ArrayList<>();
        int pageSize = defaultListSize;
        if (requestedSize != null) {
            if (requestedSize > maxListSize) {
                errors.add(new FieldError("size", LIMIT_EXCEEDED, "size không được vượt quá " + maxListSize));
            } else {
                pageSize = requestedSize;
            }
        }
        PostCursor cursor = postValidator.decodeCursor(rawCursor, errors);
        if (!errors.isEmpty()) {
            throw PostQuerySupport.validationFailed(errors);
        }
        return new PageParams(cursor, pageSize);
    }

    private <T> FeedPageResponse<T> buildPage(
            List<FeedPostRow> rows, int pageSize, RowMapper<T> mapper) {
        boolean hasMore = rows.size() > pageSize;
        List<FeedPostRow> pageRows = hasMore ? rows.subList(0, pageSize) : rows;
        String nextCursor = null;
        if (hasMore && !pageRows.isEmpty()) {
            FeedPostRow last = pageRows.get(pageRows.size() - 1);
            nextCursor = postValidator.encodeCursor(last.getCreatedAt(), last.getPostId());
        }

        List<String> recipeIds = new ArrayList<>();
        for (FeedPostRow row : pageRows) {
            if (PostStatus.PUBLISHED.dbValue().equals(row.getStatus()) && row.getRecipeId() != null) {
                recipeIds.add(row.getRecipeId());
            }
        }
        Map<String, FeedRecipeDto> recipeMap = loadRecipeSummaries(recipeIds);

        Map<Long, ReactionSummaryDto> reactionMap = reactions.batch(pageRows.stream()
                .filter(r -> PostStatus.PUBLISHED.dbValue().equals(r.getStatus()))
                .map(FeedPostRow::getPostId).toList());
        List<T> items = new ArrayList<>(pageRows.size());
        for (FeedPostRow row : pageRows) {
            FeedRecipeDto recipe = PostStatus.PUBLISHED.dbValue().equals(row.getStatus()) && row.getRecipeId() != null
                    ? recipeMap.get(row.getRecipeId())
                    : null;
            items.add(mapper.map(row, recipe, reactionMap.get(row.getPostId())));
        }
        return new FeedPageResponse<>(items, nextCursor, hasMore);
    }

    @FunctionalInterface
    private interface RowMapper<T> {
        T map(FeedPostRow row, FeedRecipeDto recipe, ReactionSummaryDto reactions);
    }

    private PublicFeedItemDto toPublicItem(FeedPostRow row, FeedRecipeDto recipe, ReactionSummaryDto reactions) {
        return new PublicFeedItemDto(
                row.getPostId(),
                new FeedAuthorDto(row.getAuthorId(), row.getAuthorDisplayName()),
                buildExcerpt(row.getBody()),
                row.getCreatedAt(),
                recipe != null,
                recipe,
                toVideoFlag(row.getVideoProvider()), reactions == null ? null : reactions.publicSummary(), PostStatus.PUBLISHED.dbValue().equals(row.getStatus()) ? row.getCommentCount() : 0);
    }

    private MemberFeedItemDto toMemberItem(FeedPostRow row, FeedRecipeDto recipe, ReactionSummaryDto reactions) {
        boolean hidden = PostStatus.HIDDEN.dbValue().equals(row.getStatus());
        return new MemberFeedItemDto(
                row.getPostId(),
                new FeedAuthorDto(row.getAuthorId(), row.getAuthorDisplayName()),
                hidden ? null : buildExcerpt(row.getBody()),
                row.getVisibility(),
                row.getStatus(),
                hidden ? PostService.HIDDEN_NOTICE_TEXT : null,
                row.getCreatedAt(),
                !hidden && recipe != null,
                hidden ? null : recipe,
                hidden ? null : toVideoFlag(row.getVideoProvider()), reactions == null ? null : reactions.publicSummary(), PostStatus.PUBLISHED.dbValue().equals(row.getStatus()) ? row.getCommentCount() : 0);
    }

    private static FeedVideoDto toVideoFlag(String rawProvider) {
        if (rawProvider == null) {
            return null;
        }
        return new FeedVideoDto(rawProvider);
    }

    private Map<String, FeedRecipeDto> loadRecipeSummaries(Collection<String> recipeIds) {
        if (recipeIds == null || recipeIds.isEmpty()) {
            return Map.of();
        }
        List<FeedRecipeSummaryRow> rows = posts.findFeedRecipeSummariesByIds(recipeIds);
        Map<String, FeedRecipeDto> map = new HashMap<>(rows.size());
        for (FeedRecipeSummaryRow r : rows) {
            map.put(
                    r.getId(),
                    new FeedRecipeDto(
                            r.getId(),
                            r.getTitle(),
                            new RefDto(r.getCuisineId(), new Name(r.getCuisineNameVi(), r.getCuisineNameEn()))));
        }
        return map;
    }
}
