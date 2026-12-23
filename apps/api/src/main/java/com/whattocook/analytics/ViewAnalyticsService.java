package com.whattocook.analytics;

import com.whattocook.admin.AdminDashboardController.DashboardTopRecipeDto;
import com.whattocook.analytics.AnalyticsTimeSupport.DateRange;
import com.whattocook.analytics.AnalyticsTimeSupport.UtcBounds;
import com.whattocook.catalog.CatalogController.Name;
import com.whattocook.catalog.CatalogController.RefDto;
import com.whattocook.common.AdminQuerySupport;
import com.whattocook.recipe.RecipePublicService;
import com.whattocook.recipe.RecipeRepository;
import java.sql.PreparedStatement;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.ErrorResponseException;

/**
 * Ghi nhận lượt xem công khai nguyên tử trên PostgreSQL (kiểm approved, chống trùng 30 phút,
 * dọn khóa hết hạn, trần bảng dedupe) và tổng hợp báo cáo theo ngày lịch Asia/Ho_Chi_Minh.
 */
@Service
public class ViewAnalyticsService {

    static final long ANALYTICS_DEDUPE_LOCK_KEY = 0x5754435F414E4C31L;

    private static final Logger log = LoggerFactory.getLogger(ViewAnalyticsService.class);

    public enum RecordOutcome {
        COUNTED,
        DEDUPED,
        NOT_PUBLIC,
        DISABLED,
        DEDUPE_CAP_REACHED
    }

    public record DailyViewBucketDto(LocalDate date, Instant periodStartUtc, long views) {}

    public record TopRecipeViewsDto(
            String id, String title, String status, RefDto cuisine, Long views, String measurementStatus) {}

    public record AnalyticsOverviewDto(
            Instant generatedAt,
            String timezone,
            LocalDate from,
            LocalDate to,
            Instant rangeStartUtc,
            Instant rangeEndUtcExclusive,
            String measurementStatus,
            Long totalViews,
            List<DailyViewBucketDto> daily,
            List<TopRecipeViewsDto> topRecipes) {

        public AnalyticsOverviewDto {
            daily = daily == null ? List.of() : List.copyOf(daily);
            topRecipes = topRecipes == null ? List.of() : List.copyOf(topRecipes);
        }
    }

    public record AnalyticsRecipeSummaryDto(
            String id, String title, String status, RefDto cuisine, Instant updatedAt) {}

    public record RecipeAnalyticsDetailDto(
            Instant generatedAt,
            String timezone,
            LocalDate from,
            LocalDate to,
            Instant rangeStartUtc,
            Instant rangeEndUtcExclusive,
            AnalyticsRecipeSummaryDto recipe,
            String measurementStatus,
            Long totalViews,
            List<DailyViewBucketDto> daily) {

        public RecipeAnalyticsDetailDto {
            daily = daily == null ? List.of() : List.copyOf(daily);
        }
    }

    public record RecipeViews7dSnapshot(
            boolean trackingActive,
            Map<String, Long> periodViewsByRecipeId,
            Set<String> recipesWithLifetimeViews) {

        public Long viewsFor(String recipeId, String status) {
            if (!trackingActive) {
                return null;
            }
            if ("approved".equals(status) || recipesWithLifetimeViews.contains(recipeId)) {
                return periodViewsByRecipeId.getOrDefault(recipeId, 0L);
            }
            return null;
        }
    }

    public record DashboardViewsSummary(
            String status,
            int windowDays,
            String timezone,
            Instant rangeStartUtc,
            Instant rangeEndUtcExclusive,
            Long totalViews,
            List<DashboardTopRecipeDto> topRecipes) {}

    private final JdbcTemplate jdbc;
    private final NamedParameterJdbcTemplate namedJdbc;
    private final Clock clock;
    private final boolean analyticsEnabled;
    private final Duration dedupeWindow;
    private final long maxDedupeEntries;
    private final int cleanupBatchSize;
    private final int defaultWindowDays;
    private final int maxRangeDays;
    private final int defaultTopLimit;
    private final int maxTopLimit;

