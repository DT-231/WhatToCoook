package com.whattocook.catalog;

import java.util.Collection;
import java.util.List;
import java.util.Optional;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

/** Gom các repository danh mục; mỗi interface nằm cùng file cho gọn ở bản đầu. */
public final class CatalogRepositories {
    private CatalogRepositories() {}

    public interface RefProjection {
        String getKind();

        String getId();

        String getNameVi();

        String getNameEn();
    }

    public interface CatalogIdProjection {
        String getKind();

        String getId();
    }

    public interface CatalogCountsRow {
        long getIngredients();

        long getUnits();

        long getCuisines();
    }

    public interface AdminRefRow {
        String getId();

        String getNameVi();

        String getNameEn();

        Long getVersion();

        Long getRecipeCount();
    }

    public interface AdminIngredientRow {
        String getId();

        String getNameVi();

        String getNameEn();

        Boolean getDefaultAvailable();

        Long getVersion();
    }

    public interface IngredientAliasRow {
        String getIngredientId();

        String getAlias();
    }

    public interface IngredientRecipeCountRow {
        String getIngredientId();

        Long getRecipeCount();
    }

    public interface CuisineRepository extends JpaRepository<Cuisine, String> {
        @Query(
                value = """
                        SELECT c.id AS id,
                               c.name_vi AS "nameVi",
                               c.name_en AS "nameEn",
                               c.version AS version,
                               COUNT(r.id) AS "recipeCount"
                        FROM cuisine c
                        LEFT JOIN recipe r ON r.cuisine_id = c.id
                        WHERE (CAST(:qPattern AS text) IS NULL
                               OR LOWER(c.id) LIKE CAST(:qPattern AS text) ESCAPE '\\'
                               OR LOWER(btrim(regexp_replace(normalize(c.name_vi, NFC), E'[\\u0009\\u000A\\u000B\\u000C\\u000D\\u0020\\u00A0\\u1680\\u2000-\\u200A\\u2028\\u2029\\u202F\\u205F\\u3000\\uFEFF]+', ' ', 'g'))) LIKE CAST(:qPattern AS text) ESCAPE '\\'
                               OR LOWER(btrim(regexp_replace(normalize(c.name_en, NFC), E'[\\u0009\\u000A\\u000B\\u000C\\u000D\\u0020\\u00A0\\u1680\\u2000-\\u200A\\u2028\\u2029\\u202F\\u205F\\u3000\\uFEFF]+', ' ', 'g'))) LIKE CAST(:qPattern AS text) ESCAPE '\\')
                        GROUP BY c.id, c.name_vi, c.name_en, c.version
                        ORDER BY c.name_vi ASC, c.id ASC
                        """,
                countQuery = """
                        SELECT COUNT(*)
                        FROM cuisine c
                        WHERE (CAST(:qPattern AS text) IS NULL
                               OR LOWER(c.id) LIKE CAST(:qPattern AS text) ESCAPE '\\'
                               OR LOWER(btrim(regexp_replace(normalize(c.name_vi, NFC), E'[\\u0009\\u000A\\u000B\\u000C\\u000D\\u0020\\u00A0\\u1680\\u2000-\\u200A\\u2028\\u2029\\u202F\\u205F\\u3000\\uFEFF]+', ' ', 'g'))) LIKE CAST(:qPattern AS text) ESCAPE '\\'
                               OR LOWER(btrim(regexp_replace(normalize(c.name_en, NFC), E'[\\u0009\\u000A\\u000B\\u000C\\u000D\\u0020\\u00A0\\u1680\\u2000-\\u200A\\u2028\\u2029\\u202F\\u205F\\u3000\\uFEFF]+', ' ', 'g'))) LIKE CAST(:qPattern AS text) ESCAPE '\\')
                        """,
                nativeQuery = true)
        Page<AdminRefRow> findAdminCuisinesPage(@Param("qPattern") String qPattern, Pageable pageable);

        @Query(value = "SELECT COUNT(*) FROM recipe WHERE cuisine_id = :id", nativeQuery = true)
        long countDistinctRecipesByCuisineId(@Param("id") String id);
    }

    public interface UnitRepository extends JpaRepository<Unit, String> {
        @Query(
                value = """
                        SELECT 'U' AS kind, id, name_vi AS "nameVi", name_en AS "nameEn" FROM unit
                        UNION ALL
                        SELECT 'C' AS kind, id, name_vi AS "nameVi", name_en AS "nameEn" FROM cuisine
                        """,
                nativeQuery = true)
        List<RefProjection> findAllUnitsAndCuisines();

