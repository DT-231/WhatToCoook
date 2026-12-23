package com.whattocook.analytics;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.user;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.whattocook.AbstractPostgresIT;
import jakarta.servlet.http.Cookie;
import java.lang.reflect.Proxy;
import java.sql.Connection;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.TimeZone;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Consumer;
import javax.sql.DataSource;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.BeansException;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.config.BeanDefinition;
import org.springframework.beans.factory.config.BeanPostProcessor;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.context.annotation.Primary;
import org.springframework.context.annotation.Role;
import org.springframework.dao.DataAccessException;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.scheduling.config.ScheduledTask;
import org.springframework.scheduling.config.ScheduledTaskHolder;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.transaction.support.TransactionTemplate;

@AutoConfigureMockMvc
@Import(ContentAnalyticsIT.AnalyticsTestConfig.class)
class ContentAnalyticsIT extends AbstractPostgresIT {

    static final class AdjustableClock extends Clock {
        private final AtomicReference<Instant> current =
                new AtomicReference<>(Instant.parse("2026-12-20T12:00:00Z"));

        void set(Instant instant) {
            current.set(instant);
        }

        void advance(Duration delta) {
            current.updateAndGet(now -> now.plus(delta));
        }

        @Override
        public ZoneId getZone() {
            return ZoneOffset.UTC;
        }

        @Override
        public Clock withZone(ZoneId zone) {
            return this;
        }

        @Override
        public Instant instant() {
            return current.get();
        }
    }

    static final class SqlHook {
        private final AtomicReference<Consumer<String>> onPrepare = new AtomicReference<>();

        void setOnPrepare(Consumer<String> hook) {
            onPrepare.set(hook);
        }

        void clear() {
            onPrepare.set(null);
        }

        void beforePrepare(String sql) {
            Consumer<String> hook = onPrepare.get();
            if (hook != null && sql != null) {
                hook.accept(sql);
            }
        }
    }

    @TestConfiguration
    static class AnalyticsTestConfig {
        @Bean
        @Primary
        AdjustableClock adjustableAnalyticsClock() {
            return new AdjustableClock();
        }

        @Bean
        @Role(BeanDefinition.ROLE_INFRASTRUCTURE)
        static SqlHook analyticsSqlHook() {
            return new SqlHook();
        }

        @Bean
        static BeanPostProcessor analyticsDataSourcePostProcessor(SqlHook analyticsSqlHook) {
            return new BeanPostProcessor() {
                @Override
                public Object postProcessAfterInitialization(Object bean, String beanName) throws BeansException {
                    if (!(bean instanceof DataSource delegate)) {
                        return bean;
                    }
                    return Proxy.newProxyInstance(
                            DataSource.class.getClassLoader(),
                            new Class<?>[] {DataSource.class},
                            (proxy, method, args) -> {
                                Object result = method.invoke(delegate, args);
                                if ("getConnection".equals(method.getName()) && result instanceof Connection conn) {
                                    return wrapConnection(conn, analyticsSqlHook);
                                }
                                return result;
                            });
                }

                private static Connection wrapConnection(Connection conn, SqlHook hook) {
                    return (Connection) Proxy.newProxyInstance(
                            Connection.class.getClassLoader(),
                            new Class<?>[] {Connection.class},
                            (proxy, method, args) -> {
                                if (("prepareStatement".equals(method.getName())
                                                || "prepareCall".equals(method.getName()))
                                        && args != null
                                        && args.length > 0
                                        && args[0] instanceof String sql) {
                                    hook.beforePrepare(sql);
                                }
                                return method.invoke(conn, args);
                            });
                }
            };
        }
    }

    @Autowired MockMvc mvc;
    @Autowired JdbcTemplate jdbc;
    @Autowired ObjectMapper objectMapper;
    @Autowired AdjustableClock clock;
    @Autowired SqlHook sqlHook;
    @Autowired ViewAnalyticsService analyticsService;
    @Autowired ViewEventRateLimiter rateLimiter;
    @Autowired TransactionTemplate transactionTemplate;
    @Autowired ScheduledTaskHolder scheduledTaskHolder;

    @BeforeEach
    void setUp() {
        sqlHook.clear();
        clock.advance(Duration.ofDays(30));
        cleanDatabase();
        seedRecipes();
    }

    @AfterEach
    void tearDown() {
        sqlHook.clear();
        cleanDatabase();
        clock.advance(Duration.ofMinutes(5));
        rateLimiter.purgeExpired();
    }

