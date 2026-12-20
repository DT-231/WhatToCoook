package com.whattocook.analytics;

import static org.assertj.core.api.Assertions.assertThat;

import com.whattocook.AbstractPostgresIT;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.context.annotation.Primary;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.test.context.TestPropertySource;

@DirtiesContext(classMode = DirtiesContext.ClassMode.AFTER_CLASS)
@Import(ContentAnalyticsCleanupIT.CleanupClockConfig.class)
@TestPropertySource(properties = {
    "whattocook.analytics.cleanup.interval=50ms",
    "whattocook.analytics.cleanup.initial-delay=50ms",
    "whattocook.analytics.dedupe.window=30m",
    "whattocook.analytics.dedupe.cleanup-batch-size=2",
    "whattocook.analytics.rate-limit.session-window=1m",
    "whattocook.analytics.rate-limit.global-window=1m"
})
class ContentAnalyticsCleanupIT extends AbstractPostgresIT {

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
    static class CleanupClockConfig {
        @Bean
        @Primary
        AdjustableClock adjustableCleanupClock() {
            return new AdjustableClock();
        }
    }

    @Autowired JdbcTemplate jdbc;
    @Autowired AdjustableClock clock;
    @Autowired ViewAnalyticsService analyticsService;
    @Autowired ViewEventRateLimiter rateLimiter;

    @BeforeEach
    void setUp() {
        cleanDatabase();
        jdbc.update("INSERT INTO cuisine (id, name_vi, name_en, version) VALUES ('viet', 'Việt Nam', 'Vietnamese', 0)");
        jdbc.update(
                """
                INSERT INTO recipe (id, title, language, cuisine_id, servings, status, version, updated_at)
                VALUES ('r-clean-1', 'Món dọn tự động', 'vi', 'viet', 2, 'approved', 0, ?)
                """,
                Timestamp.from(Instant.parse("2026-12-20T10:00:00Z")));
    }

    @AfterEach
    void tearDown() {
        cleanDatabase();
    }

    private void cleanDatabase() {
        jdbc.update("DELETE FROM recipe_view_dedupe");
        jdbc.update("DELETE FROM recipe_view_daily");
        jdbc.update("DELETE FROM recipe");
        jdbc.update("DELETE FROM cuisine");
    }

    @Test
    void scheduledCleanupAutomaticallyPurgesExpiredDedupeAndLimiterKeysWithoutNewViewTraffic() throws Exception {
        clock.set(Instant.parse("2026-12-20T12:00:00Z"));

        for (int i = 1; i <= 3; i++) {
            String session = "sess-auto-clean-" + i;
            assertThat(rateLimiter.tryAcquire(session).allowed()).isTrue();
            assertThat(analyticsService.recordPublicView("r-clean-1", session))
                    .isEqualTo(ViewAnalyticsService.RecordOutcome.COUNTED);
        }

        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM recipe_view_dedupe", Long.class)).isEqualTo(3L);
        assertThat(rateLimiter.rawTrackedSessionCount()).isEqualTo(3);
        assertThat(rateLimiter.rawGlobalCount()).isEqualTo(3);

        // Advance clock past both 1m rate-limit window and 30m Postgres dedupe TTL without any real 30m sleep
        // and WITHOUT issuing any new view traffic or limiter queries.
        clock.advance(Duration.ofMinutes(30));

        long deadline = System.currentTimeMillis() + 5000L;
        while (System.currentTimeMillis() < deadline) {
            Long dedupeRemaining = jdbc.queryForObject("SELECT COUNT(*) FROM recipe_view_dedupe", Long.class);
            if (dedupeRemaining != null
                    && dedupeRemaining == 0L
                    && rateLimiter.rawTrackedSessionCount() == 0
                    && rateLimiter.rawGlobalCount() == 0) {
                break;
            }
            Thread.sleep(25L);
        }

        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM recipe_view_dedupe", Long.class)).isZero();
        assertThat(rateLimiter.rawTrackedSessionCount()).isZero();
        assertThat(rateLimiter.rawGlobalCount()).isZero();
        // Aggregated view counts in PostgreSQL must remain intact
        assertThat(jdbc.queryForObject(
                "SELECT COALESCE(SUM(views), 0) FROM recipe_view_daily WHERE recipe_id = 'r-clean-1'",
                Long.class)).isEqualTo(3L);
    }
}
