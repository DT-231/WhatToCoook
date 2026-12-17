package com.whattocook.recipe;

import java.util.List;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface RecipeRepository extends JpaRepository<Recipe, String> {

    /** Chỉ món đã duyệt mới được lộ ra public. */
    List<Recipe> findByStatus(RecipeStatus status);

    Optional<Recipe> findByIdAndStatus(String id, RecipeStatus status);

    @Query("select distinct r from Recipe r left join fetch r.ingredients where r.status = :status order by r.id asc")
    List<Recipe> findAllByStatusWithIngredients(@Param("status") RecipeStatus status);

    @Query("select distinct r from Recipe r left join fetch r.ingredients where r.status = :status and r.cuisineId = :cuisineId order by r.id asc")
    List<Recipe> findAllByStatusAndCuisineIdWithIngredients(
            @Param("status") RecipeStatus status, @Param("cuisineId") String cuisineId);
}
