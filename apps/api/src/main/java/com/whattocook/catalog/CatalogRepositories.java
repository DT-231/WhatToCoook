package com.whattocook.catalog;

import org.springframework.data.jpa.repository.JpaRepository;

/** Gom các repository danh mục; mỗi interface nằm cùng file cho gọn ở bản đầu. */
public final class CatalogRepositories {
    private CatalogRepositories() {}

    public interface CuisineRepository extends JpaRepository<Cuisine, String> {}

    public interface UnitRepository extends JpaRepository<Unit, String> {}

    public interface IngredientRepository extends JpaRepository<Ingredient, String> {}
}