    @Autowired
    public ViewAnalyticsService(
            JdbcTemplate jdbc,
            NamedParameterJdbcTemplate namedJdbc,
            Clock clock,
            @Value("${whattocook.analytics.enabled:true}") boolean analyticsEnabled,
            @Value("${whattocook.analytics.dedupe.window:30m}") Duration dedupeWindow,
            @Value("${whattocook.analytics.dedupe.max-entries:50000}") long maxDedupeEntries,
            @Value("${whattocook.analytics.dedupe.cleanup-batch-size:5000}") int cleanupBatchSize,
            @Value("${whattocook.analytics.report.default-window-days:7}") int defaultWindowDays,
            @Value("${whattocook.analytics.report.max-range-days:90}") int maxRangeDays,
            @Value("${whattocook.analytics.report.default-top-limit:20}") int defaultTopLimit,
            @Value("${whattocook.analytics.report.max-top-limit:100}") int maxTopLimit) {
        if (dedupeWindow == null || dedupeWindow.isZero() || dedupeWindow.isNegative()) {
            throw new IllegalArgumentException("whattocook.analytics.dedupe.window phải > 0");
        }
        if (maxDedupeEntries < 1) {
            throw new IllegalArgumentException("whattocook.analytics.dedupe.max-entries phải >= 1");
        }
        if (cleanupBatchSize < 1) {
            throw new IllegalArgumentException("whattocook.analytics.dedupe.cleanup-batch-size phải >= 1");
        }
        if (maxRangeDays < 1 || defaultWindowDays < 1 || defaultWindowDays > maxRangeDays) {
            throw new IllegalArgumentException("Cấu hình cửa sổ báo cáo analytics không hợp lệ");
        }
        if (maxTopLimit < 1 || defaultTopLimit < 1 || defaultTopLimit > maxTopLimit) {
            throw new IllegalArgumentException("Cấu hình giới hạn danh sách analytics không hợp lệ");
        }
        this.jdbc = Objects.requireNonNull(jdbc, "jdbc");
        this.namedJdbc = Objects.requireNonNull(namedJdbc, "namedJdbc");
        this.clock = Objects.requireNonNull(clock, "clock");
        this.analyticsEnabled = analyticsEnabled;
        this.dedupeWindow = dedupeWindow;
        this.maxDedupeEntries = maxDedupeEntries;
        this.cleanupBatchSize = cleanupBatchSize;
        this.defaultWindowDays = defaultWindowDays;
        this.maxRangeDays = maxRangeDays;
        this.defaultTopLimit = defaultTopLimit;
        this.maxTopLimit = maxTopLimit;
    }

    public int getDefaultWindowDays() {
        return defaultWindowDays;
    }

    public int getMaxRangeDays() {
        return maxRangeDays;
    }

    public int getDefaultTopLimit() {
        return defaultTopLimit;
    }

    public int getMaxTopLimit() {
        return maxTopLimit;
    }

    public DateRange defaultDateRange() {
        return AnalyticsTimeSupport.defaultRange(clock.instant(), defaultWindowDays);
    }

