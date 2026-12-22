package com.whattocook.member;

import com.whattocook.member.MemberExceptions.MemberRateLimitException;
import com.whattocook.member.MemberExceptions.MemberServiceUnavailableException;
import com.whattocook.member.MemberRateLimitEvent.BucketType;
import jakarta.persistence.EntityManager;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.InvalidKeyException;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.HexFormat;
import java.util.List;
import java.util.Locale;
import java.util.Objects;
import java.util.OptionalLong;
import java.util.Set;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.env.Environment;
import org.springframework.core.env.Profiles;
import org.springframework.dao.DataAccessException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Bộ đếm hạn mức PostgreSQL cho luồng thành viên (T27 §4.5, MA-AC22/24/36, MA-BR10/11/17):
 * - Khóa HMAC-SHA256 giả danh ổn định qua restart; tách biệt hoàn toàn khỏi admin.
 * - Ngân sách gửi thư dùng chung register/resend/forgot: 3/h/email, 10/h/IP, cooldown 60s/email.
 * - Hạn mức sai mật khẩu dùng chung login và xác nhận xóa: 5/5m/email, 20/5m/IP.
 * - Khóa advisory theo thứ tự cố định (login_email < login_ip < mail_email < mail_ip) để tránh deadlock.
 */
@Service
public class MemberRateLimitService {

    private static final String DEFAULT_LOCAL_HMAC_SECRET =
            "local-dev-member-counter-hmac-secret-do-not-use-in-prod";
    private static final Set<String> BLOCKED_PROD_SECRETS =
            Set.of(DEFAULT_LOCAL_HMAC_SECRET, "change-me", "whattocook");
    private static final List<BucketType> MAIL_BUCKETS = List.of(BucketType.mail_email, BucketType.mail_ip);
    private static final List<BucketType> LOGIN_BUCKETS = List.of(BucketType.login_email, BucketType.login_ip);

    private final MemberRateLimitEventRepository eventRepository;
    private final MemberAccountRepository accountRepository;
    private final EntityManager entityManager;
    private final Environment environment;
    private final Clock clock;
    private final String rawHmacSecret;
    private final byte[] hmacKeyBytes;

    private final int mailMaxPerEmail;
    private final int mailMaxPerIp;
    private final Duration mailWindow;
    private final Duration mailCooldown;
    private final int mailMaxTrackedKeys;

    private final int loginMaxPerEmail;
    private final int loginMaxPerIp;
    private final Duration loginWindow;
    private final int loginMaxTrackedKeys;

    public MemberRateLimitService(
            MemberRateLimitEventRepository eventRepository,
            MemberAccountRepository accountRepository,
            EntityManager entityManager,
            Clock clock,
            Environment environment,
            @Value("${whattocook.member.rate-limit.hmac-secret:}") String hmacSecret,
            @Value("${whattocook.member.mail-rate-limit.max-per-email:3}") int mailMaxPerEmail,
            @Value("${whattocook.member.mail-rate-limit.max-per-ip:10}") int mailMaxPerIp,
            @Value("${whattocook.member.mail-rate-limit.window:1h}") Duration mailWindow,
            @Value("${whattocook.member.mail-rate-limit.cooldown-per-email:60s}") Duration mailCooldown,
            @Value("${whattocook.member.mail-rate-limit.max-tracked-keys:50000}") int mailMaxTrackedKeys,
            @Value("${whattocook.member.login-rate-limit.max-failures-per-email:5}") int loginMaxPerEmail,
            @Value("${whattocook.member.login-rate-limit.max-failures-per-ip:20}") int loginMaxPerIp,
            @Value("${whattocook.member.login-rate-limit.window:5m}") Duration loginWindow,
            @Value("${whattocook.member.login-rate-limit.max-tracked-keys:50000}") int loginMaxTrackedKeys) {
        if (hmacSecret == null || hmacSecret.isBlank()) {
            throw new IllegalStateException("MEMBER_COUNTER_HMAC_SECRET không được để trống.");
        }
        if (mailMaxPerEmail < 1 || mailMaxPerIp < 1 || mailMaxTrackedKeys < 1
                || loginMaxPerEmail < 1 || loginMaxPerIp < 1 || loginMaxTrackedKeys < 1) {
            throw new IllegalArgumentException("Ngưỡng rate-limit thành viên phải >= 1");
        }
        if (mailWindow.isZero() || mailWindow.isNegative()
                || mailCooldown.isNegative()
                || loginWindow.isZero() || loginWindow.isNegative()) {
            throw new IllegalArgumentException("Cửa sổ rate-limit thành viên không hợp lệ");
        }

        this.eventRepository = eventRepository;
        this.accountRepository = accountRepository;
        this.entityManager = entityManager;
        this.environment = environment;
        this.clock = Objects.requireNonNull(clock, "clock");
        this.rawHmacSecret = hmacSecret;
        this.hmacKeyBytes = hmacSecret.getBytes(StandardCharsets.UTF_8);
        this.mailMaxPerEmail = mailMaxPerEmail;
        this.mailMaxPerIp = mailMaxPerIp;
        this.mailWindow = mailWindow;
        this.mailCooldown = mailCooldown;
        this.mailMaxTrackedKeys = mailMaxTrackedKeys;
        this.loginMaxPerEmail = loginMaxPerEmail;
        this.loginMaxPerIp = loginMaxPerIp;
        this.loginWindow = loginWindow;
        this.loginMaxTrackedKeys = loginMaxTrackedKeys;
    }

