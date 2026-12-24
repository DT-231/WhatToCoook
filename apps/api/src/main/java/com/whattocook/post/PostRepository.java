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

    Optional<Post> findByRecipeId(String recipeId);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select p from Post p where p.id = :id")
    Optional<Post> findByIdForUpdate(@Param("id") Long id);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select r from Recipe r where r.id = :id")
    Optional<Recipe> findRecipeByIdForUpdate(@Param("id") String id);

    @Query("""
            select p.id as id,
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
            select p.id as id,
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
            select p.id as id,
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
}