    @Transactional
    public RecordOutcome recordPublicView(String recipeId, String sessionKey) {
        if (!analyticsEnabled) {
            return RecordOutcome.DISABLED;
        }
        // Khóa chia sẻ theo thứ tự post -> recipe -> advisory lock (lấy cuối) trong một transaction
        // và giữ khóa hàng tới hết để khớp thứ tự với trigger xóa member (QA-02), tránh head-of-line
        // trên advisory (QA-03) và ngăn writer non-public commit trước khi ghi xong dedupe/daily (QA-05).
        Boolean postAllowsPublic = jdbc.query(
                "SELECT (p.visibility = 'public' AND p.status = 'published') FROM post p WHERE p.recipe_id = ? FOR SHARE",
                rs -> rs.next() ? rs.getBoolean(1) : Boolean.TRUE,
                recipeId);
        if (!Boolean.TRUE.equals(postAllowsPublic)) {
            return RecordOutcome.NOT_PUBLIC;
        }

        Boolean recipeApproved = jdbc.query(
                "SELECT (r.status = 'approved') FROM recipe r WHERE r.id = ? FOR SHARE",
                rs -> rs.next() ? rs.getBoolean(1) : Boolean.FALSE,
                recipeId);
        if (!Boolean.TRUE.equals(recipeApproved)) {
            return RecordOutcome.NOT_PUBLIC;
        }

        jdbc.query(
                "SELECT pg_advisory_xact_lock(?)",
                (PreparedStatement ps) -> ps.setLong(1, ANALYTICS_DEDUPE_LOCK_KEY),
                rs -> null);

        Instant now = clock.instant();
        Timestamp nowTs = Timestamp.from(now);
        jdbc.update("DELETE FROM recipe_view_dedupe WHERE expires_at <= ?", nowTs);

        Integer existing = jdbc.query(
                "SELECT 1 FROM recipe_view_dedupe WHERE session_key = ? AND recipe_id = ?",
                rs -> rs.next() ? 1 : null,
                sessionKey,
                recipeId);
        if (existing != null) {
            return RecordOutcome.DEDUPED;
        }

        Long activeCount = jdbc.queryForObject("SELECT COUNT(*) FROM recipe_view_dedupe", Long.class);
        if (activeCount != null && activeCount >= maxDedupeEntries) {
            log.warn("Analytics dedupe hard cap reached ({}), dropping view count", maxDedupeEntries);
            return RecordOutcome.DEDUPE_CAP_REACHED;
        }

        Timestamp expiresAtTs = Timestamp.from(now.plus(dedupeWindow));
        int inserted = jdbc.update(
                """
                INSERT INTO recipe_view_dedupe (session_key, recipe_id, expires_at)
                SELECT ?, ?, ?
                WHERE EXISTS (
                    SELECT 1 FROM recipe r
                    WHERE r.id = ? AND r.status = 'approved' AND """
                        + RecipeRepository.PUBLIC_POST_FILTER_SQL
                        + """
                )
                """,
                sessionKey,
                recipeId,
                expiresAtTs,
                recipeId);
        if (inserted == 0) {
            return RecordOutcome.NOT_PUBLIC;
        }

        Timestamp periodStartTs = Timestamp.from(AnalyticsTimeSupport.periodStartUtcFor(now));
        jdbc.update(
                """
                INSERT INTO recipe_view_daily (recipe_id, period_start_utc, views)
                VALUES (?, ?, 1)
                ON CONFLICT (recipe_id, period_start_utc)
                DO UPDATE SET views = recipe_view_daily.views + 1
                """,
                recipeId,
                periodStartTs);
        return RecordOutcome.COUNTED;
    }

    @Transactional
    public int purgeExpiredDedupeEntries() {
        jdbc.query(
                "SELECT pg_advisory_xact_lock(?)",
                (PreparedStatement ps) -> ps.setLong(1, ANALYTICS_DEDUPE_LOCK_KEY),
                rs -> null);
        return jdbc.update(
                """
                DELETE FROM recipe_view_dedupe
                WHERE ctid IN (
                    SELECT ctid
                    FROM recipe_view_dedupe
                    WHERE expires_at <= ?
                    ORDER BY expires_at ASC
                    LIMIT ?
                )
                """,
                Timestamp.from(clock.instant()),
                cleanupBatchSize);
    }