    private void cleanDatabase() {
        jdbc.update("DELETE FROM recipe_view_dedupe");
        jdbc.update("DELETE FROM recipe_view_daily");
        jdbc.update("DELETE FROM recipe_step");
        jdbc.update("DELETE FROM recipe_ingredient");
        jdbc.update("DELETE FROM recipe");
        jdbc.update("DELETE FROM ingredient_alias");
        jdbc.update("DELETE FROM ingredient");
        jdbc.update("DELETE FROM unit");
        jdbc.update("DELETE FROM cuisine");
        jdbc.update("DELETE FROM audit_log");
    }

    private void seedRecipes() {
        jdbc.update("INSERT INTO cuisine (id, name_vi, name_en, version) VALUES ('viet', 'Việt Nam', 'Vietnamese', 0)");
        jdbc.update("INSERT INTO unit (id, name_vi, name_en, version) VALUES ('piece', 'quả', 'piece', 0)");
        jdbc.update("INSERT INTO ingredient (id, name_vi, name_en, default_available, version) VALUES ('egg', 'Trứng', 'Egg', false, 0)");

        insertRecipe("r-approved-1", "Canh cà chua trứng", "approved");
        insertRecipe("r-approved-2", "Trứng ốp la", "approved");
        insertRecipe("r-draft-1", "Món nháp 1", "draft");
        insertRecipe("r-pending-1", "Món chờ duyệt", "pending_review");
        insertRecipe("r-rejected-1", "Món bị từ chối", "rejected");
        insertRecipe("r-withdrawn-1", "Món đã rút", "withdrawn");
    }

    private void insertRecipe(String id, String title, String status) {
        jdbc.update(
                """
                INSERT INTO recipe (id, title, language, cuisine_id, servings, status, review_notes, version, updated_at)
                VALUES (?, ?, 'vi', 'viet', 2, ?, 'Ghi chú nội bộ nhạy cảm', 0, ?)
                """,
                id,
                title,
                status,
                Timestamp.from(Instant.parse("2026-12-20T10:00:00Z")));
        jdbc.update(
                """
                INSERT INTO recipe_ingredient (recipe_id, ingredient_id, amount_text, unit_id, role, optional, position)
                VALUES (?, 'egg', '2', 'piece', 'main', false, 0)
                """,
                id);
        jdbc.update("INSERT INTO recipe_step (recipe_id, position, content) VALUES (?, 0, 'Nấu chín.')", id);
    }

    @Test
    void enforcesAdminAuth401403AndViewEventCsrfAndNoSessionDisclosure() throws Exception {
        mvc.perform(get("/api/admin/analytics/recipes"))
                .andExpect(status().isUnauthorized())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.code").value("UNAUTHORIZED"));

        mvc.perform(get("/api/admin/analytics/recipes").with(user("member").roles("USER")))
                .andExpect(status().isForbidden())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.code").value("FORBIDDEN"));

        mvc.perform(get("/api/admin/analytics/recipes/r-approved-1").with(user("member").roles("USER")))
                .andExpect(status().isForbidden());

        // POST view without CSRF -> 403 FORBIDDEN
        mvc.perform(post("/api/public/events/view")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"recipeId\":\"r-approved-1\",\"sessionId\":\"sess-csrf-check-1\"}"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("FORBIDDEN"));

        mvc.perform(get("/api/admin/analytics/recipes/does-not-exist").with(user("admin").roles("ADMIN")))
                .andExpect(status().isNotFound())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.code").value("NOT_FOUND"));
    }

