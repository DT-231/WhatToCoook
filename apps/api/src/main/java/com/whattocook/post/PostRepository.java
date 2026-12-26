package com.whattocook.post;

import com.whattocook.recipe.Recipe;
import com.whattocook.recipe.RecipeRepository.PublicIngredientLineRow;
import com.whattocook.recipe.RecipeRepository.PublicRecipeHeaderRow;
import com.whattocook.recipe.RecipeRepository.PublicStepRow;
import com.whattocook.recipe.RecipeStatus;
import jakarta.persistence.LockModeType;
import java.time.Instant;
import java.util.Collection;
import java.util.List;
import java.util.Optional;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface PostRepository extends JpaRepository<Post, Long> {

    interface PostHeaderRow {
        Long getId();

        long getCommentCount();

        Long getAuthorMemberId();

        String getAuthorDisplayName();

        String getBody();

        PostVisibility getVisibility();

        PostStatus getStatus();

        String getRecipeId();

        PostVideoProvider getVideoProvider();

        String getVideoId();

        String getVideoSourceUrl();

        Long getVersion();

        Instant getCreatedAt();

        Instant getUpdatedAt();
    }

    interface BatchIngredientLineRow extends PublicIngredientLineRow {
        String getRecipeId();
    }

    interface BatchStepRow extends PublicStepRow {
        String getRecipeId();
    }

    interface FeedPostRow {
        Long getPostId();

        long getCommentCount();

        Long getAuthorId();

        String getAuthorDisplayName();

        String getBody();

        String getVisibility();

        String getStatus();

        String getRecipeId();

        String getVideoProvider();

        Instant getCreatedAt();
    }

    interface FeedRecipeSummaryRow {
        String getId();

        String getTitle();

        String getCuisineId();

        String getCuisineNameVi();

        String getCuisineNameEn();
    }

    Optional<Post> findByRecipeId(String recipeId);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select p from Post p where p.id = :id")
    Optional<Post> findByIdForUpdate(@Param("id") Long id);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select r from Recipe r where r.id = :id")
    Optional<Recipe> findRecipeByIdForUpdate(@Param("id") String id);

    @Query("""
            select (select count(c) from PostComment c where c.postId=p.id and c.status='visible') as commentCount, p.id as id,
                   p.authorMemberId as authorMemberId,
                   m.displayName as authorDisplayName,
                   p.body as body,
                   p.visibility as visibility,
                   p.status as status,
                   p.recipeId as recipeId,
                   p.videoProvider as videoProvider,
                   p.videoId as videoId,
                   p.videoSourceUrl as videoSourceUrl,
                   p.version as version,
                   p.createdAt as createdAt,
                   p.updatedAt as updatedAt
            from Post p
            left join MemberAccount m on m.id = p.authorMemberId
            where p.id = :id
            """)
    Optional<PostHeaderRow> findPostHeaderById(@Param("id") Long id);

    @Query("""
            select (select count(c) from PostComment c where c.postId=p.id and c.status='visible') as commentCount, p.id as id,
                   p.authorMemberId as authorMemberId,
                   m.displayName as authorDisplayName,
                   p.body as body,
                   p.visibility as visibility,
                   p.status as status,
                   p.recipeId as recipeId,
                   p.videoProvider as videoProvider,
                   p.videoId as videoId,
                   p.videoSourceUrl as videoSourceUrl,
                   p.version as version,
                   p.createdAt as createdAt,
                   p.updatedAt as updatedAt
            from Post p
            join MemberAccount m on m.id = p.authorMemberId
            where p.authorMemberId = :memberId
              and p.status <> com.whattocook.post.PostStatus.DELETED
            order by p.createdAt desc, p.id desc
            """)
    List<PostHeaderRow> findMineFirstPage(@Param("memberId") long memberId, Pageable pageable);

    @Query("""
            select (select count(c) from PostComment c where c.postId=p.id and c.status='visible') as commentCount, p.id as id,
                   p.authorMemberId as authorMemberId,
                   m.displayName as authorDisplayName,
                   p.body as body,
                   p.visibility as visibility,
                   p.status as status,
                   p.recipeId as recipeId,
                   p.videoProvider as videoProvider,
                   p.videoId as videoId,
                   p.videoSourceUrl as videoSourceUrl,
                   p.version as version,
                   p.createdAt as createdAt,
                   p.updatedAt as updatedAt
            from Post p
            join MemberAccount m on m.id = p.authorMemberId
            where p.authorMemberId = :memberId
              and p.status <> com.whattocook.post.PostStatus.DELETED
              and (p.createdAt < :cursorCreatedAt
                   or (p.createdAt = :cursorCreatedAt and p.id < :cursorId))
            order by p.createdAt desc, p.id desc
            """)
    List<PostHeaderRow> findMineAfterCursor(
            @Param("memberId") long memberId,
            @Param("cursorCreatedAt") Instant cursorCreatedAt,
            @Param("cursorId") long cursorId,
            Pageable pageable);

    @Query("""
            select r.id as id,
                   r.title as title,
                   r.language as language,
                   r.servings as servings,
                   c.id as cuisineId,
                   c.nameVi as cuisineNameVi,
                   c.nameEn as cuisineNameEn,
                   r.sourceTitle as sourceTitle,
                   r.sourceUrl as sourceUrl,
                   r.sourceAccessedOn as sourceAccessedOn,
                   r.updatedAt as updatedAt
            from Recipe r
            join Cuisine c on c.id = r.cuisineId
            where r.id in :ids and r.status = :status
            """)
    List<PublicRecipeHeaderRow> findRecipeHeadersByIdsAndStatus(
            @Param("ids") Collection<String> ids, @Param("status") RecipeStatus status);

    @Query("""
            select r.id as recipeId,
                   ri.position as position,
                   i.id as ingredientId,
                   i.nameVi as ingredientNameVi,
                   i.nameEn as ingredientNameEn,
                   ri.amountText as amountText,
                   u.id as unitId,
                   u.nameVi as unitNameVi,
                   u.nameEn as unitNameEn,
                   ri.role as role,
                   ri.optional as optional
            from Recipe r
            join r.ingredients ri
            join Ingredient i on i.id = ri.ingredientId
            left join Unit u on u.id = ri.unitId
            where r.id in :ids and r.status = :status
            order by r.id asc, ri.position asc, ri.id asc
            """)
    List<BatchIngredientLineRow> findRecipeIngredientsByIdsAndStatus(
            @Param("ids") Collection<String> ids, @Param("status") RecipeStatus status);

    @Query(
            value = """
                    SELECT rs.recipe_id AS "recipeId", rs.position AS position, rs.content AS content
                    FROM recipe_step rs
                    JOIN recipe r ON r.id = rs.recipe_id
                    WHERE rs.recipe_id IN (:ids) AND r.status = :status
                    ORDER BY rs.recipe_id ASC, rs.position ASC
                    """,
            nativeQuery = true)
    List<BatchStepRow> findRecipeStepsByIdsAndStatus(
            @Param("ids") Collection<String> ids, @Param("status") String status);

    @Query(
            value = """
                    SELECT (SELECT count(*) FROM post_comment c WHERE c.post_id=p.id AND c.status='visible') AS "commentCount", p.id AS "postId",
                           p.author_member_id AS "authorId",
                           m.display_name AS "authorDisplayName",
                           p.body AS "body",
                           p.visibility AS "visibility",
                           p.status AS "status",
                           p.recipe_id AS "recipeId",
                           p.video_provider AS "videoProvider",
                           p.created_at AS "createdAt"
                    FROM post p
                    JOIN member_account m ON m.id = p.author_member_id
                    WHERE p.status = 'published'
                      AND p.visibility = 'public'
                    ORDER BY p.created_at DESC, p.id DESC
                    LIMIT :limit
                    """,
            nativeQuery = true)
    List<FeedPostRow> findPublicFeedFirstPage(@Param("limit") int limit);

    @Query(
            value = """
                    SELECT (SELECT count(*) FROM post_comment c WHERE c.post_id=p.id AND c.status='visible') AS "commentCount", p.id AS "postId",
                           p.author_member_id AS "authorId",
                           m.display_name AS "authorDisplayName",
                           p.body AS "body",
                           p.visibility AS "visibility",
                           p.status AS "status",
                           p.recipe_id AS "recipeId",
                           p.video_provider AS "videoProvider",
                           p.created_at AS "createdAt"
                    FROM post p
                    JOIN member_account m ON m.id = p.author_member_id
                    WHERE p.status = 'published'
                      AND p.visibility = 'public'
                      AND (p.created_at, p.id) < (CAST(:cursorCreatedAt AS timestamptz), :cursorId)
                    ORDER BY p.created_at DESC, p.id DESC
                    LIMIT :limit
                    """,
            nativeQuery = true)
    List<FeedPostRow> findPublicFeedAfterCursor(
            @Param("cursorCreatedAt") Instant cursorCreatedAt,
            @Param("cursorId") long cursorId,
            @Param("limit") int limit);

    @Query(
            value = """
                    SELECT (SELECT count(*) FROM post_comment c WHERE c.post_id=p.id AND c.status='visible') AS "commentCount", p.id AS "postId",
                           p.author_member_id AS "authorId",
                           m.display_name AS "authorDisplayName",
                           p.body AS "body",
                           p.visibility AS "visibility",
                           p.status AS "status",
                           p.recipe_id AS "recipeId",
                           p.video_provider AS "videoProvider",
                           p.created_at AS "createdAt"
                    FROM post p
                    JOIN member_account m ON m.id = p.author_member_id
                    JOIN member_follow f
                      ON f.follower_id = :viewerId
                     AND f.followee_id = p.author_member_id
                    WHERE p.status = 'published'
                      AND p.author_member_id <> :viewerId
                      AND (
                          p.visibility = 'public'
                          OR (
                              p.visibility = 'friends'
                              AND EXISTS (
                                  SELECT 1 FROM member_follow f2
                                  WHERE f2.follower_id = p.author_member_id
                                    AND f2.followee_id = :viewerId
                              )
                          )
                      )
                    ORDER BY p.created_at DESC, p.id DESC
                    LIMIT :limit
                    """,
            nativeQuery = true)
    List<FeedPostRow> findFollowingFeedFirstPage(
            @Param("viewerId") long viewerId, @Param("limit") int limit);

    @Query(
            value = """
                    SELECT (SELECT count(*) FROM post_comment c WHERE c.post_id=p.id AND c.status='visible') AS "commentCount", p.id AS "postId",
                           p.author_member_id AS "authorId",
                           m.display_name AS "authorDisplayName",
                           p.body AS "body",
                           p.visibility AS "visibility",
                           p.status AS "status",
                           p.recipe_id AS "recipeId",
                           p.video_provider AS "videoProvider",
                           p.created_at AS "createdAt"
                    FROM post p
                    JOIN member_account m ON m.id = p.author_member_id
                    JOIN member_follow f
                      ON f.follower_id = :viewerId
                     AND f.followee_id = p.author_member_id
                    WHERE p.status = 'published'
                      AND p.author_member_id <> :viewerId
                      AND (
                          p.visibility = 'public'
                          OR (
                              p.visibility = 'friends'
                              AND EXISTS (
                                  SELECT 1 FROM member_follow f2
                                  WHERE f2.follower_id = p.author_member_id
                                    AND f2.followee_id = :viewerId
                              )
                          )
                      )
                      AND (p.created_at, p.id) < (CAST(:cursorCreatedAt AS timestamptz), :cursorId)
                    ORDER BY p.created_at DESC, p.id DESC
                    LIMIT :limit
                    """,
            nativeQuery = true)
    List<FeedPostRow> findFollowingFeedAfterCursor(
            @Param("viewerId") long viewerId,
            @Param("cursorCreatedAt") Instant cursorCreatedAt,
            @Param("cursorId") long cursorId,
            @Param("limit") int limit);

    @Query(
            value = """
                    SELECT (SELECT count(*) FROM post_comment c WHERE c.post_id=p.id AND c.status='visible') AS "commentCount", p.id AS "postId",
                           p.author_member_id AS "authorId",
                           m.display_name AS "authorDisplayName",
                           p.body AS "body",
                           p.visibility AS "visibility",
                           p.status AS "status",
                           p.recipe_id AS "recipeId",
                           p.video_provider AS "videoProvider",
                           p.created_at AS "createdAt"
                    FROM post p
                    JOIN member_account m ON m.id = p.author_member_id
                    WHERE p.author_member_id = :targetId
                      AND p.status = 'published'
                      AND p.visibility = 'public'
                    ORDER BY p.created_at DESC, p.id DESC
                    LIMIT :limit
                    """,
            nativeQuery = true)
    List<FeedPostRow> findPublicMemberPostsFirstPage(
            @Param("targetId") long targetId, @Param("limit") int limit);

    @Query(
            value = """
                    SELECT (SELECT count(*) FROM post_comment c WHERE c.post_id=p.id AND c.status='visible') AS "commentCount", p.id AS "postId",
                           p.author_member_id AS "authorId",
                           m.display_name AS "authorDisplayName",
                           p.body AS "body",
                           p.visibility AS "visibility",
                           p.status AS "status",
                           p.recipe_id AS "recipeId",
                           p.video_provider AS "videoProvider",
                           p.created_at AS "createdAt"
                    FROM post p
                    JOIN member_account m ON m.id = p.author_member_id
                    WHERE p.author_member_id = :targetId
                      AND p.status = 'published'
                      AND p.visibility = 'public'
                      AND (p.created_at, p.id) < (CAST(:cursorCreatedAt AS timestamptz), :cursorId)
                    ORDER BY p.created_at DESC, p.id DESC
                    LIMIT :limit
                    """,
            nativeQuery = true)
    List<FeedPostRow> findPublicMemberPostsAfterCursor(
            @Param("targetId") long targetId,
            @Param("cursorCreatedAt") Instant cursorCreatedAt,
            @Param("cursorId") long cursorId,
            @Param("limit") int limit);

    @Query(
            value = """
                    SELECT (SELECT count(*) FROM post_comment c WHERE c.post_id=p.id AND c.status='visible') AS "commentCount", p.id AS "postId",
                           p.author_member_id AS "authorId",
                           m.display_name AS "authorDisplayName",
                           p.body AS "body",
                           p.visibility AS "visibility",
                           p.status AS "status",
                           p.recipe_id AS "recipeId",
                           p.video_provider AS "videoProvider",
                           p.created_at AS "createdAt"
                    FROM post p
                    JOIN member_account m ON m.id = p.author_member_id
                    WHERE p.author_member_id = :targetId
                      AND p.status IN ('published', 'hidden')
                    ORDER BY p.created_at DESC, p.id DESC
                    LIMIT :limit
                    """,
            nativeQuery = true)
    List<FeedPostRow> findOwnProfilePostsFirstPage(
            @Param("targetId") long targetId, @Param("limit") int limit);

    @Query(
            value = """
                    SELECT (SELECT count(*) FROM post_comment c WHERE c.post_id=p.id AND c.status='visible') AS "commentCount", p.id AS "postId",
                           p.author_member_id AS "authorId",
                           m.display_name AS "authorDisplayName",
                           p.body AS "body",
                           p.visibility AS "visibility",
                           p.status AS "status",
                           p.recipe_id AS "recipeId",
                           p.video_provider AS "videoProvider",
                           p.created_at AS "createdAt"
                    FROM post p
                    JOIN member_account m ON m.id = p.author_member_id
                    WHERE p.author_member_id = :targetId
                      AND p.status IN ('published', 'hidden')
                      AND (p.created_at, p.id) < (CAST(:cursorCreatedAt AS timestamptz), :cursorId)
                    ORDER BY p.created_at DESC, p.id DESC
                    LIMIT :limit
                    """,
            nativeQuery = true)
    List<FeedPostRow> findOwnProfilePostsAfterCursor(
            @Param("targetId") long targetId,
            @Param("cursorCreatedAt") Instant cursorCreatedAt,
            @Param("cursorId") long cursorId,
            @Param("limit") int limit);

    @Query(
            value = """
                    SELECT (SELECT count(*) FROM post_comment c WHERE c.post_id=p.id AND c.status='visible') AS "commentCount", p.id AS "postId",
                           p.author_member_id AS "authorId",
                           m.display_name AS "authorDisplayName",
                           p.body AS "body",
                           p.visibility AS "visibility",
                           p.status AS "status",
                           p.recipe_id AS "recipeId",
                           p.video_provider AS "videoProvider",
                           p.created_at AS "createdAt"
                    FROM post p
                    JOIN member_account m ON m.id = p.author_member_id
                    WHERE p.author_member_id = :targetId
                      AND p.status = 'published'
                      AND (
                          p.visibility = 'public'
                          OR (
                              p.visibility = 'friends'
                              AND EXISTS (
                                  SELECT 1
                                  FROM member_follow f1
                                  JOIN member_follow f2
                                    ON f1.follower_id = f2.followee_id
                                   AND f1.followee_id = f2.follower_id
                                  WHERE f1.follower_id = :viewerId
                                    AND f1.followee_id = :targetId
                              )
                          )
                      )
                    ORDER BY p.created_at DESC, p.id DESC
                    LIMIT :limit
                    """,
            nativeQuery = true)
    List<FeedPostRow> findOtherMemberProfilePostsFirstPage(
            @Param("viewerId") long viewerId, @Param("targetId") long targetId, @Param("limit") int limit);

    @Query(
            value = """
                    SELECT (SELECT count(*) FROM post_comment c WHERE c.post_id=p.id AND c.status='visible') AS "commentCount", p.id AS "postId",
                           p.author_member_id AS "authorId",
                           m.display_name AS "authorDisplayName",
                           p.body AS "body",
                           p.visibility AS "visibility",
                           p.status AS "status",
                           p.recipe_id AS "recipeId",
                           p.video_provider AS "videoProvider",
                           p.created_at AS "createdAt"
                    FROM post p
                    JOIN member_account m ON m.id = p.author_member_id
                    WHERE p.author_member_id = :targetId
                      AND p.status = 'published'
                      AND (
                          p.visibility = 'public'
                          OR (
                              p.visibility = 'friends'
                              AND EXISTS (
                                  SELECT 1
                                  FROM member_follow f1
                                  JOIN member_follow f2
                                    ON f1.follower_id = f2.followee_id
                                   AND f1.followee_id = f2.follower_id
                                  WHERE f1.follower_id = :viewerId
                                    AND f1.followee_id = :targetId
                              )
                          )
                      )
                      AND (p.created_at, p.id) < (CAST(:cursorCreatedAt AS timestamptz), :cursorId)
                    ORDER BY p.created_at DESC, p.id DESC
                    LIMIT :limit
                    """,
            nativeQuery = true)
    List<FeedPostRow> findOtherMemberProfilePostsAfterCursor(
            @Param("viewerId") long viewerId,
            @Param("targetId") long targetId,
            @Param("cursorCreatedAt") Instant cursorCreatedAt,
            @Param("cursorId") long cursorId,
            @Param("limit") int limit);

    @Query(
            value = """
                    SELECT r.id AS "id",
                           r.title AS "title",
                           c.id AS "cuisineId",
                           c.name_vi AS "cuisineNameVi",
                           c.name_en AS "cuisineNameEn"
                    FROM recipe r
                    JOIN cuisine c ON c.id = r.cuisine_id
                    WHERE r.id IN (:ids) AND r.status = 'approved'
                    """,
            nativeQuery = true)
    List<FeedRecipeSummaryRow> findFeedRecipeSummariesByIds(@Param("ids") Collection<String> ids);
}
