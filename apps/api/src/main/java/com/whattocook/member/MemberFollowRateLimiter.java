package com.whattocook.member;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayDeque;
import java.util.Deque;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Objects;
import java.util.OptionalLong;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/**
 * Giới hạn tốc độ follow/unfollow trong bộ nhớ theo {@code memberId} (T35):
 * - Mặc định 60 thao tác/giờ/thành viên (cấu hình được).
 * - Lựa chọn thiết kế: yêu cầu bị từ chối do validation/nghiệp vụ (400 CANNOT_FOLLOW_SELF, 404 mục tiêu không hợp lệ)
 *   không tiêu thụ hạn mức; chỉ tính khi thao tác follow/unfollow hợp lệ được thực thi.
 *   Khi đã chạm trần, pre-check trả ngay 429 + Retry-After.
 */
@Component
public class MemberFollowRateLimiter {

    private final int maxActionsPerMember;
    private final Duration window;
    private final int maxTrackedMembers;
    private final Clock clock;
    private final LinkedHashMap<Long, Deque<Instant>> events = new LinkedHashMap<>(64, 0.75f, false);

    @Autowired
    public MemberFollowRateLimiter(
            @Value("${whattocook.member.follow.rate-limit.max-actions-per-member:60}") int maxActionsPerMember,
            @Value("${whattocook.member.follow.rate-limit.window:1h}") Duration window,
            @Value("${whattocook.member.follow.rate-limit.max-tracked-members:50000}") int maxTrackedMembers,
            Clock clock) {
        if (maxActionsPerMember < 1 || maxTrackedMembers < 1) {
            throw new IllegalArgumentException("Ngưỡng rate-limit follow phải >= 1");
        }
        Objects.requireNonNull(window, "window");
        if (window.isZero() || window.isNegative()) {
            throw new IllegalArgumentException("Cửa sổ rate-limit follow phải > 0");
        }
        this.maxActionsPerMember = maxActionsPerMember;
        this.window = window;
        this.maxTrackedMembers = maxTrackedMembers;
        this.clock = Objects.requireNonNull(clock, "clock");
    }

    public synchronized OptionalLong checkBlocked(long memberId) {
        Instant now = clock.instant();
        long retry = checkBucket(memberId, now, now.minus(window));
        return retry > 0L ? OptionalLong.of(retry) : OptionalLong.empty();
    }

    public synchronized OptionalLong tryAcquire(long memberId) {
        Instant now = clock.instant();
        long retry = checkBucket(memberId, now, now.minus(window));
        if (retry > 0L) {
            return OptionalLong.of(retry);
        }
        Deque<Instant> timestamps = events.get(memberId);
        if (timestamps == null) {
            timestamps = new ArrayDeque<>(Math.min(maxActionsPerMember, 16));
        } else {
            events.remove(memberId);
        }
        timestamps.addLast(now);
        events.put(memberId, timestamps);
        return OptionalLong.empty();
    }

    public synchronized void purgeExpired() {
        sweepExpired(clock.instant().minus(window));
    }

    private long checkBucket(long memberId, Instant now, Instant cutoff) {
        Deque<Instant> timestamps = events.get(memberId);
        if (timestamps == null) {
            if (events.size() < maxTrackedMembers) {
                return 0L;
            }
            sweepExpired(cutoff);
            if (events.size() < maxTrackedMembers) {
                return 0L;
            }
            Deque<Instant> earliest = events.values().iterator().next();
            return remainingSeconds(now, earliest.peekLast().plus(window));
        }
        pruneDeque(timestamps, cutoff);
        if (timestamps.isEmpty()) {
            events.remove(memberId);
            return 0L;
        }
        if (timestamps.size() < maxActionsPerMember) {
            return 0L;
        }
        return remainingSeconds(now, timestamps.peekFirst().plus(window));
    }

    private static long remainingSeconds(Instant now, Instant unlockAt) {
        long millis = Duration.between(now, unlockAt).toMillis();
        return Math.max(1L, (millis + 999L) / 1000L);
    }

    private static void pruneDeque(Deque<Instant> deque, Instant cutoff) {
        while (!deque.isEmpty() && !deque.peekFirst().isAfter(cutoff)) {
            deque.pollFirst();
        }
    }

    private void sweepExpired(Instant cutoff) {
        Iterator<Map.Entry<Long, Deque<Instant>>> it = events.entrySet().iterator();
        while (it.hasNext()) {
            Deque<Instant> dq = it.next().getValue();
            pruneDeque(dq, cutoff);
            if (dq.isEmpty()) {
                it.remove();
            }
        }
    }
}