    /** Đặt chỗ ngân sách gửi thư nguyên tử (cùng logic cho email tồn tại và không tồn tại). */
    @Transactional
    public void reserveMailQuota(String emailCanonical, String clientIp) {
        try {
            String emailKey = subjectKey(BucketType.mail_email, emailCanonical);
            String ipKey = subjectKey(BucketType.mail_ip, normalizeIp(clientIp));
            acquireAdvisoryLock(BucketType.mail_email, emailKey);
            acquireAdvisoryLock(BucketType.mail_ip, ipKey);

            Instant now = clock.instant();
            eventRepository.deleteExpiredBefore(now);

            Instant windowStart = now.minus(mailWindow);
            List<MemberRateLimitEvent> emailEvents =
                    eventRepository.findActiveEvents(BucketType.mail_email, emailKey, windowStart, now);
            List<MemberRateLimitEvent> ipEvents =
                    eventRepository.findActiveEvents(BucketType.mail_ip, ipKey, windowStart, now);

            long retryAfter = 0L;
            if (!emailEvents.isEmpty() && !mailCooldown.isZero()) {
                Instant latestEmail = emailEvents.get(emailEvents.size() - 1).getCreatedAt();
                Instant cooldownUntil = latestEmail.plus(mailCooldown);
                if (cooldownUntil.isAfter(now)) {
                    retryAfter = Math.max(retryAfter, ceilSeconds(now, cooldownUntil));
                }
            }
            if (emailEvents.size() >= mailMaxPerEmail) {
                Instant unlockAt = emailEvents.get(0).getCreatedAt().plus(mailWindow);
                retryAfter = Math.max(retryAfter, ceilSeconds(now, unlockAt));
            }
            if (ipEvents.size() >= mailMaxPerIp) {
                Instant unlockAt = ipEvents.get(0).getCreatedAt().plus(mailWindow);
                retryAfter = Math.max(retryAfter, ceilSeconds(now, unlockAt));
            }
            if (retryAfter > 0L) {
                throw new MemberRateLimitException(retryAfter);
            }

            if (emailEvents.isEmpty() && ipEvents.isEmpty()) {
                long distinctKeys = eventRepository.countDistinctActiveSubjects(MAIL_BUCKETS, now);
                if (distinctKeys >= mailMaxTrackedKeys) {
                    Instant earliest = eventRepository.findEarliestExpiry(MAIL_BUCKETS, now);
                    long waitSec = earliest != null ? ceilSeconds(now, earliest) : 60L;
                    throw new MemberRateLimitException(waitSec);
                }
            }

            Instant expiresAt = now.plus(mailWindow);
            eventRepository.save(new MemberRateLimitEvent(BucketType.mail_email, emailKey, now, expiresAt));
            eventRepository.save(new MemberRateLimitEvent(BucketType.mail_ip, ipKey, now, expiresAt));
        } catch (MemberRateLimitException ex) {
            throw ex;
        } catch (DataAccessException ex) {
            throw new MemberServiceUnavailableException("Hệ thống giới hạn gửi thư tạm thời không khả dụng.");
        }
    }

