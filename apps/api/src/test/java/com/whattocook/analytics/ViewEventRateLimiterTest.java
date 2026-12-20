package com.whattocook.analytics;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.whattocook.analytics.ViewEventRateLimiter.RateLimitDecision;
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
import org.junit.jupiter.api.Test;

class ViewEventRateLimiterTest {

    private static final class MutableClock extends Clock {
        private final AtomicReference<Instant> now =
                new AtomicReference<>(Instant.parse("2026-12-20T12:00:00Z"));

        void advance(Duration delta) {
            now.updateAndGet(t -> t.plus(delta));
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
            return now.get();
        }
    }

    @Test
    void enforcesPerSession30AndAllowsAgainAfterWindowViaClock() {
        MutableClock clock = new MutableClock();
        ViewEventRateLimiter limiter = new ViewEventRateLimiter(
                30, Duration.ofMinutes(1), 300, Duration.ofMinutes(1), 1000, clock);

        for (int i = 1; i <= 30; i++) {
            RateLimitDecision decision = limiter.tryAcquire("session-fixed-1");
            assertThat(decision.allowed()).as("request " + i).isTrue();
        }

        RateLimitDecision blocked = limiter.tryAcquire("session-fixed-1");
        assertThat(blocked.allowed()).isFalse();
        assertThat(blocked.retryAfterSeconds()).isEqualTo(60L);

        // Before expiry: still blocked
        clock.advance(Duration.ofSeconds(59));
        assertThat(limiter.tryAcquire("session-fixed-1").allowed()).isFalse();
        assertThat(limiter.tryAcquire("session-fixed-1").retryAfterSeconds()).isEqualTo(1L);

        // At exact 60s window boundary: allowed again
        clock.advance(Duration.ofSeconds(1));
        assertThat(limiter.tryAcquire("session-fixed-1").allowed()).isTrue();
    }

    @Test
    void enforcesGlobal300EvenWhenRotatingSessionIdsAndCountsInvalidRequests() {
        MutableClock clock = new MutableClock();
        ViewEventRateLimiter limiter = new ViewEventRateLimiter(
                30, Duration.ofMinutes(1), 300, Duration.ofMinutes(1), 1000, clock);

        // Mix invalid-input requests (null sessionId) and rotating valid sessionIds up to 300
        for (int i = 0; i < 50; i++) {
            assertThat(limiter.tryAcquire(null).allowed()).isTrue();
        }
        for (int i = 50; i < 300; i++) {
            assertThat(limiter.tryAcquire("rotating-session-" + i).allowed()).isTrue();
        }

        // 301st request with a brand-new sessionId MUST be blocked with Retry-After
        RateLimitDecision blocked = limiter.tryAcquire("brand-new-session-301");
        assertThat(blocked.allowed()).isFalse();
        assertThat(blocked.retryAfterSeconds()).isBetween(1L, 60L);

        clock.advance(Duration.ofMinutes(1));
        assertThat(limiter.tryAcquire("brand-new-session-302").allowed()).isTrue();
    }

    @Test
    void enforcesTrackedSessionCapFailClosedAndPurgesExpiredEntries() {
        MutableClock clock = new MutableClock();
        ViewEventRateLimiter limiter = new ViewEventRateLimiter(
                30, Duration.ofSeconds(30), 300, Duration.ofSeconds(30), 3, clock);

        assertThat(limiter.tryAcquire("sess-0001").allowed()).isTrue();
        assertThat(limiter.tryAcquire("sess-0002").allowed()).isTrue();
        assertThat(limiter.tryAcquire("sess-0003").allowed()).isTrue();
        assertThat(limiter.trackedSessionCount()).isEqualTo(3);

        // Existing tracked session still works while within its 30/min threshold
        assertThat(limiter.tryAcquire("sess-0002").allowed()).isTrue();

        // 4th distinct session while 3 are active -> rejected fail-closed, memory never exceeds cap
        RateLimitDecision capBlocked = limiter.tryAcquire("sess-0004");
        assertThat(capBlocked.allowed()).isFalse();
        assertThat(capBlocked.retryAfterSeconds()).isBetween(1L, 30L);
        assertThat(limiter.trackedSessionCount()).isEqualTo(3);

        // Advance past TTL -> expired sessions are swept and new sessions work
        clock.advance(Duration.ofSeconds(30));
        assertThat(limiter.trackedSessionCount()).isZero();
        assertThat(limiter.tryAcquire("sess-0004").allowed()).isTrue();
        assertThat(limiter.trackedSessionCount()).isEqualTo(1);
    }

