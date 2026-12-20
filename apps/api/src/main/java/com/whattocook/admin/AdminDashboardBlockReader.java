package com.whattocook.admin;

import com.whattocook.catalog.CatalogRepositories.CatalogCountsRow;
import com.whattocook.catalog.CatalogRepositories.UnitRepository;
import com.whattocook.recipe.RecipeAdminRepository;
import com.whattocook.recipe.RecipeAdminRepository.AdminRecipeSummaryRow;
import com.whattocook.recipe.RecipeAdminRepository.RecipeStatusCountRow;
import java.util.List;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

/**
 * Đọc từng khối số liệu dashboard trong transaction read-only tách biệt
 * để lỗi SQL ở một khối không làm hỏng transaction của các khối còn lại (T18).
 */
@Service
public class AdminDashboardBlockReader {

    private final RecipeAdminRepository recipeAdminRepository;
    private final UnitRepository unitRepository;

    public AdminDashboardBlockReader(
            RecipeAdminRepository recipeAdminRepository, UnitRepository unitRepository) {
        this.recipeAdminRepository = recipeAdminRepository;
        this.unitRepository = unitRepository;
    }

    @Transactional(readOnly = true, propagation = Propagation.REQUIRES_NEW)
    public List<RecipeStatusCountRow> loadRecipeStatusCounts() {
        return recipeAdminRepository.countRecipesByStatus();
    }

    @Transactional(readOnly = true, propagation = Propagation.REQUIRES_NEW)
    public CatalogCountsRow loadCatalogCounts() {
        return unitRepository.countCatalogItems();
    }

    @Transactional(readOnly = true, propagation = Propagation.REQUIRES_NEW)
    public List<AdminRecipeSummaryRow> loadRecentRecipes(int limit) {
        return recipeAdminRepository.findRecentAdminRecipes(limit);
    }
}
