package com.whattocook.member;

import com.whattocook.member.MemberExceptions.MemberServiceUnavailableException;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Iterator;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.session.MapSession;
import org.springframework.session.MapSessionRepository;
import org.springframework.session.Session;
import org.springframework.stereotype.Component;

/**
 * Quản lý kho phiên thành viên một instance bằng {@link MapSessionRepository} riêng biệt khỏi admin (T27 §4.2):
 * - Dọn các mục hết hạn theo cả idle timeout và absolute timeout khi truy cập hoặc tạo mới.
 * - Giới hạn trần dung lượng {@code maxSessions}; khi đầy sau khi đã dọn hết hạn thì từ chối tạm 503.
 * - Theo dõi danh sách sessionId theo {@code memberId} để thu hồi toàn bộ khi reset mật khẩu hoặc xóa tài khoản.
 */
@Component
public class MemberSessionRegistry {

    public static final String LOGIN_AT_EPOCH_MILLIS_ATTR = "WTC_MEMBER_LOGIN_AT_EPOCH_MILLIS";
    public static final String LAST_ACTIVE_EPOCH_MILLIS_ATTR = "WTC_MEMBER_LAST_ACTIVE_EPOCH_MILLIS";
    public static final String MEMBER_ID_ATTR = "WTC_MEMBER_ID";

    private final Map<String, Session> backingMap = new ConcurrentHashMap<>();
    private final MapSessionRepository sessionRepository = new MapSessionRepository(backingMap);
    private final Map<Long, Set<String>> sessionsByMember = new ConcurrentHashMap<>();
    private final Duration idleTimeout;
    private final Duration absoluteTimeout;
    private final int maxSessions;
    private final Clock clock;

    public MemberSessionRegistry(
            @Value("${whattocook.member.session.idle-timeout:30m}") Duration idleTimeout,
            @Value("${whattocook.member.session.absolute-timeout:8h}") Duration absoluteTimeout,
            @Value("${whattocook.member.session.max-sessions:10000}") int maxSessions,
            Clock clock) {
        if (idleTimeout == null || idleTimeout.isZero() || idleTimeout.isNegative()) {
            throw new IllegalArgumentException("whattocook.member.session.idle-timeout phải > 0");
        }
        if (absoluteTimeout == null || absoluteTimeout.isZero() || absoluteTimeout.isNegative()) {
            throw new IllegalArgumentException("whattocook.member.session.absolute-timeout phải > 0");
        }
        if (maxSessions < 1) {
            throw new IllegalArgumentException("whattocook.member.session.max-sessions phải >= 1");
        }
        this.idleTimeout = idleTimeout;
        this.absoluteTimeout = absoluteTimeout;
        this.maxSessions = maxSessions;
        this.clock = Objects.requireNonNull(clock, "clock");
        this.sessionRepository.setDefaultMaxInactiveInterval(idleTimeout);
    }

    public MapSessionRepository sessionRepository() {
        return sessionRepository;
    }

    public Duration idleTimeout() {
        return idleTimeout;
    }

    public Duration absoluteTimeout() {
        return absoluteTimeout;
    }

    public synchronized void ensureCapacityForNewSession(boolean alreadyHasSession) {
        sweepExpiredSessions();
        if (!alreadyHasSession && backingMap.size() >= maxSessions) {
            throw new MemberServiceUnavailableException("Hệ thống tạm đầy phiên thành viên. Vui lòng thử lại sau.");
        }
    }

    public synchronized void registerSession(long memberId, String sessionId) {
        if (sessionId == null || sessionId.isBlank()) {
            return;
        }
        sessionsByMember
                .computeIfAbsent(memberId, ignored -> ConcurrentHashMap.newKeySet())
                .add(sessionId);
    }

    public synchronized void unregisterSession(Long memberId, String sessionId) {
        if (memberId != null && sessionId != null) {
            Set<String> ids = sessionsByMember.get(memberId);
            if (ids != null) {
                ids.remove(sessionId);
                if (ids.isEmpty()) {
                    sessionsByMember.remove(memberId);
                }
            }
        }
    }

    public synchronized void revokeAllSessionsForMember(long memberId) {
        Set<String> ids = sessionsByMember.remove(memberId);
        if (ids != null) {
            for (String sessionId : ids) {
                sessionRepository.deleteById(sessionId);
            }
        }
        // Quét phòng hờ nếu session đổi ID chưa kịp cập nhật index.
        Iterator<Map.Entry<String, Session>> it = backingMap.entrySet().iterator();
        while (it.hasNext()) {
            Session s = it.next().getValue();
            Object attrMemberId = s.getAttribute(MEMBER_ID_ATTR);
            if (attrMemberId instanceof Long id && id == memberId) {
                it.remove();
            }
        }
    }

    public synchronized int sweepExpiredSessions() {
        Instant now = clock.instant();
        int removed = 0;
        Iterator<Map.Entry<String, Session>> it = backingMap.entrySet().iterator();
        while (it.hasNext()) {
            Map.Entry<String, Session> entry = it.next();
            Session session = entry.getValue();
            if (isExpiredAt(session, now)) {
                Object attrMemberId = session.getAttribute(MEMBER_ID_ATTR);
                if (attrMemberId instanceof Long memberId) {
                    unregisterSession(memberId, entry.getKey());
                }
                it.remove();
                removed++;
            }
        }
        return removed;
    }

    public synchronized int activeSessionCount() {
        sweepExpiredSessions();
        return backingMap.size();
    }

    private boolean isExpiredAt(Session session, Instant now) {
        if (session instanceof MapSession mapSession && mapSession.isExpired()) {
            return true;
        }
        Object rawLoginAt = session.getAttribute(LOGIN_AT_EPOCH_MILLIS_ATTR);
        if (rawLoginAt instanceof Long loginAtMillis) {
            Instant loginAt = Instant.ofEpochMilli(loginAtMillis);
            if (Duration.between(loginAt, now).compareTo(absoluteTimeout) >= 0) {
                return true;
            }
        }
        Object rawLastActive = session.getAttribute(LAST_ACTIVE_EPOCH_MILLIS_ATTR);
        if (rawLastActive instanceof Long lastActiveMillis) {
            Instant lastActive = Instant.ofEpochMilli(lastActiveMillis);
            if (Duration.between(lastActive, now).compareTo(idleTimeout) >= 0) {
                return true;
            }
        }
        return false;
    }
}
