package com.whattocook.admin;

import com.whattocook.analytics.ViewAnalyticsService;
import com.whattocook.analytics.ViewAnalyticsService.DashboardViewsSummary;
import com.whattocook.catalog.CatalogRepositories.CatalogCountsRow;
import com.whattocook.catalog.CatalogRepositories.UnitRepository;
import com.whattocook.recipe.RecipeAdminRepository;
import com.whattocook.recipe.RecipeAdminRepository.AdminRecipeSummaryRow;
import com.whattocook.recipe.RecipeAdminRepository.RecipeStatusCountRow;
import java.util.List;
import org.springframework.beans.factory.annotation.Autowired;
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
    private final ViewAnalyticsService viewAnalyticsService;

    public AdminDashboardBlockReader(
            RecipeAdminRepository recipeAdminRepository, UnitRepository unitRepository) {
        this(recipeAdminRepository, unitRepository, null);
    }

    @Autowired
    public AdminDashboardBlockReader(
            RecipeAdminRepository recipeAdminRepository,
            UnitRepository unitRepository,
            ViewAnalyticsService viewAnalyticsService) {
        this.recipeAdminRepository = recipeAdminRepository;
        this.unitRepository = unitRepository;
        this.viewAnalyticsService = viewAnalyticsService;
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

    @Transactional(readOnly = true, propagation = Propagation.REQUIRES_NEW)
    public DashboardViewsSummary loadViewsSummary(int windowDays) {
        if (viewAnalyticsService == null) {
            return null;
        }
        return viewAnalyticsService.loadDashboardViewsSummary(windowDays);
    }
}