    @Transactional(readOnly = true)
    public RecipeViews7dSnapshot loadRecipeViews7d(Collection<String> recipeIds) {
        if (!analyticsEnabled || recipeIds == null || recipeIds.isEmpty() || !hasAnyRecordedViews()) {
            return new RecipeViews7dSnapshot(false, Map.of(), Set.of());
        }
        DateRange range = defaultDateRange();
        UtcBounds bounds = AnalyticsTimeSupport.toUtcBounds(range.from(), range.to());
        MapSqlParameterSource params = new MapSqlParameterSource()
                .addValue("startUtc", Timestamp.from(bounds.startUtc()))
                .addValue("endUtc", Timestamp.from(bounds.endUtcExclusive()))
                .addValue("ids", List.copyOf(recipeIds));

        Map<String, Long> periodViews = new HashMap<>();
        Set<String> withLifetime = new HashSet<>();
        namedJdbc.query(
                """
                SELECT recipe_id,
                       SUM(CASE WHEN period_start_utc >= :startUtc AND period_start_utc < :endUtc THEN views ELSE 0 END) AS period_views
                FROM recipe_view_daily
                WHERE recipe_id IN (:ids)
                GROUP BY recipe_id
                """,
                params,
                rs -> {
                    String id = rs.getString("recipe_id");
                    withLifetime.add(id);
                    periodViews.put(id, rs.getLong("period_views"));
                });
        return new RecipeViews7dSnapshot(true, Map.copyOf(periodViews), Set.copyOf(withLifetime));
    }

    @Transactional(readOnly = true)
    public AnalyticsOverviewDto getOverview(LocalDate from, LocalDate to, int limit) {
        Instant generatedAt = clock.instant().truncatedTo(ChronoUnit.MILLIS);
        UtcBounds bounds = AnalyticsTimeSupport.toUtcBounds(from, to);
        boolean measured = analyticsEnabled && hasAnyRecordedViews();

        List<TopRecipeViewsDto> topRecipes = jdbc.query(
                """
                SELECT r.id,
                       r.title,
                       r.status,
                       c.id AS cuisine_id,
                       c.name_vi AS cuisine_name_vi,
                       c.name_en AS cuisine_name_en,
                       COALESCE(p.period_views, 0) AS period_views,
                       (l.recipe_id IS NOT NULL) AS has_lifetime
                FROM recipe r
                JOIN cuisine c ON c.id = r.cuisine_id
                LEFT JOIN (
                    SELECT recipe_id, SUM(views) AS period_views
                    FROM recipe_view_daily
                    WHERE period_start_utc >= ? AND period_start_utc < ?
                    GROUP BY recipe_id
                ) p ON p.recipe_id = r.id
                LEFT JOIN (
                    SELECT DISTINCT recipe_id
                    FROM recipe_view_daily
                ) l ON l.recipe_id = r.id
                ORDER BY COALESCE(p.period_views, 0) DESC,
                         CASE WHEN r.status = 'approved' THEN 0 WHEN r.status = 'withdrawn' THEN 1 ELSE 2 END ASC,
                         r.updated_at DESC,
                         r.id ASC
                LIMIT ?
                """,
                (rs, rowNum) -> {
                    String status = rs.getString("status");
                    boolean hasLifetime = rs.getBoolean("has_lifetime");
                    boolean rowMeasured = measured && ("approved".equals(status) || hasLifetime);
                    return new TopRecipeViewsDto(
                            rs.getString("id"),
                            rs.getString("title"),
                            status,
                            new RefDto(
                                    rs.getString("cuisine_id"),
                                    new Name(rs.getString("cuisine_name_vi"), rs.getString("cuisine_name_en"))),
                            rowMeasured ? rs.getLong("period_views") : null,
                            rowMeasured ? "ok" : "unmeasured");
                },
                Timestamp.from(bounds.startUtc()),
                Timestamp.from(bounds.endUtcExclusive()),
                limit);

        if (!measured) {
            return new AnalyticsOverviewDto(
                    generatedAt,
                    AnalyticsTimeSupport.REPORT_TIMEZONE,
                    from,
                    to,
                    bounds.startUtc(),
                    bounds.endUtcExclusive(),
                    "unmeasured",
                    null,
                    List.of(),
                    topRecipes);
        }

        Map<Instant, Long> countsByPeriod = new HashMap<>();
        jdbc.query(
                """
                SELECT period_start_utc, SUM(views) AS views
                FROM recipe_view_daily
                WHERE period_start_utc >= ? AND period_start_utc < ?
                GROUP BY period_start_utc
                """,
                rs -> {
                    countsByPeriod.put(
                            rs.getTimestamp("period_start_utc").toInstant(),
                            rs.getLong("views"));
                },
                Timestamp.from(bounds.startUtc()),
                Timestamp.from(bounds.endUtcExclusive()));

        List<DailyViewBucketDto> daily = buildDailyBuckets(from, to, countsByPeriod);
        long totalViews = daily.stream().mapToLong(DailyViewBucketDto::views).sum();
        return new AnalyticsOverviewDto(
                generatedAt,
                AnalyticsTimeSupport.REPORT_TIMEZONE,
                from,
                to,
                bounds.startUtc(),
                bounds.endUtcExclusive(),
                "ok",
                totalViews,
                daily,
                topRecipes);
    }

