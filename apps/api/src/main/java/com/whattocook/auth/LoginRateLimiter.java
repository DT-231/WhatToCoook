package com.whattocook.auth;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.text.Normalizer;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayDeque;
import java.util.Deque;
import java.util.HexFormat;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.OptionalLong;

/**
 * Rate-limit đăng nhập sai trong bộ nhớ có TTL và trần số mục hữu hạn (SEC-14).
 * Chỉ đếm lần đăng nhập thất bại; tự mở khi hết cửa sổ thời gian (không khóa vĩnh viễn).
 * Khi bộ nhớ chạm trần {@code maxTrackedKeys} mục chưa hết hạn, từ chối fail-closed (trả Retry-After)
 * thay vì đuổi mục đang bị khóa để chống tấn công làm tràn bảng né giới hạn.
 */
public final class LoginRateLimiter {

    private final int maxFailuresPerUsername;
    private final int maxFailuresPerIp;
    private final Duration window;
    private final int maxTrackedKeys;
    private final Clock clock;

    private final LinkedHashMap<String, Deque<Instant>> usernameFailures = new LinkedHashMap<>(64, 0.75f, false);
    private final LinkedHashMap<String, Deque<Instant>> ipFailures = new LinkedHashMap<>(64, 0.75f, false);

    public LoginRateLimiter(
            int maxFailuresPerUsername, int maxFailuresPerIp, Duration window, int maxTrackedKeys, Clock clock) {
        if (maxFailuresPerUsername < 1 || maxFailuresPerIp < 1 || maxTrackedKeys < 1) {
            throw new IllegalArgumentException("Ngưỡng rate-limit phải >= 1");
        }
        Objects.requireNonNull(window, "window");
        if (window.isZero() || window.isNegative()) {
            throw new IllegalArgumentException("Cửa sổ rate-limit phải > 0");
        }
        this.maxFailuresPerUsername = maxFailuresPerUsername;
        this.maxFailuresPerIp = maxFailuresPerIp;
        this.window = window;
        this.maxTrackedKeys = maxTrackedKeys;
        this.clock = Objects.requireNonNull(clock, "clock");
    }

    public synchronized OptionalLong checkRetryAfterSeconds(String rawUsername, String clientIp) {
        Instant now = clock.instant();
        Instant cutoff = now.minus(window);

        long ipRetry = checkBucket(ipFailures, normalizeIpKey(clientIp), maxFailuresPerIp, now, cutoff);
        long userRetry = 0L;
        String userKey = normalizeUsernameKey(rawUsername);
        if (userKey != null) {
            userRetry = checkBucket(usernameFailures, userKey, maxFailuresPerUsername, now, cutoff);
        }

        long maxRetry = Math.max(ipRetry, userRetry);
        return maxRetry > 0L ? OptionalLong.of(maxRetry) : OptionalLong.empty();
    }

    public synchronized void recordFailure(String rawUsername, String clientIp) {
        Instant now = clock.instant();
        Instant cutoff = now.minus(window);

        recordInBucket(ipFailures, normalizeIpKey(clientIp), maxFailuresPerIp, now, cutoff);
        String userKey = normalizeUsernameKey(rawUsername);
        if (userKey != null) {
            recordInBucket(usernameFailures, userKey, maxFailuresPerUsername, now, cutoff);
        }
    }

    public synchronized int trackedUsernameCount() {
        sweepExpired(usernameFailures, clock.instant().minus(window));
        return usernameFailures.size();
    }

    public synchronized int trackedIpCount() {
        sweepExpired(ipFailures, clock.instant().minus(window));
        return ipFailures.size();
    }

    private long checkBucket(
            LinkedHashMap<String, Deque<Instant>> map, String key, int threshold, Instant now, Instant cutoff) {
        Deque<Instant> timestamps = map.get(key);
        if (timestamps == null) {
            if (map.size() < maxTrackedKeys) {
                return 0L;
            }
            sweepExpired(map, cutoff);
            if (map.size() < maxTrackedKeys) {
                return 0L;
            }
            // Fail-closed khi bảng đã đầy các mục chưa hết hạn: chờ tới khi mục hết hạn sớm nhất giải phóng chỗ.
            Deque<Instant> earliestExpiring = map.values().iterator().next();
            Instant slotFreeAt = earliestExpiring.peekLast().plus(window);
            return remainingSeconds(now, slotFreeAt);
        }
        pruneDeque(timestamps, cutoff);
        if (timestamps.isEmpty()) {
            map.remove(key);
            return 0L;
        }
        if (timestamps.size() < threshold) {
            return 0L;
        }
        return remainingSeconds(now, timestamps.peekFirst().plus(window));
    }

    private static long remainingSeconds(Instant now, Instant unlockAt) {
        long remainingMillis = Duration.between(now, unlockAt).toMillis();
        return Math.max(1L, (remainingMillis + 999L) / 1000L);
    }

    private void recordInBucket(
            LinkedHashMap<String, Deque<Instant>> map,
            String key,
            int threshold,
            Instant now,
            Instant cutoff) {
        Deque<Instant> timestamps = map.get(key);
        if (timestamps != null) {
            pruneDeque(timestamps, cutoff);
            if (timestamps.isEmpty()) {
                map.remove(key);
            } else {
                if (timestamps.size() < threshold) {
                    timestamps.addLast(now);
                    map.remove(key);
                    map.put(key, timestamps);
                }
                return;
            }
        }
        if (map.size() >= maxTrackedKeys) {
            sweepExpired(map, cutoff);
        }
        if (map.size() >= maxTrackedKeys) {
            // Không đuổi mục chưa hết hạn (fail-closed); checkRetryAfterSeconds sẽ trả 429 cho khóa mới khi bảng đầy.
            return;
        }
        Deque<Instant> created = new ArrayDeque<>(Math.min(threshold, 8));
        created.addLast(now);
        map.put(key, created);
    }

    private static void pruneDeque(Deque<Instant> deque, Instant cutoff) {
        while (!deque.isEmpty() && !deque.peekFirst().isAfter(cutoff)) {
            deque.pollFirst();
        }
    }

    private static void sweepExpired(LinkedHashMap<String, Deque<Instant>> map, Instant cutoff) {
        Iterator<Map.Entry<String, Deque<Instant>>> it = map.entrySet().iterator();
        while (it.hasNext()) {
            Deque<Instant> dq = it.next().getValue();
            pruneDeque(dq, cutoff);
            if (dq.isEmpty()) {
                it.remove();
            }
        }
    }

    private static String normalizeIpKey(String clientIp) {
        return (clientIp == null || clientIp.isBlank()) ? "unknown" : clientIp.trim();
    }

    private static String normalizeUsernameKey(String rawUsername) {
        if (rawUsername == null) {
            return null;
        }
        String normalized = Normalizer.normalize(rawUsername, Normalizer.Form.NFC)
                .trim()
                .toLowerCase(Locale.ROOT);
        if (normalized.isEmpty()) {
            return null;
        }
        if (normalized.length() <= 128) {
            return normalized;
        }
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256")
                    .digest(normalized.getBytes(StandardCharsets.UTF_8));
            return "sha256:" + HexFormat.of().formatHex(digest);
        } catch (NoSuchAlgorithmException ex) {
            throw new IllegalStateException(ex);
        }
    }
}