    /** Kiểm tra xem email hoặc IP có đang bị chặn tạm bởi ngưỡng đăng nhập/xác nhận xóa sai hay không. */
    @Transactional
    public OptionalLong checkLoginBlocked(String emailCanonical, String clientIp) {
        try {
            String emailKey = subjectKey(BucketType.login_email, emailCanonical);
            String ipKey = subjectKey(BucketType.login_ip, normalizeIp(clientIp));
            acquireAdvisoryLock(BucketType.login_email, emailKey);
            acquireAdvisoryLock(BucketType.login_ip, ipKey);

            Instant now = clock.instant();
            eventRepository.deleteExpiredBefore(now);

            Instant windowStart = now.minus(loginWindow);
            List<MemberRateLimitEvent> emailEvents =
                    eventRepository.findActiveEvents(BucketType.login_email, emailKey, windowStart, now);
            List<MemberRateLimitEvent> ipEvents =
                    eventRepository.findActiveEvents(BucketType.login_ip, ipKey, windowStart, now);

            return checkLoginBlockedLocked(emailEvents, ipEvents, now);
        } catch (DataAccessException ex) {
            throw new MemberServiceUnavailableException("Hệ thống kiểm tra phiên đăng nhập tạm thời không khả dụng.");
        }
    }

    /**
     * Kiểm tra nguyên tử dưới advisory lock và ghi nhận một lần nhập sai mật khẩu (MA-AC24, T27 §4.5).
     * Nếu ngưỡng email hoặc IP đã chạm trần bởi request đồng thời khác, ném {@link MemberRateLimitException} (429)
     * thay vì chỉ cắt dòng lưu trong DB mà vẫn trả 401.
     */
    @Transactional
    public void recordLoginFailureOrThrowIfBlocked(
            String emailCanonical, String clientIp, Long expectedExistingMemberId) {
        try {
            String emailKey = subjectKey(BucketType.login_email, emailCanonical);
            String ipKey = subjectKey(BucketType.login_ip, normalizeIp(clientIp));
            acquireAdvisoryLock(BucketType.login_email, emailKey);
            acquireAdvisoryLock(BucketType.login_ip, ipKey);

            Instant now = clock.instant();
            eventRepository.deleteExpiredBefore(now);

            Instant windowStart = now.minus(loginWindow);
            List<MemberRateLimitEvent> emailEvents =
                    eventRepository.findActiveEvents(BucketType.login_email, emailKey, windowStart, now);
            List<MemberRateLimitEvent> ipEvents =
                    eventRepository.findActiveEvents(BucketType.login_ip, ipKey, windowStart, now);

            OptionalLong blocked = checkLoginBlockedLocked(emailEvents, ipEvents, now);
            if (blocked.isPresent()) {
                throw new MemberRateLimitException(blocked.getAsLong());
            }

            Instant expiresAt = now.plus(loginWindow);
            boolean accountDeletedMidFlight =
                    expectedExistingMemberId != null && !accountRepository.existsById(expectedExistingMemberId);
            long distinctKeys = eventRepository.countDistinctActiveSubjects(LOGIN_BUCKETS, now);

            if (!accountDeletedMidFlight
                    && (!emailEvents.isEmpty() || distinctKeys < loginMaxTrackedKeys)) {
                eventRepository.save(new MemberRateLimitEvent(BucketType.login_email, emailKey, now, expiresAt));
                if (emailEvents.isEmpty()) {
                    distinctKeys++;
                }
            }
            if (!ipEvents.isEmpty() || distinctKeys < loginMaxTrackedKeys) {
                eventRepository.save(new MemberRateLimitEvent(BucketType.login_ip, ipKey, now, expiresAt));
            }
        } catch (MemberRateLimitException ex) {
            throw ex;
        } catch (DataAccessException ex) {
            throw new MemberServiceUnavailableException("Hệ thống ghi nhận giới hạn đăng nhập tạm thời không khả dụng.");
        }
    }