    @Test
    void aggregatesVnCalendarDaysStoredInUtcAcrossBoundariesAndJvmTimezones() throws Exception {
        TimeZone original = TimeZone.getDefault();
        try {
            TimeZone.setDefault(TimeZone.getTimeZone("America/Los_Angeles"));

            // Outside 7-day range (VN 2026-12-14 -> 16:59:59Z on Dec 14)
            clock.set(Instant.parse("2026-12-14T16:59:59Z"));
            postView("r-approved-1", "sess-day-out-before");

            // Inside 7-day range [2026-12-15 .. 2026-12-21]:
            // 2026-12-20T16:59:59Z = 2026-12-20 23:59:59 +07 -> bucket 2026-12-19T17:00:00Z
            clock.set(Instant.parse("2026-12-20T16:59:59Z"));
            postView("r-approved-1", "sess-day-dec20-a");
            postView("r-approved-1", "sess-day-dec20-b");

            // 2026-12-20T17:00:00Z = 2026-12-21 00:00:00 +07 -> bucket 2026-12-20T17:00:00Z
            clock.set(Instant.parse("2026-12-20T17:00:00Z"));
            postView("r-approved-1", "sess-day-dec21-a");

            // Outside upper bound (VN 2026-12-22 -> 2026-12-21T17:00:00Z)
            clock.set(Instant.parse("2026-12-21T17:00:00Z"));
            postView("r-approved-1", "sess-day-out-after");

            // Report at 2026-12-21 00:10:00 +07 (2026-12-20T17:10:00Z) -> default 7 VN days [2026-12-15..2026-12-21]
            clock.set(Instant.parse("2026-12-20T17:10:00Z"));

            List<Map<String, Object>> storedRows = jdbc.queryForList(
                    "SELECT period_start_utc, views FROM recipe_view_daily WHERE recipe_id = 'r-approved-1' ORDER BY period_start_utc ASC");
            assertThat(storedRows).hasSize(4);
            assertThat(((Timestamp) storedRows.get(1).get("period_start_utc")).toInstant())
                    .isEqualTo(Instant.parse("2026-12-19T17:00:00Z"));
            assertThat(storedRows.get(1).get("views")).isEqualTo(2L);
            assertThat(((Timestamp) storedRows.get(2).get("period_start_utc")).toInstant())
                    .isEqualTo(Instant.parse("2026-12-20T17:00:00Z"));
            assertThat(storedRows.get(2).get("views")).isEqualTo(1L);

            MvcResult overviewRes = mvc.perform(get("/api/admin/analytics/recipes")
                            .with(user("admin").roles("ADMIN")))
                    .andExpect(status().isOk())
                    .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                    .andExpect(jsonPath("$.timezone").value("Asia/Ho_Chi_Minh"))
                    .andExpect(jsonPath("$.from").value("2026-12-15"))
                    .andExpect(jsonPath("$.to").value("2026-12-21"))
                    .andExpect(jsonPath("$.rangeStartUtc").value("2026-12-14T17:00:00Z"))
                    .andExpect(jsonPath("$.rangeEndUtcExclusive").value("2026-12-21T17:00:00Z"))
                    .andExpect(jsonPath("$.measurementStatus").value("ok"))
                    .andExpect(jsonPath("$.totalViews").value(3))
                    .andExpect(jsonPath("$.daily.length()").value(7))
                    .andExpect(jsonPath("$.daily[5].date").value("2026-12-20"))
                    .andExpect(jsonPath("$.daily[5].views").value(2))
                    .andExpect(jsonPath("$.daily[6].date").value("2026-12-21"))
                    .andExpect(jsonPath("$.daily[6].views").value(1))
                    .andReturn();

            String overviewBody = overviewRes.getResponse().getContentAsString();
            assertThat(overviewBody).doesNotContain(
                    "sess-day-dec20-a", "sess-day-dec21-a", "Ghi chú nội bộ nhạy cảm", "reviewNotes");

            mvc.perform(get("/api/admin/analytics/recipes/r-approved-1")
                            .with(user("admin").roles("ADMIN")))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.measurementStatus").value("ok"))
                    .andExpect(jsonPath("$.totalViews").value(3))
                    .andExpect(jsonPath("$.daily[5].views").value(2))
                    .andExpect(jsonPath("$.daily[6].views").value(1));

            // Dashboard views block & recipe list views7d integration
            mvc.perform(get("/api/admin/dashboard").with(user("admin").roles("ADMIN")))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.views.status").value("ok"))
                    .andExpect(jsonPath("$.views.totalViews").value(3))
                    .andExpect(jsonPath("$.views.topRecipes[0].id").value("r-approved-1"))
                    .andExpect(jsonPath("$.views.topRecipes[0].views").value(3));

            mvc.perform(get("/api/admin/recipes").with(user("admin").roles("ADMIN")))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.items[?(@.id=='r-approved-1')].views7d").value(3))
                    .andExpect(jsonPath("$.items[?(@.id=='r-approved-2')].views7d").value(0))
                    .andExpect(jsonPath("$.items[?(@.id=='r-draft-1')].views7d").value(org.hamcrest.Matchers.contains((Object) null)));
        } finally {
            TimeZone.setDefault(original);
        }
    }

