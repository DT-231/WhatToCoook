package com.whattocook.post;

import static org.assertj.core.api.Assertions.assertThat;

import com.whattocook.post.PostRateLimiter.Action;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.Test;

class PostRateLimiterTest {

    private static final class MutableClock extends Clock {
        private final AtomicReference<Instant> now = new AtomicReference<>(Instant.parse("2026-12-23T06:00:00Z"));

        void advance(Duration d) {
            now.updateAndGet(t -> t.plus(d));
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
    void enforcesIndependentCreateAndEditLimitsAndResetsAfterWindow() {
        MutableClock clock = new MutableClock();
        PostRateLimiter limiter = new PostRateLimiter(
                2, Duration.ofHours(1), 3, Duration.ofHours(1), 10, clock);

        assertThat(limiter.checkBlocked(1L, Action.CREATE)).isEmpty();
        assertThat(limiter.tryAcquire(1L, Action.CREATE)).isEmpty();
        assertThat(limiter.tryAcquire(1L, Action.CREATE)).isEmpty();

        assertThat(limiter.checkBlocked(1L, Action.CREATE)).hasValue(3600L);
        assertThat(limiter.tryAcquire(1L, Action.CREATE)).hasValue(3600L);

        // Bucket EDIT vẫn độc lập với CREATE
        assertThat(limiter.tryAcquire(1L, Action.EDIT)).isEmpty();
        assertThat(limiter.tryAcquire(1L, Action.EDIT)).isEmpty();
        assertThat(limiter.tryAcquire(1L, Action.EDIT)).isEmpty();
        assertThat(limiter.tryAcquire(1L, Action.EDIT)).hasValue(3600L);

        // Member khác không bị ảnh hưởng
        assertThat(limiter.tryAcquire(2L, Action.CREATE)).isEmpty();

        clock.advance(Duration.ofMinutes(30));
        assertThat(limiter.checkBlocked(1L, Action.CREATE)).hasValue(1800L);

        clock.advance(Duration.ofMinutes(30));
        assertThat(limiter.checkBlocked(1L, Action.CREATE)).isEmpty();
        assertThat(limiter.tryAcquire(1L, Action.CREATE)).isEmpty();
    }

    @Test
    void failsClosedWhenTrackedMembersCapIsReached() {
        MutableClock clock = new MutableClock();
        PostRateLimiter limiter = new PostRateLimiter(
                5, Duration.ofHours(1), 5, Duration.ofHours(1), 2, clock);

        assertThat(limiter.tryAcquire(1L, Action.CREATE)).isEmpty();
        assertThat(limiter.tryAcquire(2L, Action.CREATE)).isEmpty();

        assertThat(limiter.checkBlocked(3L, Action.CREATE)).isPresent();
        assertThat(limiter.tryAcquire(3L, Action.CREATE)).isPresent();

        clock.advance(Duration.ofHours(1));
        assertThat(limiter.tryAcquire(3L, Action.CREATE)).isEmpty();
    }
}
