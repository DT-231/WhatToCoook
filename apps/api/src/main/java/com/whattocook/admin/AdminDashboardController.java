package com.whattocook.admin;

import com.whattocook.catalog.CatalogController.RefDto;
import com.whattocook.common.AdminQuerySupport;
import java.time.Instant;
import java.util.List;
import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.http.HttpHeaders;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** Endpoint tổng quan admin PO (T18): snapshot nội dung thực tế, không lộ dữ liệu ra public. */
@RestController
@RequestMapping("/api/admin")
@ConditionalOnWebApplication(type = ConditionalOnWebApplication.Type.SERVLET)
public class AdminDashboardController {

    public record DashboardBlock<T>(String status, T data) {
        public static <T> DashboardBlock<T> ok(T data) {
            return new DashboardBlock<>("ok", data);
        }

        public static <T> DashboardBlock<T> error() {
            return new DashboardBlock<>("error", null);
        }
    }

    public record RecipeStatusCountsDto(
            long draft,
            long pendingReview,
            long approved,
            long rejected,
            long withdrawn,
            long total,
            long pendingCount) {}

    public record CatalogCountsDto(long ingredients, long units, long cuisines) {}

    public record RecentRecipeEditDto(
            String id, String title, String status, RefDto cuisine, Instant updatedAt) {}

    public record DashboardTopRecipeDto(String id, String title, String status, long views) {}

    public record DashboardViewsBlock(
            String status,
            int windowDays,
            String timezone,
            Instant rangeStartUtc,
            Instant rangeEndUtcExclusive,
            Long totalViews,
            List<DashboardTopRecipeDto> topRecipes) {

        public DashboardViewsBlock {
            topRecipes = topRecipes == null ? List.of() : List.copyOf(topRecipes);
        }

        public DashboardViewsBlock(String status, int windowDays, String timezone) {
            this(status, windowDays, timezone, null, null, null, List.of());
        }
    }

    public record AdminDashboardResponse(
            Instant generatedAt,
            String timezone,
            DashboardBlock<RecipeStatusCountsDto> recipes,
            DashboardBlock<CatalogCountsDto> catalog,
            DashboardBlock<List<RecentRecipeEditDto>> recentEdits,
            DashboardViewsBlock views) {}

    private final AdminDashboardService adminDashboardService;

    public AdminDashboardController(AdminDashboardService adminDashboardService) {
        this.adminDashboardService = adminDashboardService;
    }

    @GetMapping("/dashboard")
    public ResponseEntity<AdminDashboardResponse> getDashboard() {
        return ResponseEntity.ok()
                .header(HttpHeaders.CACHE_CONTROL, AdminQuerySupport.NO_STORE)
                .body(adminDashboardService.getDashboard());
    }
}