    @Transactional(readOnly = true)
    public RecipeAnalyticsDetailDto getRecipeDetail(String recipeId, LocalDate from, LocalDate to) {
        if (!RecipePublicService.isLookupCandidate(recipeId)) {
            throw recipeNotFound();
        }
        AnalyticsRecipeSummaryDto recipe = jdbc.query(
                """
                SELECT r.id,
                       r.title,
                       r.status,
                       r.updated_at,
                       c.id AS cuisine_id,
                       c.name_vi AS cuisine_name_vi,
                       c.name_en AS cuisine_name_en
                FROM recipe r
                JOIN cuisine c ON c.id = r.cuisine_id
                WHERE r.id = ?
                """,
                rs -> {
                    if (!rs.next()) {
                        return null;
                    }
                    return new AnalyticsRecipeSummaryDto(
                            rs.getString("id"),
                            rs.getString("title"),
                            rs.getString("status"),
                            new RefDto(
                                    rs.getString("cuisine_id"),
                                    new Name(rs.getString("cuisine_name_vi"), rs.getString("cuisine_name_en"))),
                            rs.getTimestamp("updated_at").toInstant());
                },
                recipeId);
        if (recipe == null) {
            throw recipeNotFound();
        }

        Instant generatedAt = clock.instant().truncatedTo(ChronoUnit.MILLIS);
        UtcBounds bounds = AnalyticsTimeSupport.toUtcBounds(from, to);

        boolean systemMeasured = analyticsEnabled && hasAnyRecordedViews();
        boolean hasLifetime = systemMeasured && Boolean.TRUE.equals(jdbc.queryForObject(
                "SELECT EXISTS (SELECT 1 FROM recipe_view_daily WHERE recipe_id = ?)",
                Boolean.class,
                recipeId));
        boolean recipeMeasured = systemMeasured && ("approved".equals(recipe.status()) || hasLifetime);

        if (!recipeMeasured) {
            return new RecipeAnalyticsDetailDto(
                    generatedAt,
                    AnalyticsTimeSupport.REPORT_TIMEZONE,
                    from,
                    to,
                    bounds.startUtc(),
                    bounds.endUtcExclusive(),
                    recipe,
                    "unmeasured",
                    null,
                    List.of());
        }

        Map<Instant, Long> countsByPeriod = new HashMap<>();
        jdbc.query(
                """
                SELECT period_start_utc, views
                FROM recipe_view_daily
                WHERE recipe_id = ? AND period_start_utc >= ? AND period_start_utc < ?
                """,
                rs -> {
                    countsByPeriod.put(
                            rs.getTimestamp("period_start_utc").toInstant(),
                            rs.getLong("views"));
                },
                recipeId,
                Timestamp.from(bounds.startUtc()),
                Timestamp.from(bounds.endUtcExclusive()));

        List<DailyViewBucketDto> daily = buildDailyBuckets(from, to, countsByPeriod);
        long totalViews = daily.stream().mapToLong(DailyViewBucketDto::views).sum();
        return new RecipeAnalyticsDetailDto(
                generatedAt,
                AnalyticsTimeSupport.REPORT_TIMEZONE,
                from,
                to,
                bounds.startUtc(),
                bounds.endUtcExclusive(),
                recipe,
                "ok",
                totalViews,
                daily);
    }

