package com.whattocook.recipe;

import java.util.List;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;

public interface RecipeRepository extends JpaRepository<Recipe, String> {

    /** Chỉ món đã duyệt mới được lộ ra public. */
    List<Recipe> findByStatus(RecipeStatus status);

    Optional<Recipe> findByIdAndStatus(String id, RecipeStatus status);
}
