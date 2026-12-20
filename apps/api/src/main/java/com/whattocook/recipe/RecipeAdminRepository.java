package com.whattocook.recipe;

import com.whattocook.recipe.RecipeRepository.PublicIngredientLineRow;
import com.whattocook.recipe.RecipeRepository.PublicRecipeHeaderRow;
import com.whattocook.recipe.RecipeRepository.PublicStepRow;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

/** Truy vấn dành riêng cho API admin (T14); tách khỏi {@link RecipeRepository} để giữ rào public-only. */
public interface RecipeAdminRepository extends JpaRepository<Recipe, String> {

    interface AdminRecipeSummaryRow {
        String getId();

        String getTitle();

        String getStatus();

        String getCuisineId();

        String getCuisineNameVi();

        String getCuisineNameEn();

        Instant getUpdatedAt();

        Long getVersion();
    }

    interface AdminRecipeHeaderRow extends PublicRecipeHeaderRow {
        RecipeStatus getStatus();

        String getReviewNotes();

        Long getVersion();
    }

    interface RecipeStatusCountRow {
        String getStatus();

        long getCount();
    }

    @Query(
            value = """
                    SELECT r.status AS status, COUNT(*) AS count
                    FROM recipe r
                    GROUP BY r.status
                    """,
            nativeQuery = true)
    List<RecipeStatusCountRow> countRecipesByStatus();

    @Query(
            value = """
                    SELECT r.id AS id,
                           r.title AS title,
                           r.status AS status,
                           c.id AS "cuisineId",
                           c.name_vi AS "cuisineNameVi",
                           c.name_en AS "cuisineNameEn",
                           r.updated_at AS "updatedAt",
                           r.version AS version
                    FROM recipe r
                    JOIN cuisine c ON c.id = r.cuisine_id
                    ORDER BY r.updated_at DESC, r.id ASC
                    LIMIT :limit
                    """,
            nativeQuery = true)
    List<AdminRecipeSummaryRow> findRecentAdminRecipes(@Param("limit") int limit);

    @Query(
            value = """
                    SELECT r.id AS id,
                           r.title AS title,
                           r.status AS status,
                           c.id AS "cuisineId",
                           c.name_vi AS "cuisineNameVi",
                           c.name_en AS "cuisineNameEn",
                           r.updated_at AS "updatedAt",
                           r.version AS version
                    FROM recipe r
                    JOIN cuisine c ON c.id = r.cuisine_id
                    WHERE (CAST(:status AS text) IS NULL OR r.status = CAST(:status AS text))
                      AND (CAST(:cuisineId AS text) IS NULL OR r.cuisine_id = CAST(:cuisineId AS text))
                      AND (CAST(:qPattern AS text) IS NULL
                           OR LOWER(btrim(regexp_replace(normalize(r.title, NFC), E'[\\u0009\\u000A\\u000B\\u000C\\u000D\\u0020\\u00A0\\u1680\\u2000-\\u200A\\u2028\\u2029\\u202F\\u205F\\u3000\\uFEFF]+', ' ', 'g'))) LIKE CAST(:qPattern AS text) ESCAPE '\\')
                    ORDER BY r.updated_at DESC, r.id ASC
                    """,
            countQuery = """
                    SELECT COUNT(*)
                    FROM recipe r
                    WHERE (CAST(:status AS text) IS NULL OR r.status = CAST(:status AS text))
                      AND (CAST(:cuisineId AS text) IS NULL OR r.cuisine_id = CAST(:cuisineId AS text))
                      AND (CAST(:qPattern AS text) IS NULL
                           OR LOWER(btrim(regexp_replace(normalize(r.title, NFC), E'[\\u0009\\u000A\\u000B\\u000C\\u000D\\u0020\\u00A0\\u1680\\u2000-\\u200A\\u2028\\u2029\\u202F\\u205F\\u3000\\uFEFF]+', ' ', 'g'))) LIKE CAST(:qPattern AS text) ESCAPE '\\')
                    """,
            nativeQuery = true)
    Page<AdminRecipeSummaryRow> findAdminRecipesPage(
            @Param("status") String status,
            @Param("cuisineId") String cuisineId,
            @Param("qPattern") String qPattern,
            Pageable pageable);

    @Query("""
            select r.id as id,
                   r.title as title,
                   r.language as language,
                   r.servings as servings,
                   r.status as status,
                   c.id as cuisineId,
                   c.nameVi as cuisineNameVi,
                   c.nameEn as cuisineNameEn,
                   r.sourceTitle as sourceTitle,
                   r.sourceUrl as sourceUrl,
                   r.sourceAccessedOn as sourceAccessedOn,
                   r.reviewNotes as reviewNotes,
                   r.version as version,
                   r.updatedAt as updatedAt
            from Recipe r
            join Cuisine c on c.id = r.cuisineId
            where r.id = :id
            """)
    Optional<AdminRecipeHeaderRow> findAdminHeaderById(@Param("id") String id);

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
            where r.id = :id
            order by ri.position asc, ri.id asc
            """)
    List<PublicIngredientLineRow> findAdminIngredientsByRecipeId(@Param("id") String id);

    @Query(
            value = """
                    SELECT rs.position AS position, rs.content AS content
                    FROM recipe_step rs
                    WHERE rs.recipe_id = :id
                    ORDER BY rs.position ASC
                    """,
            nativeQuery = true)
    List<PublicStepRow> findAdminStepsByRecipeId(@Param("id") String id);
}
