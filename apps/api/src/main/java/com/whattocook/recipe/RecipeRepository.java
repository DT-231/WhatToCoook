package com.whattocook.recipe;

import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface RecipeRepository extends JpaRepository<Recipe, String> {

    interface ApprovedIdRow {
        String getId();
    }

    interface PublicRecipeSummaryRow {
        String getId();

        String getTitle();

        String getLanguage();

        String getCuisineId();

        String getCuisineNameVi();

        String getCuisineNameEn();
    }

    interface PublicRecipeHeaderRow {
        String getId();

        String getTitle();

        String getLanguage();

        Integer getServings();

        String getCuisineId();

        String getCuisineNameVi();

        String getCuisineNameEn();

        String getSourceTitle();

        String getSourceUrl();

        LocalDate getSourceAccessedOn();

        Instant getUpdatedAt();
    }

    interface PublicIngredientLineRow {
        Integer getPosition();

        String getIngredientId();

        String getIngredientNameVi();

        String getIngredientNameEn();

        String getAmountText();

        String getUnitId();

        String getUnitNameVi();

        String getUnitNameEn();

        String getRole();

        Boolean getOptional();
    }

    interface PublicStepRow {
        Integer getPosition();

        String getContent();
    }

    /**
     * Điều kiện dùng chung cho mọi truy vấn công thức công khai:
     * công thức không gắn bài (do admin tạo) giữ nguyên; công thức gắn bài cộng đồng chỉ lộ khi bài là public + published.
     */
    String PUBLIC_POST_FILTER_JPQL =
            " not exists (select 1 from Post p where p.recipeId = r.id and (p.visibility <> com.whattocook.post.PostVisibility.PUBLIC or p.status <> com.whattocook.post.PostStatus.PUBLISHED)) ";

    String PUBLIC_POST_FILTER_SQL =
            " NOT EXISTS (SELECT 1 FROM post p WHERE p.recipe_id = r.id AND (p.visibility <> 'public' OR p.status <> 'published')) ";

    @Query("select distinct r from Recipe r left join fetch r.ingredients where r.status = :status and "
            + PUBLIC_POST_FILTER_JPQL + " order by r.id asc")
    List<Recipe> findAllByStatusWithIngredients(@Param("status") RecipeStatus status);

    @Query("select distinct r from Recipe r left join fetch r.ingredients where r.status = :status and r.cuisineId = :cuisineId and "
            + PUBLIC_POST_FILTER_JPQL + " order by r.id asc")
    List<Recipe> findAllByStatusAndCuisineIdWithIngredients(
            @Param("status") RecipeStatus status, @Param("cuisineId") String cuisineId);

    @Query("""
            select r.id as id
            from Recipe r
            where r.status = :status
              and """ + PUBLIC_POST_FILTER_JPQL + """
            order by r.id asc
            """)
    List<ApprovedIdRow> findApprovedIds(@Param("status") RecipeStatus status);

    @Query("""
            select r.id as id,
                   r.title as title,
                   r.language as language,
                   c.id as cuisineId,
                   c.nameVi as cuisineNameVi,
                   c.nameEn as cuisineNameEn
            from Recipe r
            join Cuisine c on c.id = r.cuisineId
            where r.status = :status
              and """ + PUBLIC_POST_FILTER_JPQL + """
            order by r.id asc
            """)
    List<PublicRecipeSummaryRow> findPublicSummariesByStatus(@Param("status") RecipeStatus status);

    @Query("""
            select r.id as id,
                   r.title as title,
                   r.language as language,
                   c.id as cuisineId,
                   c.nameVi as cuisineNameVi,
                   c.nameEn as cuisineNameEn
            from Recipe r
            join Cuisine c on c.id = r.cuisineId
            where r.status = :status and r.cuisineId = :cuisineId
              and """ + PUBLIC_POST_FILTER_JPQL + """
            order by r.id asc
            """)
    List<PublicRecipeSummaryRow> findPublicSummariesByStatusAndCuisineId(
            @Param("status") RecipeStatus status, @Param("cuisineId") String cuisineId);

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
            where r.id = :id and r.status = :status
              and """ + PUBLIC_POST_FILTER_JPQL)
    Optional<PublicRecipeHeaderRow> findPublicHeaderByIdAndStatus(
            @Param("id") String id, @Param("status") RecipeStatus status);

    @Query("""
            select ri.position as position,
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
            where r.id = :id and r.status = :status
              and """ + PUBLIC_POST_FILTER_JPQL + """
            order by ri.position asc, ri.id asc
            """)
    List<PublicIngredientLineRow> findPublicIngredientsByRecipeIdAndStatus(
            @Param("id") String id, @Param("status") RecipeStatus status);

    @Query(
            value = """
                    SELECT rs.position AS position, rs.content AS content
                    FROM recipe_step rs
                    JOIN recipe r ON r.id = rs.recipe_id
                    WHERE rs.recipe_id = :id AND r.status = :status
                      AND """ + PUBLIC_POST_FILTER_SQL + """
                    ORDER BY rs.position ASC
                    """,
            nativeQuery = true)
    List<PublicStepRow> findPublicStepsByRecipeIdAndStatus(
            @Param("id") String id, @Param("status") String status);
}