    /**
     * Khóa và kiểm tra lần cuối không bị chặn login/xóa, đồng thời xóa toàn bộ counter gắn email
     * trong cùng giao dịch xóa tài khoản (MA-AC24, MA-AC36).
     */
    public void assertNotLoginBlockedAndDeleteEmailKeysInTransaction(String emailCanonical, String clientIp) {
        String loginEmailKey = subjectKey(BucketType.login_email, emailCanonical);
        String loginIpKey = subjectKey(BucketType.login_ip, normalizeIp(clientIp));
        String mailEmailKey = subjectKey(BucketType.mail_email, emailCanonical);
        // Tuân thủ đúng thứ tự khóa toàn cục: login_email < login_ip < mail_email.
        acquireAdvisoryLock(BucketType.login_email, loginEmailKey);
        acquireAdvisoryLock(BucketType.login_ip, loginIpKey);
        acquireAdvisoryLock(BucketType.mail_email, mailEmailKey);

        Instant now = clock.instant();
        eventRepository.deleteExpiredBefore(now);

        Instant windowStart = now.minus(loginWindow);
        List<MemberRateLimitEvent> emailEvents =
                eventRepository.findActiveEvents(BucketType.login_email, loginEmailKey, windowStart, now);
        List<MemberRateLimitEvent> ipEvents =
                eventRepository.findActiveEvents(BucketType.login_ip, loginIpKey, windowStart, now);
        OptionalLong blocked = checkLoginBlockedLocked(emailEvents, ipEvents, now);
        if (blocked.isPresent()) {
            throw new MemberRateLimitException(blocked.getAsLong());
        }

        eventRepository.deleteAllEmailScopedEvents(loginEmailKey, mailEmailKey);
    }

    private OptionalLong checkLoginBlockedLocked(
            List<MemberRateLimitEvent> emailEvents, List<MemberRateLimitEvent> ipEvents, Instant now) {
        long retryAfter = 0L;
        if (emailEvents.size() >= loginMaxPerEmail) {
            retryAfter = Math.max(retryAfter, ceilSeconds(now, emailEvents.get(0).getCreatedAt().plus(loginWindow)));
        }
        if (ipEvents.size() >= loginMaxPerIp) {
            retryAfter = Math.max(retryAfter, ceilSeconds(now, ipEvents.get(0).getCreatedAt().plus(loginWindow)));
        }
        if (retryAfter > 0L) {
            return OptionalLong.of(retryAfter);
        }

        if (emailEvents.isEmpty() && ipEvents.isEmpty()) {
            long distinctKeys = eventRepository.countDistinctActiveSubjects(LOGIN_BUCKETS, now);
            if (distinctKeys >= loginMaxTrackedKeys) {
                Instant earliest = eventRepository.findEarliestExpiry(LOGIN_BUCKETS, now);
                return OptionalLong.of(earliest != null ? ceilSeconds(now, earliest) : 60L);
            }
        }
        return OptionalLong.empty();
    }

    public void validateProdConfiguration() {
        boolean prod = environment.acceptsProfiles(Profiles.of("prod"));
        if (prod) {
            String trimmed = rawHmacSecret.trim();
            if (BLOCKED_PROD_SECRETS.contains(trimmed.toLowerCase(Locale.ROOT)) || trimmed.length() < 32) {
                throw new IllegalStateException(
                        "MEMBER_COUNTER_HMAC_SECRET ở prod phải có độ dài >= 32 ký tự và không dùng giá trị mặc định.");
            }
        }
    }

    @Transactional
    public int purgeExpiredEvents() {
        return eventRepository.deleteExpiredBefore(clock.instant());
    }

    public String subjectKey(BucketType bucketType, String canonicalSubject) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(hmacKeyBytes, "HmacSHA256"));
            byte[] digest = mac.doFinal(
                    (bucketType.name() + ":" + canonicalSubject).getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(digest);
        } catch (NoSuchAlgorithmException | InvalidKeyException ex) {
            throw new IllegalStateException("Không thể khởi tạo HMAC-SHA256 cho counter thành viên", ex);
        }
    }

    private void acquireAdvisoryLock(BucketType bucketType, String subjectKey) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256")
                    .digest((bucketType.name() + ":" + subjectKey).getBytes(StandardCharsets.UTF_8));
            int key1 = bucketType.ordinal() + 100;
            int key2 = ByteBuffer.wrap(digest).getInt();
            entityManager
                    .createNativeQuery("SELECT pg_advisory_xact_lock(:k1, :k2)")
                    .setParameter("k1", key1)
                    .setParameter("k2", key2)
                    .getSingleResult();
        } catch (NoSuchAlgorithmException ex) {
            throw new IllegalStateException(ex);
        }
    }

    private static String normalizeIp(String clientIp) {
        return (clientIp == null || clientIp.isBlank()) ? "unknown" : clientIp.trim();
    }

    private static long ceilSeconds(Instant now, Instant target) {
        long millis = Duration.between(now, target).toMillis();
        return Math.max(1L, (millis + 999L) / 1000L);
    }
}