    @Test
    void enforcesAtomic30MinDedupeConcurrencyExpiryAndPhysicalCleanup() throws Exception {
        clock.set(Instant.parse("2026-12-20T10:00:00Z"));

        // 10 concurrent requests for same (recipe, session) -> strictly 1 view
        int threads = 10;
        ExecutorService pool = Executors.newFixedThreadPool(threads);
        CountDownLatch ready = new CountDownLatch(1);
        List<Future<Integer>> futures = new ArrayList<>();
        try {
            for (int i = 0; i < threads; i++) {
                futures.add(pool.submit(() -> {
                    ready.await();
                    return analyticsService.recordPublicView("r-approved-1", "sess-race-same") == ViewAnalyticsService.RecordOutcome.COUNTED ? 1 : 0;
                }));
            }
            ready.countDown();
            int counted = 0;
            for (Future<Integer> f : futures) {
                counted += f.get(10, TimeUnit.SECONDS);
            }
            assertThat(counted).isEqualTo(1);
        } finally {
            pool.shutdownNow();
        }

        // Reload / duplicate request 29m59s later -> still deduped
        clock.advance(Duration.ofMinutes(29).plusSeconds(59));
        postView("r-approved-1", "sess-race-same");
        assertThat(totalRecipeViews("r-approved-1")).isEqualTo(1L);

        // Different recipe in same session -> counted
        postView("r-approved-2", "sess-race-same");
        assertThat(totalRecipeViews("r-approved-2")).isEqualTo(1L);

        // Exact 30m boundary (+1s) -> expired key physically deleted and new view counted
        clock.advance(Duration.ofSeconds(1));
        postView("r-approved-1", "sess-race-same");
        assertThat(totalRecipeViews("r-approved-1")).isEqualTo(2L);

        // Advance 31m more and call purge -> table physically drops expired rows to 0
        clock.advance(Duration.ofMinutes(31));
        int purged = analyticsService.purgeExpiredDedupeEntries();
        assertThat(purged).isEqualTo(2);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM recipe_view_dedupe", Long.class)).isZero();
    }

    @Test
    void rollsBackDedupeInsertWhenDailyUpsertFails() throws Exception {
        clock.set(Instant.parse("2026-12-20T10:00:00Z"));
        Cookie csrf = fetchCsrfCookie();
        sqlHook.setOnPrepare(sql -> {
            if (sql.contains("INSERT INTO recipe_view_daily")) {
                throw new RuntimeException(new SQLException("simulated daily upsert failure"));
            }
        });

        mvc.perform(post("/api/public/events/view")
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"recipeId\":\"r-approved-1\",\"sessionId\":\"sess-rollback-1\"}"))
                .andExpect(status().isInternalServerError())
                .andExpect(jsonPath("$.code").value("INTERNAL_ERROR"));

        // Dedupe key MUST have rolled back so retry succeeds
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM recipe_view_dedupe", Long.class)).isZero();
        sqlHook.clear();

