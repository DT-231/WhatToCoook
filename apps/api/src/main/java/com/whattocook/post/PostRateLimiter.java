package com.whattocook.post;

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
 * Giới hạn tốc độ đăng/sửa bài cộng đồng trong bộ nhớ theo {@code memberId} (T32 AC8):
 * - Hai bucket độc lập: {@link Action#CREATE} (mặc định 10/giờ) và {@link Action#EDIT} (mặc định 60/giờ cho PUT/DELETE).
 * - Lựa chọn thiết kế: chỉ tiêu thụ hạn mức khi request đã vượt qua validation, kiểm quyền và version check;
 *   lỗi 400/404/409 không bị trừ nhầm vào hạn mức đăng/sửa. Khi đã chạm trần, pre-check trả ngay 429 + Retry-After.
 * - Có TTL theo cửa sổ và trần số member theo dõi (fail-closed khi đầy, tương tự LoginRateLimiter/ViewEventRateLimiter).
 */
@Component
public class PostRateLimiter {

    public enum Action {
        CREATE,
        EDIT
    }

    private final int maxCreatesPerMember;
    private final Duration createWindow;
    private final int maxEditsPerMember;
    private final Duration editWindow;
    private final int maxTrackedMembers;
    private final Clock clock;

    private final LinkedHashMap<Long, Deque<Instant>> createEvents = new LinkedHashMap<>(64, 0.75f, false);
    private final LinkedHashMap<Long, Deque<Instant>> editEvents = new LinkedHashMap<>(64, 0.75f, false);

    @Autowired
    public PostRateLimiter(
            @Value("${whattocook.post.rate-limit.max-creates-per-member:10}") int maxCreatesPerMember,
            @Value("${whattocook.post.rate-limit.create-window:1h}") Duration createWindow,
            @Value("${whattocook.post.rate-limit.max-edits-per-member:60}") int maxEditsPerMember,
            @Value("${whattocook.post.rate-limit.edit-window:1h}") Duration editWindow,
            @Value("${whattocook.post.rate-limit.max-tracked-members:50000}") int maxTrackedMembers,
            Clock clock) {
        if (maxCreatesPerMember < 1 || maxEditsPerMember < 1 || maxTrackedMembers < 1) {
            throw new IllegalArgumentException("Ngưỡng rate-limit bài đăng phải >= 1");
        }
        Objects.requireNonNull(createWindow, "createWindow");
        Objects.requireNonNull(editWindow, "editWindow");
        if (createWindow.isZero() || createWindow.isNegative()
                || editWindow.isZero() || editWindow.isNegative()) {
            throw new IllegalArgumentException("Cửa sổ rate-limit bài đăng phải > 0");
        }
        this.maxCreatesPerMember = maxCreatesPerMember;
        this.createWindow = createWindow;
        this.maxEditsPerMember = maxEditsPerMember;
        this.editWindow = editWindow;
        this.maxTrackedMembers = maxTrackedMembers;
        this.clock = Objects.requireNonNull(clock, "clock");
    }

    /** Kiểm tra trước không ghi nhận lượt mới; trả OptionalLong chứa Retry-After (giây) nếu đang bị chặn. */
    public synchronized OptionalLong checkBlocked(long memberId, Action action) {
        Instant now = clock.instant();
        LinkedHashMap<Long, Deque<Instant>> map = mapFor(action);
        Duration window = windowFor(action);
        int limit = limitFor(action);
        Instant cutoff = now.minus(window);
        long retry = checkBucket(map, memberId, limit, window, now, cutoff);
        return retry > 0L ? OptionalLong.of(retry) : OptionalLong.empty();
    }

    /** Kiểm tra nguyên tử và ghi nhận một thao tác thành công; trả empty nếu cho phép, ngược lại Retry-After (giây). */
    public synchronized OptionalLong tryAcquire(long memberId, Action action) {
        Instant now = clock.instant();
        LinkedHashMap<Long, Deque<Instant>> map = mapFor(action);
        Duration window = windowFor(action);
        int limit = limitFor(action);
        Instant cutoff = now.minus(window);

        long retry = checkBucket(map, memberId, limit, window, now, cutoff);
        if (retry > 0L) {
            return OptionalLong.of(retry);
        }

        Deque<Instant> timestamps = map.get(memberId);
        if (timestamps == null) {
            timestamps = new ArrayDeque<>(Math.min(limit, 16));
        } else {
            map.remove(memberId);
        }
        timestamps.addLast(now);
        map.put(memberId, timestamps);
        return OptionalLong.empty();
    }

    public synchronized void purgeExpired() {
        Instant now = clock.instant();
        sweepExpired(createEvents, now.minus(createWindow));
        sweepExpired(editEvents, now.minus(editWindow));
    }

    private LinkedHashMap<Long, Deque<Instant>> mapFor(Action action) {
        return action == Action.CREATE ? createEvents : editEvents;
    }

    private Duration windowFor(Action action) {
        return action == Action.CREATE ? createWindow : editWindow;
    }

    private int limitFor(Action action) {
        return action == Action.CREATE ? maxCreatesPerMember : maxEditsPerMember;
    }

    private long checkBucket(
            LinkedHashMap<Long, Deque<Instant>> map,
            long memberId,
            int limit,
            Duration window,
            Instant now,
            Instant cutoff) {
        Deque<Instant> timestamps = map.get(memberId);
        if (timestamps == null) {
            if (map.size() < maxTrackedMembers) {
                return 0L;
            }
            sweepExpired(map, cutoff);
            if (map.size() < maxTrackedMembers) {
                return 0L;
            }
            Deque<Instant> earliest = map.values().iterator().next();
            return remainingSeconds(now, earliest.peekLast().plus(window));
        }
        pruneDeque(timestamps, cutoff);
        if (timestamps.isEmpty()) {
            map.remove(memberId);
            return 0L;
        }
        if (timestamps.size() < limit) {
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

    private static void sweepExpired(LinkedHashMap<Long, Deque<Instant>> map, Instant cutoff) {
        Iterator<Map.Entry<Long, Deque<Instant>>> it = map.entrySet().iterator();
        while (it.hasNext()) {
            Deque<Instant> dq = it.next().getValue();
            pruneDeque(dq, cutoff);
            if (dq.isEmpty()) {
                it.remove();
            }
        }
    }
}
