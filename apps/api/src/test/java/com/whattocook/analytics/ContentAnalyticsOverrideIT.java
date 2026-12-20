package com.whattocook.analytics;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.user;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.whattocook.AbstractPostgresIT;
import jakarta.servlet.http.Cookie;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.context.annotation.Primary;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;

@AutoConfigureMockMvc
@Import(ContentAnalyticsOverrideIT.OverrideClockConfig.class)
@TestPropertySource(properties = {
    "whattocook.analytics.dedupe.max-entries=3",
    "whattocook.analytics.dedupe.cleanup-batch-size=2",
    "whattocook.analytics.dedupe.window=30m",
    "whattocook.analytics.rate-limit.max-requests-per-session=3",
    "whattocook.analytics.rate-limit.session-window=10s",
    "whattocook.analytics.rate-limit.max-requests-global=5",
    "whattocook.analytics.rate-limit.global-window=20s",
    "whattocook.analytics.rate-limit.max-tracked-sessions=2",
    "whattocook.analytics.report.max-range-days=14"
})
class ContentAnalyticsOverrideIT extends AbstractPostgresIT {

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

    @TestConfiguration
    static class OverrideClockConfig {
        @Bean
        @Primary
        AdjustableClock adjustableOverrideClock() {
            return new AdjustableClock();
        }
    }

    @Autowired MockMvc mvc;
    @Autowired JdbcTemplate jdbc;
    @Autowired AdjustableClock clock;
    @Autowired ViewAnalyticsService analyticsService;
    @Autowired ViewEventRateLimiter rateLimiter;

    @BeforeEach
    void setUp() {
        clock.advance(Duration.ofDays(30));
        cleanDatabase();
        jdbc.update("INSERT INTO cuisine (id, name_vi, name_en, version) VALUES ('viet', 'Việt Nam', 'Vietnamese', 0)");
        jdbc.update(
                """
                INSERT INTO recipe (id, title, language, cuisine_id, servings, status, version, updated_at)
                VALUES ('r-ov-1', 'Món override', 'vi', 'viet', 2, 'approved', 0, ?)
                """,
                Timestamp.from(Instant.parse("2026-12-20T10:00:00Z")));
    }

    @AfterEach
    void tearDown() {
        cleanDatabase();
        clock.advance(Duration.ofMinutes(5));
        rateLimiter.purgeExpired();
    }

    private void cleanDatabase() {
        jdbc.update("DELETE FROM recipe_view_dedupe");
        jdbc.update("DELETE FROM recipe_view_daily");
        jdbc.update("DELETE FROM recipe");
        jdbc.update("DELETE FROM cuisine");
    }