        @Query(
                value = """
                        SELECT 'C' AS kind, id FROM cuisine
                        UNION ALL
                        SELECT 'U' AS kind, id FROM unit
                        UNION ALL
                        SELECT 'I' AS kind, id FROM ingredient
                        """,
                nativeQuery = true)
        List<CatalogIdProjection> findAllCatalogIds();

        @Query(
                value = """
                        SELECT u.id AS id,
                               u.name_vi AS "nameVi",
                               u.name_en AS "nameEn",
                               u.version AS version,
                               COUNT(DISTINCT ri.recipe_id) AS "recipeCount"
                        FROM unit u
                        LEFT JOIN recipe_ingredient ri ON ri.unit_id = u.id
                        WHERE (CAST(:qPattern AS text) IS NULL
                               OR LOWER(u.id) LIKE CAST(:qPattern AS text) ESCAPE '\\'
                               OR LOWER(btrim(regexp_replace(normalize(u.name_vi, NFC), E'[\\u0009\\u000A\\u000B\\u000C\\u000D\\u0020\\u00A0\\u1680\\u2000-\\u200A\\u2028\\u2029\\u202F\\u205F\\u3000\\uFEFF]+', ' ', 'g'))) LIKE CAST(:qPattern AS text) ESCAPE '\\'
                               OR LOWER(btrim(regexp_replace(normalize(u.name_en, NFC), E'[\\u0009\\u000A\\u000B\\u000C\\u000D\\u0020\\u00A0\\u1680\\u2000-\\u200A\\u2028\\u2029\\u202F\\u205F\\u3000\\uFEFF]+', ' ', 'g'))) LIKE CAST(:qPattern AS text) ESCAPE '\\')
                        GROUP BY u.id, u.name_vi, u.name_en, u.version
                        ORDER BY u.name_vi ASC, u.id ASC
                        """,
                countQuery = """
                        SELECT COUNT(*)
                        FROM unit u
                        WHERE (CAST(:qPattern AS text) IS NULL
                               OR LOWER(u.id) LIKE CAST(:qPattern AS text) ESCAPE '\\'
                               OR LOWER(btrim(regexp_replace(normalize(u.name_vi, NFC), E'[\\u0009\\u000A\\u000B\\u000C\\u000D\\u0020\\u00A0\\u1680\\u2000-\\u200A\\u2028\\u2029\\u202F\\u205F\\u3000\\uFEFF]+', ' ', 'g'))) LIKE CAST(:qPattern AS text) ESCAPE '\\'
                               OR LOWER(btrim(regexp_replace(normalize(u.name_en, NFC), E'[\\u0009\\u000A\\u000B\\u000C\\u000D\\u0020\\u00A0\\u1680\\u2000-\\u200A\\u2028\\u2029\\u202F\\u205F\\u3000\\uFEFF]+', ' ', 'g'))) LIKE CAST(:qPattern AS text) ESCAPE '\\')
                        """,
                nativeQuery = true)
        Page<AdminRefRow> findAdminUnitsPage(@Param("qPattern") String qPattern, Pageable pageable);

        @Query(value = "SELECT COUNT(DISTINCT recipe_id) FROM recipe_ingredient WHERE unit_id = :id", nativeQuery = true)
        long countDistinctRecipesByUnitId(@Param("id") String id);

        @Query(
                value = """
                        SELECT (SELECT COUNT(*) FROM ingredient) AS ingredients,
                               (SELECT COUNT(*) FROM unit) AS units,
                               (SELECT COUNT(*) FROM cuisine) AS cuisines
                        """,
                nativeQuery = true)
        CatalogCountsRow countCatalogItems();
    }

    public interface IngredientRepository extends JpaRepository<Ingredient, String> {
        @Query("select distinct i from Ingredient i left join fetch i.aliases")
        List<Ingredient> findAllWithAliases();

        @Query("select i from Ingredient i left join fetch i.aliases where i.id = :id")
        Optional<Ingredient> findByIdWithAliases(@Param("id") String id);

