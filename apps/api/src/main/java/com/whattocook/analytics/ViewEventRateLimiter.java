package com.whattocook.analytics;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayDeque;
import java.util.Deque;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Objects;

/**
 * Rate-limiter một instance trong bộ nhớ cho endpoint ghi view (T20 §7):
 * - Trần tổng (mặc định 300 req/phút): tính mọi request vào endpoint (kể cả input sai / dedupe).
 * - Trần phiên (mặc định 30 req/phút/mã phiên): tính request có mã phiên hợp lệ.
 * - Bộ đếm theo phiên có TTL theo cửa sổ và trần số mục hữu hạn; dọn khóa hết hạn và fail-closed khi đầy.
 */
public final class ViewEventRateLimiter {

    public record RateLimitDecision(boolean allowed, long retryAfterSeconds) {}

    private final int maxRequestsPerSession;
    private final Duration sessionWindow;
    private final int maxRequestsGlobal;
    private final Duration globalWindow;
    private final int maxTrackedSessions;
    private final Clock clock;

    private final Deque<Instant> globalTimestamps = new ArrayDeque<>();
    private final LinkedHashMap<String, Deque<Instant>> sessionTimestamps =
            new LinkedHashMap<>(64, 0.75f, false);

    public ViewEventRateLimiter(
            int maxRequestsPerSession,
            Duration sessionWindow,
            int maxRequestsGlobal,
            Duration globalWindow,
            int maxTrackedSessions,
            Clock clock) {
        if (maxRequestsPerSession < 1 || maxRequestsGlobal < 1 || maxTrackedSessions < 1) {
            throw new IllegalArgumentException("Ngưỡng và trần analytics rate-limit phải >= 1");
        }
        Objects.requireNonNull(sessionWindow, "sessionWindow");
        Objects.requireNonNull(globalWindow, "globalWindow");
        if (sessionWindow.isZero() || sessionWindow.isNegative()
                || globalWindow.isZero() || globalWindow.isNegative()) {
            throw new IllegalArgumentException("Cửa sổ analytics rate-limit phải > 0");
        }
        this.maxRequestsPerSession = maxRequestsPerSession;
        this.sessionWindow = sessionWindow;
        this.maxRequestsGlobal = maxRequestsGlobal;
        this.globalWindow = globalWindow;
        this.maxTrackedSessions = maxTrackedSessions;
        this.clock = Objects.requireNonNull(clock, "clock");
    }

    public synchronized RateLimitDecision tryAcquire(String validSessionId) {
        Instant now = clock.instant();
        pruneDeque(globalTimestamps, now.minus(globalWindow));
        if (globalTimestamps.size() >= maxRequestsGlobal) {
            long retry = remainingSeconds(now, globalTimestamps.peekFirst().plus(globalWindow));
            return new RateLimitDecision(false, retry);
        }

        if (validSessionId == null) {
            globalTimestamps.addLast(now);
            return new RateLimitDecision(true, 0L);
        }

        Instant sessionCutoff = now.minus(sessionWindow);
        Deque<Instant> sessionDeque = sessionTimestamps.get(validSessionId);
        if (sessionDeque != null) {
            pruneDeque(sessionDeque, sessionCutoff);
            if (sessionDeque.isEmpty()) {
                sessionTimestamps.remove(validSessionId);
                sessionDeque = null;
            } else if (sessionDeque.size() >= maxRequestsPerSession) {
                long retry = remainingSeconds(now, sessionDeque.peekFirst().plus(sessionWindow));
                // Vẫn tính vào trần tổng vì request hợp lệ đã đi qua cửa endpoint khi trần tổng chưa cạn.
                globalTimestamps.addLast(now);
                return new RateLimitDecision(false, retry);
            }
        }

        if (sessionDeque == null) {
            if (sessionTimestamps.size() >= maxTrackedSessions) {
                sweepExpired(sessionTimestamps, sessionCutoff);
            }
            if (sessionTimestamps.size() >= maxTrackedSessions) {
                // Fail-closed khi bảng phiên đầy mục chưa hết hạn: không nới bộ nhớ hay bỏ qua limiter.
                Deque<Instant> earliest = sessionTimestamps.values().iterator().next();
                long retry = remainingSeconds(now, earliest.peekLast().plus(sessionWindow));
                globalTimestamps.addLast(now);
                return new RateLimitDecision(false, retry);
            }
            sessionDeque = new ArrayDeque<>(Math.min(maxRequestsPerSession, 16));
        }

        globalTimestamps.addLast(now);
        sessionDeque.addLast(now);
        sessionTimestamps.remove(validSessionId);
        sessionTimestamps.put(validSessionId, sessionDeque);
        return new RateLimitDecision(true, 0L);
    }

    public synchronized void purgeExpired() {
        Instant now = clock.instant();
        pruneDeque(globalTimestamps, now.minus(globalWindow));
        sweepExpired(sessionTimestamps, now.minus(sessionWindow));
    }

    public synchronized int trackedSessionCount() {
        sweepExpired(sessionTimestamps, clock.instant().minus(sessionWindow));
        return sessionTimestamps.size();
    }

    public synchronized int currentGlobalCount() {
        pruneDeque(globalTimestamps, clock.instant().minus(globalWindow));
        return globalTimestamps.size();
    }

    synchronized int rawTrackedSessionCount() {
        return sessionTimestamps.size();
    }

    synchronized int rawGlobalCount() {
        return globalTimestamps.size();
    }

    private static long remainingSeconds(Instant now, Instant unlockAt) {
        long remainingMillis = Duration.between(now, unlockAt).toMillis();
        return Math.max(1L, (remainingMillis + 999L) / 1000L);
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
}
