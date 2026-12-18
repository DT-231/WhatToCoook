package com.whattocook.auth;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.OptionalLong;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;

class LoginRateLimiterTest {

    static final class MutableClock extends Clock {
        private Instant current;

        MutableClock(Instant initial) {
            this.current = initial;
        }

        void advance(Duration delta) {
            this.current = this.current.plus(delta);
        }

        @Override
        public ZoneOffset getZone() {
            return ZoneOffset.UTC;
        }

        @Override
        public Clock withZone(java.time.ZoneId zone) {
            return this;
        }

        @Override
        public Instant instant() {
            return current;
        }
    }

    @Test
    void enforcesUsernameAndIpSlidingWindowsAndRecoversWithoutPermanentLockout() {
        MutableClock clock = new MutableClock(Instant.parse("2026-12-18T10:00:00Z"));
        LoginRateLimiter limiter = new LoginRateLimiter(5, 20, Duration.ofMinutes(5), 100, clock);

        for (int i = 0; i < 5; i++) {
            assertThat(limiter.checkRetryAfterSeconds("admin", "198.51.100.10")).isEmpty();
            limiter.recordFailure("admin", "198.51.100.10");
        }

        // Lần kế tiếp sau 5 lần sai cùng username -> chặn 429 kèm Retry-After 300s
        assertThat(limiter.checkRetryAfterSeconds(" ADMIN ", "203.0.113.55")).hasValue(300L);

        // User khác từ IP khác vẫn không bị chặn
        assertThat(limiter.checkRetryAfterSeconds("other", "203.0.113.55")).isEmpty();

        // Tiến 4 phút 59 giây -> còn 1s
        clock.advance(Duration.ofSeconds(299));
        assertThat(limiter.checkRetryAfterSeconds("admin", "198.51.100.10")).hasValue(1L);

        // Đúng mốc hết 5 phút -> tự mở khóa hoàn toàn
        clock.advance(Duration.ofSeconds(1));
        assertThat(limiter.checkRetryAfterSeconds("admin", "198.51.100.10")).isEmpty();

        // 20 lần sai từ cùng IP với 20 username khác nhau -> lần 21 bị chặn theo ngưỡng IP
        for (int i = 0; i < 20; i++) {
            assertThat(limiter.checkRetryAfterSeconds("user-" + i, "198.51.100.99")).isEmpty();
            limiter.recordFailure("user-" + i, "198.51.100.99");
        }
        assertThat(limiter.checkRetryAfterSeconds("brand-new-user", "198.51.100.99")).hasValue(300L);

        clock.advance(Duration.ofMinutes(5));
        assertThat(limiter.checkRetryAfterSeconds("brand-new-user", "198.51.100.99")).isEmpty();
    }