    @Test
    void enforcesOverriddenRateLimitsTrackedSessionCapAndReportRangeBound() throws Exception {
        clock.set(Instant.parse("2026-12-20T12:00:00Z"));
        Cookie csrf = fetchCsrfCookie();

        // Session limit = 3/10s; tracked sessions cap = 2
        for (int i = 1; i <= 3; i++) {
            mvc.perform(post("/api/public/events/view")
                            .cookie(csrf)
                            .header("X-XSRF-TOKEN", csrf.getValue())
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"recipeId\":\"r-ov-1\",\"sessionId\":\"sess-ov-A\"}"))
                    .andExpect(status().isNoContent());
        }
        // 4th on sess-ov-A -> 429 (global count becomes 4)
        mvc.perform(post("/api/public/events/view")
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"recipeId\":\"r-ov-1\",\"sessionId\":\"sess-ov-A\"}"))
                .andExpect(status().isTooManyRequests())
                .andExpect(header().exists(HttpHeaders.RETRY_AFTER));

        // Second session succeeds (tracked sessions = 2/2, global = 5/5)
        mvc.perform(post("/api/public/events/view")
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"recipeId\":\"r-ov-1\",\"sessionId\":\"sess-ov-B\"}"))
                .andExpect(status().isNoContent());

        // Advance 10s (session window expired, global 20s NOT expired yet -> global 5/5 blocks)
        clock.advance(Duration.ofSeconds(10));
        assertThat(rateLimiter.trackedSessionCount()).isZero();
        mvc.perform(post("/api/public/events/view")
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"recipeId\":\"r-ov-1\",\"sessionId\":\"sess-ov-C\"}"))
                .andExpect(status().isTooManyRequests())
                .andExpect(header().string(HttpHeaders.RETRY_AFTER, "10"));

        // Advance +10s (20s elapsed -> global resets)
        clock.advance(Duration.ofSeconds(10));
        mvc.perform(post("/api/public/events/view")
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"recipeId\":\"r-ov-1\",\"sessionId\":\"sess-ov-C\"}"))
                .andExpect(status().isNoContent());

        // Report max-range-days=14 override: 14 days passes, 15 days -> 400 LIMIT_EXCEEDED
        mvc.perform(get("/api/admin/analytics/recipes")
                        .with(user("admin").roles("ADMIN"))
                        .param("from", "2026-12-07")
                        .param("to", "2026-12-20"))
                .andExpect(status().isOk());

        mvc.perform(get("/api/admin/analytics/recipes")
                        .with(user("admin").roles("ADMIN"))
                        .param("from", "2026-12-06")
                        .param("to", "2026-12-20"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].code").value("LIMIT_EXCEEDED"));
    }

    @Test
    void enforcesPostgresDedupeHardCapAndFreesAfterExpiryCleanup() {
        clock.set(Instant.parse("2026-12-21T10:00:00Z"));

        assertThat(analyticsService.recordPublicView("r-ov-1", "cap-sess-1"))
                .isEqualTo(ViewAnalyticsService.RecordOutcome.COUNTED);
        assertThat(analyticsService.recordPublicView("r-ov-1", "cap-sess-2"))
                .isEqualTo(ViewAnalyticsService.RecordOutcome.COUNTED);
        assertThat(analyticsService.recordPublicView("r-ov-1", "cap-sess-3"))
                .isEqualTo(ViewAnalyticsService.RecordOutcome.COUNTED);

        // 4th distinct session while 3 are active -> capped, table stays 3, views stays 3
        assertThat(analyticsService.recordPublicView("r-ov-1", "cap-sess-4"))
                .isEqualTo(ViewAnalyticsService.RecordOutcome.DEDUPE_CAP_REACHED);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM recipe_view_dedupe", Long.class)).isEqualTo(3L);
        assertThat(jdbc.queryForObject("SELECT COALESCE(SUM(views), 0) FROM recipe_view_daily", Long.class)).isEqualTo(3L);

        // Advance 30m -> expired 3 rows deleted physically, 4th succeeds and table size becomes 1
        clock.advance(Duration.ofMinutes(30));
        assertThat(analyticsService.recordPublicView("r-ov-1", "cap-sess-4"))
                .isEqualTo(ViewAnalyticsService.RecordOutcome.COUNTED);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM recipe_view_dedupe", Long.class)).isEqualTo(1L);
        assertThat(jdbc.queryForObject("SELECT COALESCE(SUM(views), 0) FROM recipe_view_daily", Long.class)).isEqualTo(4L);

        // Bounded cleanup-batch-size=2: seed 2 more (total 3 active), expire them, verify 2 then 1 deleted
        assertThat(analyticsService.recordPublicView("r-ov-1", "cap-sess-5"))
                .isEqualTo(ViewAnalyticsService.RecordOutcome.COUNTED);
        assertThat(analyticsService.recordPublicView("r-ov-1", "cap-sess-6"))
                .isEqualTo(ViewAnalyticsService.RecordOutcome.COUNTED);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM recipe_view_dedupe", Long.class)).isEqualTo(3L);

        clock.advance(Duration.ofMinutes(30));
        assertThat(analyticsService.purgeExpiredDedupeEntries()).isEqualTo(2);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM recipe_view_dedupe", Long.class)).isEqualTo(1L);
        assertThat(analyticsService.purgeExpiredDedupeEntries()).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM recipe_view_dedupe", Long.class)).isZero();
    }

    @Test
    void enforcesFilterChainOverriddenGlobalCapAcrossMalformedMissingCsrfAndConcurrency() throws Exception {
        clock.set(Instant.parse("2026-12-22T10:00:00Z"));
        Cookie csrf = fetchCsrfCookie();

        // 1: missing CSRF (session A) -> 403 (global 1/5, tracked sessions 1/2)
        mvc.perform(post("/api/public/events/view")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"recipeId\":\"r-ov-1\",\"sessionId\":\"sess-fc-A\"}"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("FORBIDDEN"));

        // 2: invalid CSRF (session B) -> 403 (global 2/5, tracked sessions 2/2)
        mvc.perform(post("/api/public/events/view")
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", "bad-token")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"recipeId\":\"r-ov-1\",\"sessionId\":\"sess-fc-B\"}"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("FORBIDDEN"));

        // 3: valid CSRF + malformed JSON -> 400 (global 3/5)
        mvc.perform(post("/api/public/events/view")
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{malformed"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"));

        // 4..5: valid requests reusing tracked sessions A & B -> 204 (global 5/5)
        mvc.perform(post("/api/public/events/view")
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"recipeId\":\"r-ov-1\",\"sessionId\":\"sess-fc-A\"}"))
                .andExpect(status().isNoContent());
        mvc.perform(post("/api/public/events/view")
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"recipeId\":\"r-ov-1\",\"sessionId\":\"sess-fc-B\"}"))
                .andExpect(status().isNoContent());

        // 6: missing CSRF when global=5 exhausted -> 429 + Retry-After before CsrfFilter
        mvc.perform(post("/api/public/events/view")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"recipeId\":\"r-ov-1\",\"sessionId\":\"sess-fc-C\"}"))
                .andExpect(status().isTooManyRequests())
                .andExpect(header().exists(HttpHeaders.RETRY_AFTER))
                .andExpect(jsonPath("$.code").value("TOO_MANY_REQUESTS"));

        // Advance 20s to reset global & session windows, then hammer actual filter chain concurrently (12 requests, cap=5)
        clock.advance(Duration.ofSeconds(20));
        rateLimiter.purgeExpired();

        int threads = 12;
        ExecutorService pool = Executors.newFixedThreadPool(threads);
        CountDownLatch ready = new CountDownLatch(1);
        AtomicInteger passedLimiter = new AtomicInteger();
        AtomicInteger rateLimited = new AtomicInteger();
        List<Future<?>> futures = new ArrayList<>();
        try {
            for (int i = 0; i < threads; i++) {
                final int idx = i;
                String sessionId = switch (idx % 3) {
                    case 0 -> "sess-conc-A";
                    case 1 -> "sess-conc-B";
                    default -> "short"; // invalid sessionId still counts toward global cap
                };
                futures.add(pool.submit(() -> {
                    ready.await();
                    var req = post("/api/public/events/view")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"recipeId\":\"r-ov-1\",\"sessionId\":\"" + sessionId + "\"}");
                    if (idx % 2 == 0) {
                        req = req.cookie(csrf).header("X-XSRF-TOKEN", csrf.getValue());
                    }
                    int status = mvc.perform(req).andReturn().getResponse().getStatus();
                    if (status == 429) {
                        rateLimited.incrementAndGet();
                    } else if (status == 204 || status == 403 || status == 400) {
                        passedLimiter.incrementAndGet();
                    } else {
                        throw new AssertionError("Unexpected status: " + status);
                    }
                    return null;
                }));
            }
            ready.countDown();
            for (Future<?> f : futures) {
                f.get(10, TimeUnit.SECONDS);
            }
        } finally {
            pool.shutdownNow();
        }

        assertThat(passedLimiter.get()).isEqualTo(5);
        assertThat(rateLimited.get()).isEqualTo(7);
    }

    private Cookie fetchCsrfCookie() throws Exception {
        MvcResult result = mvc.perform(get("/api/auth/csrf")).andExpect(status().isOk()).andReturn();
        Cookie cookie = result.getResponse().getCookie("XSRF-TOKEN");
        assertThat(cookie).isNotNull();
        return cookie;
    }
}
