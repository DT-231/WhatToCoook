package com.whattocook.member;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.whattocook.member.MemberExceptions.MemberServiceUnavailableException;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.Test;
import org.springframework.session.MapSession;

class MemberSessionRegistryTest {

    static final class MutableClock extends Clock {
        private final AtomicReference<Instant> now =
                new AtomicReference<>(Instant.parse("2026-12-21T12:00:00Z"));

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
    void enforcesMaxSessionsWithoutEvictingActiveAndSweepsExpiredEntries() {
        MutableClock clock = new MutableClock();
        MemberSessionRegistry registry =
                new MemberSessionRegistry(Duration.ofMinutes(30), Duration.ofHours(8), 2, clock);

        MapSession s1 = createActiveSession(registry, 101L, clock.instant());
        MapSession s2 = createActiveSession(registry, 102L, clock.instant());
        assertThat(registry.activeSessionCount()).isEqualTo(2);

        // Bảng phiên đầy các phiên đang hoạt động -> từ chối 503, không đuổi s1 hay s2.
        assertThatThrownBy(() -> registry.ensureCapacityForNewSession(false))
                .isInstanceOf(MemberServiceUnavailableException.class);
        assertThat(registry.sessionRepository().findById(s1.getId())).isNotNull();
        assertThat(registry.sessionRepository().findById(s2.getId())).isNotNull();

        // Quá idle 30m -> quét dọn sạch và cho phép tạo phiên mới.
        clock.advance(Duration.ofMinutes(31));
        registry.ensureCapacityForNewSession(false);
        assertThat(registry.activeSessionCount()).isZero();
        assertThat(registry.sessionRepository().findById(s1.getId())).isNull();

        // Thu hồi toàn bộ phiên theo memberId.
        MapSession s3 = createActiveSession(registry, 201L, clock.instant());
        MapSession s4 = createActiveSession(registry, 201L, clock.instant());
        assertThat(registry.activeSessionCount()).isEqualTo(2);
        registry.revokeAllSessionsForMember(201L);
        assertThat(registry.activeSessionCount()).isZero();
        assertThat(registry.sessionRepository().findById(s3.getId())).isNull();
        assertThat(registry.sessionRepository().findById(s4.getId())).isNull();
    }

    private static MapSession createActiveSession(
            MemberSessionRegistry registry, long memberId, Instant now) {
        registry.ensureCapacityForNewSession(false);
        MapSession session = registry.sessionRepository().createSession();
        session.setAttribute(MemberSessionRegistry.MEMBER_ID_ATTR, memberId);
        session.setAttribute(MemberSessionRegistry.LOGIN_AT_EPOCH_MILLIS_ATTR, now.toEpochMilli());
        session.setAttribute(MemberSessionRegistry.LAST_ACTIVE_EPOCH_MILLIS_ATTR, now.toEpochMilli());
        registry.sessionRepository().save(session);
        registry.registerSession(memberId, session.getId());
        return session;
    }
}
