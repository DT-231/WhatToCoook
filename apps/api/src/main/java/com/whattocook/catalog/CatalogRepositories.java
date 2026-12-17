package com.whattocook.catalog;

import java.util.List;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;

/** Gom các repository danh mục; mỗi interface nằm cùng file cho gọn ở bản đầu. */
public final class CatalogRepositories {
    private CatalogRepositories() {}

    public interface RefProjection {
        String getKind();

        String getId();

        String getNameVi();

        String getNameEn();
    }

    public interface CuisineRepository extends JpaRepository<Cuisine, String> {}

    public interface UnitRepository extends JpaRepository<Unit, String> {
        @Query(
                value = """
                        SELECT 'U' AS kind, id, name_vi AS "nameVi", name_en AS "nameEn" FROM unit
                        UNION ALL
                        SELECT 'C' AS kind, id, name_vi AS "nameVi", name_en AS "nameEn" FROM cuisine
                        """,
                nativeQuery = true)
        List<RefProjection> findAllUnitsAndCuisines();
    }

    public interface IngredientRepository extends JpaRepository<Ingredient, String> {
        @Query("select distinct i from Ingredient i left join fetch i.aliases")
        List<Ingredient> findAllWithAliases();
    }
}
