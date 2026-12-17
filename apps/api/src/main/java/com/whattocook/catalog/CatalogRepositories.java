package com.whattocook.catalog;

import java.util.List;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;

/** Gom các repository danh mục; mỗi interface nằm cùng file cho gọn ở bản đầu. */
public final class CatalogRepositories {
    private CatalogRepositories() {}

    public interface CuisineRepository extends JpaRepository<Cuisine, String> {}

    public interface UnitRepository extends JpaRepository<Unit, String> {}

    public interface IngredientRepository extends JpaRepository<Ingredient, String> {
        @Query("select distinct i from Ingredient i left join fetch i.aliases")
        List<Ingredient> findAllWithAliases();
    }
}