        @Query(
                value = """
                        SELECT i.id AS id,
                               i.name_vi AS "nameVi",
                               i.name_en AS "nameEn",
                               i.default_available AS "defaultAvailable",
                               i.version AS version
                        FROM ingredient i
                        WHERE (CAST(:qPattern AS text) IS NULL
                               OR LOWER(i.id) LIKE CAST(:qPattern AS text) ESCAPE '\\'
                               OR LOWER(btrim(regexp_replace(normalize(i.name_vi, NFC), E'[\\u0009\\u000A\\u000B\\u000C\\u000D\\u0020\\u00A0\\u1680\\u2000-\\u200A\\u2028\\u2029\\u202F\\u205F\\u3000\\uFEFF]+', ' ', 'g'))) LIKE CAST(:qPattern AS text) ESCAPE '\\'
                               OR LOWER(btrim(regexp_replace(normalize(i.name_en, NFC), E'[\\u0009\\u000A\\u000B\\u000C\\u000D\\u0020\\u00A0\\u1680\\u2000-\\u200A\\u2028\\u2029\\u202F\\u205F\\u3000\\uFEFF]+', ' ', 'g'))) LIKE CAST(:qPattern AS text) ESCAPE '\\'
                               OR EXISTS (
                                   SELECT 1 FROM ingredient_alias ia
                                   WHERE ia.ingredient_id = i.id
                                     AND LOWER(btrim(regexp_replace(normalize(ia.alias, NFC), E'[\\u0009\\u000A\\u000B\\u000C\\u000D\\u0020\\u00A0\\u1680\\u2000-\\u200A\\u2028\\u2029\\u202F\\u205F\\u3000\\uFEFF]+', ' ', 'g'))) LIKE CAST(:qPattern AS text) ESCAPE '\\'
                               ))
                        ORDER BY i.name_vi ASC, i.id ASC
                        """,
                countQuery = """
                        SELECT COUNT(*)
                        FROM ingredient i
                        WHERE (CAST(:qPattern AS text) IS NULL
                               OR LOWER(i.id) LIKE CAST(:qPattern AS text) ESCAPE '\\'
                               OR LOWER(btrim(regexp_replace(normalize(i.name_vi, NFC), E'[\\u0009\\u000A\\u000B\\u000C\\u000D\\u0020\\u00A0\\u1680\\u2000-\\u200A\\u2028\\u2029\\u202F\\u205F\\u3000\\uFEFF]+', ' ', 'g'))) LIKE CAST(:qPattern AS text) ESCAPE '\\'
                               OR LOWER(btrim(regexp_replace(normalize(i.name_en, NFC), E'[\\u0009\\u000A\\u000B\\u000C\\u000D\\u0020\\u00A0\\u1680\\u2000-\\u200A\\u2028\\u2029\\u202F\\u205F\\u3000\\uFEFF]+', ' ', 'g'))) LIKE CAST(:qPattern AS text) ESCAPE '\\'
                               OR EXISTS (
                                   SELECT 1 FROM ingredient_alias ia
                                   WHERE ia.ingredient_id = i.id
                                     AND LOWER(btrim(regexp_replace(normalize(ia.alias, NFC), E'[\\u0009\\u000A\\u000B\\u000C\\u000D\\u0020\\u00A0\\u1680\\u2000-\\u200A\\u2028\\u2029\\u202F\\u205F\\u3000\\uFEFF]+', ' ', 'g'))) LIKE CAST(:qPattern AS text) ESCAPE '\\'
                               ))
                        """,
                nativeQuery = true)
        Page<AdminIngredientRow> findAdminIngredientsPage(@Param("qPattern") String qPattern, Pageable pageable);

        @Query(
                value = """
                        SELECT ia.ingredient_id AS "ingredientId", ia.alias AS alias
                        FROM ingredient_alias ia
                        WHERE ia.ingredient_id IN (:ids)
                        ORDER BY ia.alias ASC, ia.id ASC
                        """,
                nativeQuery = true)
        List<IngredientAliasRow> findAliasesByIngredientIds(@Param("ids") Collection<String> ids);

        @Query(
                value = """
                        SELECT ri.ingredient_id AS "ingredientId", COUNT(DISTINCT ri.recipe_id) AS "recipeCount"
                        FROM recipe_ingredient ri
                        WHERE ri.ingredient_id IN (:ids)
                        GROUP BY ri.ingredient_id
                        """,
                nativeQuery = true)
        List<IngredientRecipeCountRow> countDistinctRecipesByIngredientIds(@Param("ids") Collection<String> ids);

        @Query(value = "SELECT COUNT(DISTINCT recipe_id) FROM recipe_ingredient WHERE ingredient_id = :id", nativeQuery = true)
        long countDistinctRecipesByIngredientId(@Param("id") String id);
    }
}