        postView("r-approved-1", "sess-rollback-1");
        assertThat(totalRecipeViews("r-approved-1")).isEqualTo(1L);
    }

    @Test
    void rollsBackDedupeInsertWhenDailyTriggerFailsInPostgres() {
        clock.set(Instant.parse("2026-12-20T10:05:00Z"));
        jdbc.execute(
                """
                CREATE OR REPLACE FUNCTION test_fail_daily_insert() RETURNS trigger AS $$
                BEGIN
                    RAISE EXCEPTION 'simulated trigger failure on daily';
                END
                $$ LANGUAGE plpgsql
                """);
        jdbc.execute(
                """
                CREATE TRIGGER trg_test_fail_daily_insert
                BEFORE INSERT ON recipe_view_daily
                FOR EACH ROW EXECUTE FUNCTION test_fail_daily_insert()
                """);
        try {
            assertThatThrownBy(() -> analyticsService.recordPublicView("r-approved-1", "sess-trigger-rollback"))
                    .isInstanceOf(DataAccessException.class);

            assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM recipe_view_dedupe", Long.class)).isZero();
            assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM recipe_view_daily", Long.class)).isZero();
        } finally {
            jdbc.execute("DROP TRIGGER IF EXISTS trg_test_fail_daily_insert ON recipe_view_daily");
            jdbc.execute("DROP FUNCTION IF EXISTS test_fail_daily_insert()");
        }

        assertThat(analyticsService.recordPublicView("r-approved-1", "sess-trigger-rollback"))
                .isEqualTo(ViewAnalyticsService.RecordOutcome.COUNTED);
        assertThat(totalRecipeViews("r-approved-1")).isEqualTo(1L);
    }

    @Test
    void excludesAdminSessionEvenWithSpoofedIsAdminNonPublicAndConcurrentWithdrawal() throws Exception {
        clock.set(Instant.parse("2026-12-20T10:00:00Z"));

        // 1. Real logged-in admin cookie + spoofed isAdmin=false -> excluded (0 views)
        MockHttpSession adminSession = loginAdminSession();
        Cookie csrf = fetchCsrfCookie();
        mvc.perform(post("/api/public/events/view")
                        .session(adminSession)
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"recipeId\":\"r-approved-1\",\"sessionId\":\"sess-admin-1\",\"isAdmin\":false}"))
                .andExpect(status().isNoContent());
        assertThat(totalRecipeViews("r-approved-1")).isZero();

        // 2. Draft / pending_review / rejected / withdrawn / unknown -> 0 views
        for (String nonPublic : new String[] {"r-draft-1", "r-pending-1", "r-rejected-1", "r-withdrawn-1", "unknown-id"}) {
            postView(nonPublic, "sess-nonpub-" + nonPublic);
        }
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM recipe_view_daily", Long.class)).isZero();

        // 3. Concurrent withdrawal race: admin transaction locks recipe row and sets withdrawn while view awaits FOR SHARE
        CountDownLatch withdrawLocked = new CountDownLatch(1);
        CountDownLatch viewWaiting = new CountDownLatch(1);
        ExecutorService pool = Executors.newFixedThreadPool(2);
        try {
            Future<?> withdrawFuture = pool.submit(() -> transactionTemplate.executeWithoutResult(status -> {
                jdbc.update("UPDATE recipe SET status = 'withdrawn' WHERE id = 'r-approved-2'");
                withdrawLocked.countDown();
                try {
                    viewWaiting.await(5, TimeUnit.SECONDS);
                    // Wait briefly so the view thread enters FOR SHARE and blocks on the row lock
                    Thread.sleep(100);
                } catch (InterruptedException ignored) {
                    Thread.currentThread().interrupt();
                }
            }));

            Future<ViewAnalyticsService.RecordOutcome> viewFuture = pool.submit(() -> {
                withdrawLocked.await(5, TimeUnit.SECONDS);
                viewWaiting.countDown();
                return analyticsService.recordPublicView("r-approved-2", "sess-concurrent-withdraw");
            });

            withdrawFuture.get(10, TimeUnit.SECONDS);
            ViewAnalyticsService.RecordOutcome outcome = viewFuture.get(10, TimeUnit.SECONDS);
            assertThat(outcome).isEqualTo(ViewAnalyticsService.RecordOutcome.NOT_PUBLIC);
            assertThat(totalRecipeViews("r-approved-2")).isZero();
        } finally {
            pool.shutdownNow();
        }
    }

    @Test
    void differentiatesUnmeasuredZeroAndDashboardViewsError() throws Exception {
        clock.set(Instant.parse("2026-12-20T10:00:00Z"));

        // 1. No views recorded yet -> unmeasured (not 0)
        mvc.perform(get("/api/admin/analytics/recipes").with(user("admin").roles("ADMIN")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.measurementStatus").value("unmeasured"))
                .andExpect(jsonPath("$.totalViews").value(org.hamcrest.Matchers.nullValue()))
                .andExpect(jsonPath("$.daily").isEmpty());

        mvc.perform(get("/api/admin/dashboard").with(user("admin").roles("ADMIN")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.views.status").value("unavailable"));

        // 2. Record 1 view on r-approved-1 -> r-approved-2 is real 0, r-draft-1 is unmeasured
        postView("r-approved-1", "sess-diff-1");

        mvc.perform(get("/api/admin/analytics/recipes/r-approved-2").with(user("admin").roles("ADMIN")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.measurementStatus").value("ok"))
                .andExpect(jsonPath("$.totalViews").value(0));

        mvc.perform(get("/api/admin/analytics/recipes/r-draft-1").with(user("admin").roles("ADMIN")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.measurementStatus").value("unmeasured"))
                .andExpect(jsonPath("$.totalViews").value(org.hamcrest.Matchers.nullValue()));

        // 3. Dashboard SQL error on views isolates to views.status="error" without poisoning sibling blocks
        sqlHook.setOnPrepare(sql -> {
            if (sql.contains("FROM recipe_view_daily")) {
                throw new RuntimeException(new SQLException("simulated analytics failure"));
            }
        });
        mvc.perform(get("/api/admin/dashboard").with(user("admin").roles("ADMIN")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.recipes.status").value("ok"))
                .andExpect(jsonPath("$.catalog.status").value("ok"))
                .andExpect(jsonPath("$.recentEdits.status").value("ok"))
                .andExpect(jsonPath("$.views.status").value("error"))
                .andExpect(jsonPath("$.views.totalViews").value(org.hamcrest.Matchers.nullValue()));
    }

    @Test
    void enforcesDefaultSession30AndGlobal300AndSurvivesRestartInPostgres() throws Exception {
        clock.set(Instant.parse("2026-12-20T10:00:00Z"));
        Cookie csrf = fetchCsrfCookie();

        // 1..30 for same session -> 204; 31 -> 429 + Retry-After
        for (int i = 1; i <= 30; i++) {
            mvc.perform(post("/api/public/events/view")
                            .cookie(csrf)
                            .header("X-XSRF-TOKEN", csrf.getValue())
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"recipeId\":\"r-approved-1\",\"sessionId\":\"sess-limit-30\"}"))
                    .andExpect(status().isNoContent());
        }
        mvc.perform(post("/api/public/events/view")
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"recipeId\":\"r-approved-1\",\"sessionId\":\"sess-limit-30\"}"))
                .andExpect(status().isTooManyRequests())
                .andExpect(header().exists(HttpHeaders.RETRY_AFTER))
                .andExpect(jsonPath("$.code").value("TOO_MANY_REQUESTS"));

        // Advance past 1m global & session window so remaining 269 global slots aren't mixed
        clock.advance(Duration.ofMinutes(2));

        // 1..300 rotating sessionIds -> 204; 301 -> 429 + Retry-After
        for (int i = 1; i <= 300; i++) {
            mvc.perform(post("/api/public/events/view")
                            .cookie(csrf)
                            .header("X-XSRF-TOKEN", csrf.getValue())
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"recipeId\":\"r-approved-1\",\"sessionId\":\"sess-rot-" + i + "\"}"))
                    .andExpect(status().isNoContent());
        }
        mvc.perform(post("/api/public/events/view")
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"recipeId\":\"r-approved-1\",\"sessionId\":\"sess-rot-301\"}"))
                .andExpect(status().isTooManyRequests())
                .andExpect(header().exists(HttpHeaders.RETRY_AFTER));

        assertThat(totalRecipeViews("r-approved-1")).isEqualTo(301L);

        // Simulated restart: new limiter instance has 0 counters, while DB views & 30m dedupe survive
        ViewEventRateLimiter restartedLimiter = new ViewEventRateLimiter(
                30, Duration.ofMinutes(1), 300, Duration.ofMinutes(1), 10000, clock);
        assertThat(restartedLimiter.currentGlobalCount()).isZero();
        assertThat(restartedLimiter.tryAcquire("sess-rot-301").allowed()).isTrue();
        // Same session within 30m is STILL deduped in PostgreSQL after restart
        assertThat(analyticsService.recordPublicView("r-approved-1", "sess-limit-30"))
                .isEqualTo(ViewAnalyticsService.RecordOutcome.DEDUPED);
        assertThat(totalRecipeViews("r-approved-1")).isEqualTo(301L);

        // Advance past 1m window and prune so subsequent tests calling clock.set(earlierInstant) start clean
        clock.advance(Duration.ofMinutes(2));
        assertThat(rateLimiter.currentGlobalCount()).isZero();
        assertThat(rateLimiter.trackedSessionCount()).isZero();
    }

    @Test
    void wiresProductionScheduledCleanupTask() {
        List<String> scheduledTasks = scheduledTaskHolder.getScheduledTasks().stream()
                .map(ScheduledTask::getTask)
                .map(Object::toString)
                .toList();
        assertThat(scheduledTasks)
                .anyMatch(desc -> desc.contains("AnalyticsCleanupScheduler.cleanupExpired"));
    }

    @Test
    void enforcesGlobal300CapBeforeCsrfRejectionOnMissingAndInvalidCsrfRequests() throws Exception {
        clock.set(Instant.parse("2026-12-20T14:00:00Z"));
        Cookie csrf = fetchCsrfCookie();

        // 1..150 missing CSRF, 151..300 invalid CSRF -> all 403 FORBIDDEN, each counted once toward global cap
        for (int i = 1; i <= 150; i++) {
            mvc.perform(post("/api/public/events/view")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"recipeId\":\"r-approved-1\",\"sessionId\":\"sess-nocsrf-" + i + "\"}"))
                    .andExpect(status().isForbidden())
                    .andExpect(jsonPath("$.code").value("FORBIDDEN"));
        }
        for (int i = 151; i <= 300; i++) {
            mvc.perform(post("/api/public/events/view")
                            .cookie(csrf)
                            .header("X-XSRF-TOKEN", "wrong-token")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"recipeId\":\"r-approved-1\",\"sessionId\":\"sess-badcsrf-" + i + "\"}"))
                    .andExpect(status().isForbidden())
                    .andExpect(jsonPath("$.code").value("FORBIDDEN"));
        }
        assertThat(rateLimiter.currentGlobalCount()).isEqualTo(300);

        // 301st missing-CSRF request MUST hit 429 + Retry-After before CsrfFilter
        mvc.perform(post("/api/public/events/view")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"recipeId\":\"r-approved-1\",\"sessionId\":\"sess-nocsrf-301\"}"))
                .andExpect(status().isTooManyRequests())
                .andExpect(header().exists(HttpHeaders.RETRY_AFTER))
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.code").value("TOO_MANY_REQUESTS"));

        assertThat(totalRecipeViews("r-approved-1")).isZero();

        clock.advance(Duration.ofMinutes(2));
        rateLimiter.purgeExpired();
    }

    @Test
    void excludesAllPrefetchHeadersThroughFilterChainWhilePreservingLimiterAccounting() throws Exception {
        clock.set(Instant.parse("2026-12-20T14:30:00Z"));
        Cookie csrf = fetchCsrfCookie();

        String[][] prefetchHeaders = {
            {"Purpose", "prefetch"},
            {"Sec-Purpose", "prefetch;prerender"},
            {"X-Moz", "prefetch"},
            {"Next-Router-Prefetch", "1"},
            {"X-Nextjs-Data", "1"},
        };
        for (int i = 0; i < prefetchHeaders.length; i++) {
            mvc.perform(post("/api/public/events/view")
                            .cookie(csrf)
                            .header("X-XSRF-TOKEN", csrf.getValue())
                            .header(prefetchHeaders[i][0], prefetchHeaders[i][1])
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"recipeId\":\"r-approved-1\",\"sessionId\":\"sess-prefetch-" + i + "\"}"))
                    .andExpect(status().isNoContent())
                    .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"));
        }

        assertThat(totalRecipeViews("r-approved-1")).isZero();
        assertThat(rateLimiter.currentGlobalCount()).isEqualTo(5);

        clock.advance(Duration.ofMinutes(2));
        rateLimiter.purgeExpired();
    }

    private void postView(String recipeId, String sessionId) throws Exception {
        Cookie csrf = fetchCsrfCookie();
        mvc.perform(post("/api/public/events/view")
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"recipeId\":\"" + recipeId + "\",\"sessionId\":\"" + sessionId + "\"}"))
                .andExpect(status().isNoContent());
    }

    private long totalRecipeViews(String recipeId) {
        Long sum = jdbc.queryForObject(
                "SELECT COALESCE(SUM(views), 0) FROM recipe_view_daily WHERE recipe_id = ?",
                Long.class,
                recipeId);
        return sum == null ? 0L : sum;
    }

    private Cookie fetchCsrfCookie() throws Exception {
        MvcResult result = mvc.perform(get("/api/auth/csrf")).andExpect(status().isOk()).andReturn();
        Cookie cookie = result.getResponse().getCookie("XSRF-TOKEN");
        assertThat(cookie).isNotNull();
        return cookie;
    }

    private MockHttpSession loginAdminSession() throws Exception {
        Cookie csrf = fetchCsrfCookie();
        String json = objectMapper.writeValueAsString(Map.of(
                "username", "admin",
                "password", DEFAULT_IT_LOGIN_VALUE));
        MvcResult loginResult = mvc.perform(post("/api/auth/login")
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json))
                .andExpect(status().isOk())
                .andReturn();
        return (MockHttpSession) loginResult.getRequest().getSession(false);
    }
}