    @Test
    void capsTrackedEntriesInMemoryFailsClosedWhenSaturatedAndNeverEvictsActiveLock() {
        MutableClock clock = new MutableClock(Instant.parse("2026-12-18T11:00:00Z"));
        LoginRateLimiter limiter = new LoginRateLimiter(5, 20, Duration.ofMinutes(5), 4, clock);

        // Khóa admin trước (5 lần sai ở t=0)
        for (int i = 0; i < 5; i++) {
            limiter.recordFailure("admin", "192.0.2.1");
        }
        assertThat(limiter.checkRetryAfterSeconds("admin", "192.0.2.1")).hasValue(300L);

        // Rải thêm nhiều username và IP giả vượt xa trần maxTrackedKeys=4 để cố đuổi khóa của admin
        clock.advance(Duration.ofSeconds(10));
        for (int i = 0; i < 25; i++) {
            String overlongUser = "u-" + i + "-" + "x".repeat(200);
            String spoofIp = "192.0.2." + (10 + i);
            if (i >= 3) {
                // Từ mục mới thứ 4 (tổng > 4 mục chưa hết hạn): fail-closed trả Retry-After thay vì bỏ qua
                assertThat(limiter.checkRetryAfterSeconds(overlongUser, spoofIp))
                        .isPresent();
            }
            limiter.recordFailure(overlongUser, spoofIp);
            assertThat(limiter.trackedUsernameCount()).isLessThanOrEqualTo(4);
            assertThat(limiter.trackedIpCount()).isLessThanOrEqualTo(4);
        }

        // Khóa của admin KHÔNG bị đuổi bởi loạt username giả (vẫn còn bị chặn 290s)
        assertThat(limiter.checkRetryAfterSeconds("admin", "203.0.113.200")).hasValue(290L);
        // Khóa mới chưa từng thấy khi cả hai bảng đang đầy mục chưa hết hạn cũng bị chặn fail-closed
        assertThat(limiter.checkRetryAfterSeconds("unseen-user", "203.0.113.201")).hasValue(290L);

        // Sau khi mục đầu tiên (t=0) hết cửa sổ 5 phút -> giải phóng 1 slot mới và mở khóa admin
        clock.advance(Duration.ofSeconds(290));
        assertThat(limiter.trackedUsernameCount()).isEqualTo(3);
        assertThat(limiter.checkRetryAfterSeconds("admin", "203.0.113.200")).isEmpty();

        // Hết nốt 10s còn lại -> dọn sạch hoàn toàn bộ nhớ
        clock.advance(Duration.ofSeconds(10));
        assertThat(limiter.trackedUsernameCount()).isZero();
        assertThat(limiter.trackedIpCount()).isZero();
    }

    @Test
    void remainsThreadSafeAndRespectsCapUnderConcurrentContention() throws Exception {
        MutableClock clock = new MutableClock(Instant.parse("2026-12-18T12:00:00Z"));
        LoginRateLimiter limiter = new LoginRateLimiter(5, 20, Duration.ofMinutes(5), 16, clock);
        int threads = 8;
        int iterationsPerThread = 40;
        ExecutorService pool = Executors.newFixedThreadPool(threads);
        CountDownLatch ready = new CountDownLatch(threads);
        CountDownLatch go = new CountDownLatch(1);
        AtomicInteger allowedTargetAttempts = new AtomicInteger();

        try {
            List<Future<?>> futures = new ArrayList<>();
            for (int t = 0; t < threads; t++) {
                int tid = t;
                futures.add(pool.submit(() -> {
                    ready.countDown();
                    go.await(5, TimeUnit.SECONDS);
                    for (int i = 0; i < iterationsPerThread; i++) {
                        // Một nửa luồng dội cùng user "admin", nửa còn lại rải nhiều key để thử ép tràn bảng
                        if ((tid + i) % 2 == 0) {
                            OptionalLong blocked = limiter.checkRetryAfterSeconds("admin", "198.51.100." + tid);
                            if (blocked.isEmpty()) {
                                allowedTargetAttempts.incrementAndGet();
                                limiter.recordFailure("admin", "198.51.100." + tid);
                            }
                        } else {
                            String key = "flood-" + tid + "-" + i;
                            limiter.checkRetryAfterSeconds(key, "192.0.2." + ((tid * 40 + i) % 250));
                            limiter.recordFailure(key, "192.0.2." + ((tid * 40 + i) % 250));
                        }
                    }
                    return null;
                }));
            }
            assertThat(ready.await(5, TimeUnit.SECONDS)).isTrue();
            go.countDown();
            for (Future<?> f : futures) {
                f.get(10, TimeUnit.SECONDS);
            }
        } finally {
            pool.shutdownNow();
        }

        assertThat(limiter.trackedUsernameCount()).isLessThanOrEqualTo(16);
        assertThat(limiter.trackedIpCount()).isLessThanOrEqualTo(16);
        assertThat(limiter.checkRetryAfterSeconds("admin", "203.0.113.99")).isPresent();
        // Với các luồng check-then-record không khóa ngoài, tối đa chỉ một vài luồng qua đồng thời trước lần ghi thứ 5
        assertThat(allowedTargetAttempts.get()).isGreaterThanOrEqualTo(5);
    }
}