    @Test
    void purgeExpiredClearsGlobalAndSessionKeysWithoutNewTraffic() {
        MutableClock clock = new MutableClock();
        ViewEventRateLimiter limiter = new ViewEventRateLimiter(
                30, Duration.ofSeconds(30), 300, Duration.ofSeconds(30), 10, clock);

        assertThat(limiter.tryAcquire("sess-clean-1").allowed()).isTrue();
        assertThat(limiter.tryAcquire("sess-clean-2").allowed()).isTrue();
        assertThat(limiter.tryAcquire(null).allowed()).isTrue();
        assertThat(limiter.rawTrackedSessionCount()).isEqualTo(2);
        assertThat(limiter.rawGlobalCount()).isEqualTo(3);

        clock.advance(Duration.ofSeconds(30));
        // Before purgeExpired, raw internal collections still hold expired keys
        assertThat(limiter.rawTrackedSessionCount()).isEqualTo(2);
        assertThat(limiter.rawGlobalCount()).isEqualTo(3);

        limiter.purgeExpired();
        assertThat(limiter.rawTrackedSessionCount()).isZero();
        assertThat(limiter.rawGlobalCount()).isZero();
    }

    @Test
    void enforcesThresholdsStrictlyUnderConcurrency() throws Exception {
        MutableClock clock = new MutableClock();
        ViewEventRateLimiter limiter = new ViewEventRateLimiter(
                10, Duration.ofMinutes(1), 15, Duration.ofMinutes(1), 100, clock);

        int threads = 25;
        ExecutorService pool = Executors.newFixedThreadPool(threads);
        CountDownLatch start = new CountDownLatch(1);
        AtomicInteger allowedSameSession = new AtomicInteger();
        List<Future<?>> futures = new ArrayList<>();
        try {
            for (int i = 0; i < threads; i++) {
                futures.add(pool.submit(() -> {
                    start.await();
                    if (limiter.tryAcquire("concurrent-session").allowed()) {
                        allowedSameSession.incrementAndGet();
                    }
                    return null;
                }));
            }
            start.countDown();
            for (Future<?> f : futures) {
                f.get(5, TimeUnit.SECONDS);
            }
            assertThat(allowedSameSession.get()).isEqualTo(10);

            // Remaining global budget is 5 across 20 concurrent rotating sessions
            CountDownLatch startGlobal = new CountDownLatch(1);
            AtomicInteger allowedGlobal = new AtomicInteger();
            futures.clear();
            for (int i = 0; i < 20; i++) {
                final int idx = i;
                futures.add(pool.submit(() -> {
                    startGlobal.await();
                    if (limiter.tryAcquire("concurrent-rot-" + idx).allowed()) {
                        allowedGlobal.incrementAndGet();
                    }
                    return null;
                }));
            }
            startGlobal.countDown();
            for (Future<?> f : futures) {
                f.get(5, TimeUnit.SECONDS);
            }
            assertThat(allowedGlobal.get()).isZero();
            // Global had 10 admitted + 15 denied-by-session (which counted toward global up to 15) = 15!
            assertThat(limiter.currentGlobalCount()).isEqualTo(15);
        } finally {
            pool.shutdownNow();
        }
    }

    @Test
    void rejectsNonPositiveConfiguration() {
        MutableClock clock = new MutableClock();
        assertThatThrownBy(() -> new ViewEventRateLimiter(0, Duration.ofMinutes(1), 10, Duration.ofMinutes(1), 10, clock))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new ViewEventRateLimiter(1, Duration.ZERO, 10, Duration.ofMinutes(1), 10, clock))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new ViewEventRateLimiter(1, Duration.ofMinutes(1), 0, Duration.ofMinutes(1), 10, clock))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new ViewEventRateLimiter(1, Duration.ofMinutes(1), 10, Duration.ofSeconds(-1), 10, clock))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new ViewEventRateLimiter(1, Duration.ofMinutes(1), 10, Duration.ofMinutes(1), 0, clock))
                .isInstanceOf(IllegalArgumentException.class);
    }
}
