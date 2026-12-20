package com.whattocook.admin;

import com.whattocook.admin.AdminDashboardController.AdminDashboardResponse;
import com.whattocook.admin.AdminDashboardController.CatalogCountsDto;
import com.whattocook.admin.AdminDashboardController.DashboardBlock;
import com.whattocook.admin.AdminDashboardController.DashboardViewsBlock;
import com.whattocook.admin.AdminDashboardController.RecentRecipeEditDto;
import com.whattocook.admin.AdminDashboardController.RecipeStatusCountsDto;
import com.whattocook.analytics.ViewAnalyticsService.DashboardViewsSummary;
import com.whattocook.catalog.CatalogController.Name;
import com.whattocook.catalog.CatalogController.RefDto;
import com.whattocook.catalog.CatalogRepositories.CatalogCountsRow;
import com.whattocook.recipe.RecipeAdminRepository.AdminRecipeSummaryRow;
import com.whattocook.recipe.RecipeAdminRepository.RecipeStatusCountRow;
import com.whattocook.recipe.RecipeStatus;
import java.time.Clock;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.EnumMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

/** Tổng hợp snapshot tổng quan admin PO theo T18; lỗi từng khối không làm khối khác thành 0. */
@Service
public class AdminDashboardService {

    public static final String REPORT_TIMEZONE = "Asia/Ho_Chi_Minh";
    public static final int DEFAULT_RECENT_LIMIT = 5;
    public static final int MAX_RECENT_LIMIT = 20;
    public static final int DEFAULT_VIEWS_WINDOW_DAYS = 7;

    private static final Logger log = LoggerFactory.getLogger(AdminDashboardService.class);

    private final AdminDashboardBlockReader blockReader;
    private final Clock clock;
    private final int recentLimit;

    public AdminDashboardService(
            AdminDashboardBlockReader blockReader,
            Clock clock,
            @Value("${whattocook.admin.dashboard.recent-limit:" + DEFAULT_RECENT_LIMIT + "}") int recentLimit) {
        if (recentLimit <= 0 || recentLimit > MAX_RECENT_LIMIT) {
            throw new IllegalArgumentException(
                    "whattocook.admin.dashboard.recent-limit must be between 1 and " + MAX_RECENT_LIMIT);
        }
        this.blockReader = blockReader;
        this.clock = clock;
        this.recentLimit = recentLimit;
    }

    public AdminDashboardResponse getDashboard() {
        Instant generatedAt = clock.instant().truncatedTo(ChronoUnit.MILLIS);
        DashboardBlock<RecipeStatusCountsDto> recipes = loadRecipesBlock();
        DashboardBlock<CatalogCountsDto> catalog = loadCatalogBlock();
        DashboardBlock<List<RecentRecipeEditDto>> recentEdits = loadRecentEditsBlock();
        DashboardViewsBlock views = loadViewsBlock();
        return new AdminDashboardResponse(generatedAt, REPORT_TIMEZONE, recipes, catalog, recentEdits, views);
    }

    private DashboardViewsBlock loadViewsBlock() {
        try {
            DashboardViewsSummary summary = blockReader.loadViewsSummary(DEFAULT_VIEWS_WINDOW_DAYS);
            if (summary == null) {
                return new DashboardViewsBlock("unavailable", DEFAULT_VIEWS_WINDOW_DAYS, REPORT_TIMEZONE);
            }
            return new DashboardViewsBlock(
                    summary.status(),
                    summary.windowDays(),
                    summary.timezone(),
                    summary.rangeStartUtc(),
                    summary.rangeEndUtcExclusive(),
                    summary.totalViews(),
                    summary.topRecipes());
        } catch (RuntimeException ex) {
            log.warn("Admin dashboard views unavailable: {}", ex.getClass().getSimpleName());
            return new DashboardViewsBlock("error", DEFAULT_VIEWS_WINDOW_DAYS, REPORT_TIMEZONE);
        }
    }

    private DashboardBlock<RecipeStatusCountsDto> loadRecipesBlock() {
        try {
            List<RecipeStatusCountRow> rows = blockReader.loadRecipeStatusCounts();
            if (rows == null) {
                return DashboardBlock.error();
            }
            Map<RecipeStatus, Long> counts = new EnumMap<>(RecipeStatus.class);
            for (RecipeStatus status : RecipeStatus.values()) {
                counts.put(status, 0L);
            }
            for (RecipeStatusCountRow row : rows) {
                if (row == null || row.getStatus() == null) {
                    continue;
                }
                RecipeStatus status = RecipeStatus.valueOf(row.getStatus().trim().toUpperCase(Locale.ROOT));
                counts.put(status, row.getCount());
            }
            long draft = counts.get(RecipeStatus.DRAFT);
            long pendingReview = counts.get(RecipeStatus.PENDING_REVIEW);
            long approved = counts.get(RecipeStatus.APPROVED);
            long rejected = counts.get(RecipeStatus.REJECTED);
            long withdrawn = counts.get(RecipeStatus.WITHDRAWN);
            long total = draft + pendingReview + approved + rejected + withdrawn;
            return DashboardBlock.ok(new RecipeStatusCountsDto(
                    draft, pendingReview, approved, rejected, withdrawn, total, pendingReview));
        } catch (RuntimeException ex) {
            log.warn("Admin dashboard recipe counts unavailable: {}", ex.getClass().getSimpleName());
            return DashboardBlock.error();
        }
    }

    private DashboardBlock<CatalogCountsDto> loadCatalogBlock() {
        try {
            CatalogCountsRow row = blockReader.loadCatalogCounts();
            if (row == null) {
                return DashboardBlock.error();
            }
            return DashboardBlock.ok(new CatalogCountsDto(
                    row.getIngredients(), row.getUnits(), row.getCuisines()));
        } catch (RuntimeException ex) {
            log.warn("Admin dashboard catalog counts unavailable: {}", ex.getClass().getSimpleName());
            return DashboardBlock.error();
        }
    }

    private DashboardBlock<List<RecentRecipeEditDto>> loadRecentEditsBlock() {
        try {
            List<AdminRecipeSummaryRow> rows = blockReader.loadRecentRecipes(recentLimit);
            if (rows == null) {
                return DashboardBlock.error();
            }
            List<RecentRecipeEditDto> items = rows.stream()
                    .map(row -> new RecentRecipeEditDto(
                            row.getId(),
                            row.getTitle(),
                            row.getStatus(),
                            new RefDto(
                                    row.getCuisineId(),
                                    new Name(row.getCuisineNameVi(), row.getCuisineNameEn())),
                            row.getUpdatedAt()))
                    .toList();
            return DashboardBlock.ok(items);
        } catch (RuntimeException ex) {
            log.warn("Admin dashboard recent edits unavailable: {}", ex.getClass().getSimpleName());
            return DashboardBlock.error();
        }
    }
}