    public DashboardViewsSummary loadDashboardViewsSummary(int windowDays) {
        DateRange range = AnalyticsTimeSupport.defaultRange(clock.instant(), windowDays);
        UtcBounds bounds = AnalyticsTimeSupport.toUtcBounds(range.from(), range.to());
        if (!analyticsEnabled || !hasAnyRecordedViews()) {
            return new DashboardViewsSummary(
                    "unavailable",
                    windowDays,
                    AnalyticsTimeSupport.REPORT_TIMEZONE,
                    bounds.startUtc(),
                    bounds.endUtcExclusive(),
                    null,
                    List.of());
        }
        Long totalViews = jdbc.queryForObject(
                """
                SELECT COALESCE(SUM(views), 0)
                FROM recipe_view_daily
                WHERE period_start_utc >= ? AND period_start_utc < ?
                """,
                Long.class,
                Timestamp.from(bounds.startUtc()),
                Timestamp.from(bounds.endUtcExclusive()));
        List<DashboardTopRecipeDto> topRecipes = jdbc.query(
                """
                SELECT r.id, r.title, r.status, COALESCE(SUM(v.views), 0) AS views
                FROM recipe r
                JOIN recipe_view_daily v
                  ON v.recipe_id = r.id
                 AND v.period_start_utc >= ?
                 AND v.period_start_utc < ?
                GROUP BY r.id, r.title, r.status, r.updated_at
                ORDER BY views DESC, r.updated_at DESC, r.id ASC
                LIMIT 3
                """,
                (rs, rowNum) -> new DashboardTopRecipeDto(
                        rs.getString("id"),
                        rs.getString("title"),
                        rs.getString("status"),
                        rs.getLong("views")),
                Timestamp.from(bounds.startUtc()),
                Timestamp.from(bounds.endUtcExclusive()));
        return new DashboardViewsSummary(
                "ok",
                windowDays,
                AnalyticsTimeSupport.REPORT_TIMEZONE,
                bounds.startUtc(),
                bounds.endUtcExclusive(),
                totalViews == null ? 0L : totalViews,
                topRecipes);
    }

    private boolean hasAnyRecordedViews() {
        Boolean exists = jdbc.queryForObject("SELECT EXISTS (SELECT 1 FROM recipe_view_daily)", Boolean.class);
        return Boolean.TRUE.equals(exists);
    }

    private static List<DailyViewBucketDto> buildDailyBuckets(
            LocalDate from, LocalDate to, Map<Instant, Long> countsByPeriod) {
        List<LocalDate> dates = AnalyticsTimeSupport.enumerateDates(from, to);
        List<DailyViewBucketDto> daily = new ArrayList<>(dates.size());
        for (LocalDate date : dates) {
            Instant periodStart = AnalyticsTimeSupport.periodStartUtcFor(date);
            daily.add(new DailyViewBucketDto(date, periodStart, countsByPeriod.getOrDefault(periodStart, 0L)));
        }
        return List.copyOf(daily);
    }

    private static ErrorResponseException recipeNotFound() {
        ProblemDetail pd = ProblemDetail.forStatusAndDetail(HttpStatus.NOT_FOUND, "Không tìm thấy công thức");
        pd.setProperty("code", "NOT_FOUND");
        ErrorResponseException ex = new ErrorResponseException(HttpStatus.NOT_FOUND, pd, null);
        ex.getHeaders().set(HttpHeaders.CACHE_CONTROL, AdminQuerySupport.NO_STORE);
        return ex;
    }
}
