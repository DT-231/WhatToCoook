package com.whattocook.member;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.Test;

class MemberFollowRateLimiterTest {

    private static final class MutableClock extends Clock {
        private final AtomicReference<Instant> now = new AtomicReference<>(Instant.parse("2026-12-24T06:00:00Z"));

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
    void enforcesFollowActionLimitPerMemberAndResetsAfterWindow() {
        MutableClock clock = new MutableClock();
        MemberFollowRateLimiter limiter = new MemberFollowRateLimiter(3, Duration.ofHours(1), 10, clock);

        assertThat(limiter.checkBlocked(1L)).isEmpty();
        assertThat(limiter.tryAcquire(1L)).isEmpty();
        assertThat(limiter.tryAcquire(1L)).isEmpty();
        assertThat(limiter.tryAcquire(1L)).isEmpty();

        assertThat(limiter.checkBlocked(1L)).hasValue(3600L);
        assertThat(limiter.tryAcquire(1L)).hasValue(3600L);

        // Thành viên khác vẫn hoạt động độc lập
        assertThat(limiter.tryAcquire(2L)).isEmpty();

        clock.advance(Duration.ofMinutes(30));
        assertThat(limiter.checkBlocked(1L)).hasValue(1800L);

        clock.advance(Duration.ofMinutes(30));
        assertThat(limiter.checkBlocked(1L)).isEmpty();
        assertThat(limiter.tryAcquire(1L)).isEmpty();
    }

    @Test
    void failsClosedWhenTrackedMembersCapIsReached() {
        MutableClock clock = new MutableClock();
        MemberFollowRateLimiter limiter = new MemberFollowRateLimiter(5, Duration.ofHours(1), 2, clock);

        assertThat(limiter.tryAcquire(1L)).isEmpty();
        assertThat(limiter.tryAcquire(2L)).isEmpty();

        assertThat(limiter.checkBlocked(3L)).isPresent();
        assertThat(limiter.tryAcquire(3L)).isPresent();

        clock.advance(Duration.ofHours(1));
        assertThat(limiter.tryAcquire(3L)).isEmpty();
    }
}
