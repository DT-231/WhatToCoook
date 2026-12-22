package com.whattocook.member;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.whattocook.audit.AuditService;
import com.whattocook.auth.PasswordPolicyValidator;
import com.whattocook.auth.PasswordPolicyValidator.PolicyViolation;
import com.whattocook.member.MemberActionToken.Purpose;
import com.whattocook.member.MemberExceptions.InvalidOrExpiredLinkException;
import com.whattocook.member.MemberExceptions.MemberRateLimitException;
import com.whattocook.member.MemberExceptions.MemberServiceUnavailableException;
import com.whattocook.member.MemberExceptions.MemberUnauthorizedException;
import com.whattocook.member.MemberExceptions.MemberValidationException;
import com.whattocook.member.MemberExceptions.MemberValidationException.FieldViolation;
import com.whattocook.member.MemberRateLimitEvent.BucketType;
import jakarta.persistence.EntityManager;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.OptionalLong;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.env.Environment;
import org.springframework.core.env.Profiles;
import org.springframework.dao.DataAccessException;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Nghiệp vụ tài khoản thành viên (T27):
 * - Tách các giao dịch DB ngắn qua {@link TransactionTemplate}; tuyệt đối không giữ lock/transaction khi gọi HIBP, BCrypt hoặc SMTP.
 * - Đăng ký chỉ nhận email + tên + locale; mật khẩu được kích hoạt nguyên tử ở bước xác minh.
 * - Xóa tài khoản xóa đồng thời dữ liệu tài khoản, token, email-counter giả danh và ghi audit chỉ event/thời điểm; thư báo gửi một lần sau commit.
 */
@Service
public class MemberAccountService {

    public static final String GENERIC_LOGIN_ERROR = "Email hoặc mật khẩu không đúng.";
    public static final String DELETE_AUDIT_ACTOR = "member";
    public static final String DELETE_AUDIT_ACTION = "MEMBER_ACCOUNT_DELETED";
    public static final String DELETE_AUDIT_TARGET_TYPE = "member_account";
    public static final String DELETE_AUDIT_TARGET_ID = "redacted";

    public record ActiveMemberSessionState(boolean verified, long credentialVersion) {}

    public record MemberProfile(String email, String displayName) {}

    public record DeletedMemberNotice(long memberId, String emailCanonical, String locale) {}

    private record PendingMailDispatch(String emailCanonical, String locale, String rawToken) {}

    private static final SecureRandom SECURE_RANDOM = new SecureRandom();

    private final MemberAccountRepository accountRepository;
    private final MemberActionTokenRepository tokenRepository;
    private final MemberRateLimitService rateLimitService;
    private final MemberBreachPasswordChecker breachPasswordChecker;
    private final MemberMailService mailService;
    private final AuditService auditService;
    private final PasswordEncoder passwordEncoder;
    private final PasswordPolicyValidator passwordPolicyValidator;
    private final EntityManager entityManager;
    private final ObjectMapper objectMapper;
    private final Environment environment;
    private final Clock clock;
    private final TransactionTemplate txTemplate;
    private final String dummyTimingHash;
    private final Duration verifyTokenTtl;
    private final Duration resetTokenTtl;
    private final Duration pendingCleanupAge;

    public MemberAccountService(
            MemberAccountRepository accountRepository,
            MemberActionTokenRepository tokenRepository,
            MemberRateLimitService rateLimitService,
            MemberBreachPasswordChecker breachPasswordChecker,
            MemberMailService mailService,
            AuditService auditService,
            PasswordEncoder passwordEncoder,
            EntityManager entityManager,
            ObjectMapper objectMapper,
            Environment environment,
            Clock clock,
            PlatformTransactionManager transactionManager,
            @Value("${whattocook.member.password-min-length:15}") int passwordMinLength,
            @Value("${whattocook.member.verify-token-ttl:24h}") Duration verifyTokenTtl,
            @Value("${whattocook.member.reset-token-ttl:30m}") Duration resetTokenTtl,
            @Value("${whattocook.member.pending-cleanup-age:7d}") Duration pendingCleanupAge) {
        if (verifyTokenTtl == null || verifyTokenTtl.isZero() || verifyTokenTtl.isNegative()
                || resetTokenTtl == null || resetTokenTtl.isZero() || resetTokenTtl.isNegative()
                || pendingCleanupAge == null || pendingCleanupAge.isZero() || pendingCleanupAge.isNegative()) {
            throw new IllegalArgumentException("Thời hạn token/dọn pending thành viên phải > 0");
        }
        this.accountRepository = accountRepository;
        this.tokenRepository = tokenRepository;
        this.rateLimitService = rateLimitService;
        this.breachPasswordChecker = breachPasswordChecker;
        this.mailService = mailService;
        this.auditService = auditService;
        this.passwordEncoder = passwordEncoder;
        this.passwordPolicyValidator = new PasswordPolicyValidator(passwordMinLength);
        this.entityManager = entityManager;
        this.objectMapper = objectMapper;
        this.environment = environment;
        this.clock = Objects.requireNonNull(clock, "clock");
        this.txTemplate = new TransactionTemplate(transactionManager);
        this.dummyTimingHash = passwordEncoder.encode("wtc-member-timing-mitigation-placeholder");
        this.verifyTokenTtl = verifyTokenTtl;
        this.resetTokenTtl = resetTokenTtl;
        this.pendingCleanupAge = pendingCleanupAge;
    }

    public void register(String rawEmail, String rawDisplayName, String rawLocale, String clientIp) {
        String emailCanonical = MemberInputValidator.normalizeAndValidateEmail(rawEmail);
        String displayName = MemberInputValidator.normalizeAndValidateDisplayName(rawDisplayName);
        String locale = MemberInputValidator.normalizeAndValidateLocale(rawLocale);

        rateLimitService.reserveMailQuota(emailCanonical, clientIp);

        Optional<PendingMailDispatch> dispatch;
        try {
            dispatch = txTemplate.execute(status -> {
                cleanupExpiredPendingAndTokensInTx();
                acquireEmailOperationLock(emailCanonical);

                Instant now = clock.instant();
                Optional<MemberAccount> existingOpt = accountRepository.findByEmailCanonicalForUpdate(emailCanonical);
                if (existingOpt.isEmpty()) {
                    MemberAccount created = new MemberAccount(emailCanonical, displayName, locale, now);
                    accountRepository.saveAndFlush(created);
                    String rawToken = issueTokenInTx(created.getId(), Purpose.verify, verifyTokenTtl, now);
                    return Optional.of(new PendingMailDispatch(emailCanonical, locale, rawToken));
                }

                MemberAccount existing = existingOpt.get();
                if (!existing.isVerified()) {
                    existing.updateLocaleForResend(locale, now);
                    accountRepository.saveAndFlush(existing);
                    String rawToken = issueTokenInTx(existing.getId(), Purpose.verify, verifyTokenTtl, now);
                    return Optional.of(new PendingMailDispatch(emailCanonical, locale, rawToken));
                }
                return Optional.empty();
            });
        } catch (DataAccessException ex) {
            throw new MemberServiceUnavailableException("Không thể xử lý đăng ký lúc này. Vui lòng thử lại sau.");
        }

        if (dispatch != null && dispatch.isPresent()) {
            PendingMailDispatch mail = dispatch.get();
            mailService.sendVerificationEmail(mail.emailCanonical(), mail.locale(), mail.rawToken());
        } else {
            mailService.probeTransportForTimingParity();
        }
    }

    public void resendVerification(String rawEmail, String rawLocale, String clientIp) {
        String emailCanonical = MemberInputValidator.normalizeAndValidateEmail(rawEmail);
        String locale = MemberInputValidator.normalizeAndValidateLocale(rawLocale);

        rateLimitService.reserveMailQuota(emailCanonical, clientIp);

        Optional<PendingMailDispatch> dispatch;
        try {
            dispatch = txTemplate.execute(status -> {
                acquireEmailOperationLock(emailCanonical);
                Instant now = clock.instant();
                Optional<MemberAccount> existingOpt = accountRepository.findByEmailCanonicalForUpdate(emailCanonical);
                if (existingOpt.isEmpty() || existingOpt.get().isVerified()) {
                    return Optional.empty();
                }
                MemberAccount existing = existingOpt.get();
                existing.updateLocaleForResend(locale, now);
                accountRepository.saveAndFlush(existing);
                String rawToken = issueTokenInTx(existing.getId(), Purpose.verify, verifyTokenTtl, now);
                return Optional.of(new PendingMailDispatch(emailCanonical, locale, rawToken));
            });
        } catch (DataAccessException ex) {
            throw new MemberServiceUnavailableException("Không thể gửi lại xác minh lúc này. Vui lòng thử lại sau.");
        }

        if (dispatch != null && dispatch.isPresent()) {
            PendingMailDispatch mail = dispatch.get();
            mailService.sendVerificationEmail(mail.emailCanonical(), mail.locale(), mail.rawToken());
        } else {
            mailService.probeTransportForTimingParity();
        }
    }

    public void confirmVerification(String rawToken, String rawPassword) {
        String token = MemberInputValidator.validateTokenFormat(rawToken);
        validateNewMemberPassword(rawPassword);

        // Kiểm tra breach và hash mật khẩu bên ngoài giao dịch DB (T27 §4.4).
        breachPasswordChecker.checkNotCompromised(rawPassword);
        String encodedHash = passwordEncoder.encode(rawPassword);
        String tokenHash = sha256Hex(token);

        try {
            txTemplate.executeWithoutResult(status -> {
                Instant now = clock.instant();
                // Đọc ID không khóa và không nạp entity vào L1 cache, rồi khóa member_account trước member_action_token.
                Long memberId = tokenRepository
                        .findUsableMemberIdByTokenHash(tokenHash, Purpose.verify, now)
                        .orElseThrow(InvalidOrExpiredLinkException::new);
                MemberAccount account = accountRepository
                        .findByIdForUpdate(memberId)
                        .orElseThrow(InvalidOrExpiredLinkException::new);
                MemberActionToken actionToken = tokenRepository
                        .findByTokenHashForUpdate(tokenHash)
                        .orElseThrow(InvalidOrExpiredLinkException::new);
                if (!actionToken.isUsableAt(Purpose.verify, now) || account.isVerified()) {
                    throw new InvalidOrExpiredLinkException();
                }

                account.activateWithPassword(encodedHash, now);
                accountRepository.saveAndFlush(account);

                actionToken.markConsumed(now);
                tokenRepository.consumeAllActiveByMemberIdAndPurpose(account.getId(), Purpose.verify, now);
            });
        } catch (InvalidOrExpiredLinkException ex) {
            throw ex;
        } catch (DataAccessException ex) {
            throw new MemberServiceUnavailableException("Không thể hoàn tất xác minh lúc này. Vui lòng thử lại sau.");
        }
    }

    public MemberPrincipal authenticate(String rawEmail, String rawPassword, String clientIp) {
        String emailCanonical = MemberInputValidator.normalizeAndValidateEmail(rawEmail);
        if (rawPassword == null || rawPassword.isEmpty()) {
            throw new MemberValidationException(
                    "VALIDATION_FAILED",
                    "Mật khẩu không được để trống.",
                    List.of(new FieldViolation("password", "REQUIRED", "Mật khẩu không được để trống.")));
        }

        OptionalLong retryAfter = rateLimitService.checkLoginBlocked(emailCanonical, clientIp);
        if (retryAfter.isPresent()) {
            throw new MemberRateLimitException(retryAfter.getAsLong());
        }

        Optional<MemberAccount> memberOpt;
        try {
            memberOpt = accountRepository.findByEmailCanonical(emailCanonical);
        } catch (DataAccessException ex) {
            throw new MemberServiceUnavailableException("Hệ thống đăng nhập tạm thời không khả dụng.");
        }

        Long matchedMemberId = memberOpt.map(MemberAccount::getId).orElse(null);

        if (rawPassword.getBytes(StandardCharsets.UTF_8).length > PasswordPolicyValidator.MAX_BCRYPT_UTF8_BYTES) {
            passwordEncoder.matches("wtc-member-overlong-probe", dummyTimingHash);
            rateLimitService.recordLoginFailureOrThrowIfBlocked(emailCanonical, clientIp, matchedMemberId);
            throw new MemberUnauthorizedException(GENERIC_LOGIN_ERROR);
        }

        if (memberOpt.isEmpty() || !memberOpt.get().isVerified()) {
            passwordEncoder.matches(rawPassword, dummyTimingHash);
            rateLimitService.recordLoginFailureOrThrowIfBlocked(emailCanonical, clientIp, matchedMemberId);
            throw new MemberUnauthorizedException(GENERIC_LOGIN_ERROR);
        }

        MemberAccount account = memberOpt.get();
        if (!passwordEncoder.matches(rawPassword, account.getPasswordHash())) {
            rateLimitService.recordLoginFailureOrThrowIfBlocked(emailCanonical, clientIp, account.getId());
            throw new MemberUnauthorizedException(GENERIC_LOGIN_ERROR);
        }

        OptionalLong postMatchBlock = rateLimitService.checkLoginBlocked(emailCanonical, clientIp);
        if (postMatchBlock.isPresent()) {
            throw new MemberRateLimitException(postMatchBlock.getAsLong());
        }

        return new MemberPrincipal(account.getId(), account.getCredentialVersion());
    }

    public MemberProfile getMemberProfile(long memberId) {
        try {
            MemberAccount account = accountRepository
                    .findById(memberId)
                    .filter(MemberAccount::isVerified)
                    .orElseThrow(() -> new MemberUnauthorizedException("Phiên đăng nhập không còn hiệu lực."));
            return new MemberProfile(account.getEmailCanonical(), account.getDisplayName());
        } catch (DataAccessException ex) {
            throw new MemberServiceUnavailableException("Không thể tải thông tin tài khoản lúc này.");
        }
    }

    public void forgotPassword(String rawEmail, String rawLocale, String clientIp) {
        String emailCanonical = MemberInputValidator.normalizeAndValidateEmail(rawEmail);
        String locale = MemberInputValidator.normalizeAndValidateLocale(rawLocale);

        rateLimitService.reserveMailQuota(emailCanonical, clientIp);

        Optional<PendingMailDispatch> dispatch;
        try {
            dispatch = txTemplate.execute(status -> {
                Instant now = clock.instant();
                Optional<MemberAccount> existingOpt = accountRepository.findByEmailCanonicalForUpdate(emailCanonical);
                if (existingOpt.isEmpty() || !existingOpt.get().isVerified()) {
                    return Optional.empty();
                }
                MemberAccount account = existingOpt.get();
                String rawToken = issueTokenInTx(account.getId(), Purpose.reset, resetTokenTtl, now);
                return Optional.of(new PendingMailDispatch(emailCanonical, locale, rawToken));
            });
        } catch (DataAccessException ex) {
            throw new MemberServiceUnavailableException("Không thể xử lý yêu cầu đặt lại mật khẩu lúc này.");
        }

        if (dispatch != null && dispatch.isPresent()) {
            PendingMailDispatch mail = dispatch.get();
            mailService.sendPasswordResetEmail(mail.emailCanonical(), mail.locale(), mail.rawToken());
        } else {
            mailService.probeTransportForTimingParity();
        }
    }

    public long resetPassword(String rawToken, String rawPassword) {
        String token = MemberInputValidator.validateTokenFormat(rawToken);
        validateNewMemberPassword(rawPassword);

        breachPasswordChecker.checkNotCompromised(rawPassword);
        String encodedHash = passwordEncoder.encode(rawPassword);
        String tokenHash = sha256Hex(token);

        try {
            Long memberId = txTemplate.execute(status -> {
                Instant now = clock.instant();
                // Đọc ID không khóa và không nạp entity vào L1 cache, rồi khóa member_account trước member_action_token.
                Long targetMemberId = tokenRepository
                        .findUsableMemberIdByTokenHash(tokenHash, Purpose.reset, now)
                        .orElseThrow(InvalidOrExpiredLinkException::new);
                MemberAccount account = accountRepository
                        .findByIdForUpdate(targetMemberId)
                        .orElseThrow(InvalidOrExpiredLinkException::new);
                MemberActionToken actionToken = tokenRepository
                        .findByTokenHashForUpdate(tokenHash)
                        .orElseThrow(InvalidOrExpiredLinkException::new);
                if (!actionToken.isUsableAt(Purpose.reset, now) || !account.isVerified()) {
                    throw new InvalidOrExpiredLinkException();
                }

                account.rotatePassword(encodedHash, now);
                accountRepository.saveAndFlush(account);

                actionToken.markConsumed(now);
                tokenRepository.consumeAllActiveByMemberIdAndPurpose(account.getId(), Purpose.reset, now);
                return account.getId();
            });
            if (memberId == null) {
                throw new MemberServiceUnavailableException("Không thể đặt lại mật khẩu lúc này.");
            }
            return memberId;
        } catch (InvalidOrExpiredLinkException ex) {
            throw ex;
        } catch (DataAccessException ex) {
            throw new MemberServiceUnavailableException("Không thể đặt lại mật khẩu lúc này. Vui lòng thử lại sau.");
        }
    }

    public DeletedMemberNotice deleteAccount(
            long memberId, long expectedCredentialVersion, String rawPassword, String clientIp) {
        if (rawPassword == null || rawPassword.isEmpty()) {
            throw new MemberValidationException(
                    "VALIDATION_FAILED",
                    "Vui lòng nhập mật khẩu để xác nhận.",
                    List.of(new FieldViolation("password", "REQUIRED", "Vui lòng nhập mật khẩu để xác nhận.")));
        }

        MemberAccount snapshot;
        try {
            snapshot = accountRepository
                    .findById(memberId)
                    .filter(MemberAccount::isVerified)
                    .orElseThrow(() -> new MemberUnauthorizedException("Phiên đăng nhập không còn hiệu lực."));
        } catch (DataAccessException ex) {
            throw new MemberServiceUnavailableException("Không thể xác minh tài khoản lúc này.");
        }

        if (snapshot.getCredentialVersion() != expectedCredentialVersion) {
            throw new MemberUnauthorizedException("Phiên đăng nhập không còn hiệu lực.");
        }

        OptionalLong retryAfter = rateLimitService.checkLoginBlocked(snapshot.getEmailCanonical(), clientIp);
        if (retryAfter.isPresent()) {
            throw new MemberRateLimitException(retryAfter.getAsLong());
        }

        if (rawPassword.getBytes(StandardCharsets.UTF_8).length > PasswordPolicyValidator.MAX_BCRYPT_UTF8_BYTES) {
            passwordEncoder.matches("wtc-member-overlong-probe", dummyTimingHash);
            rateLimitService.recordLoginFailureOrThrowIfBlocked(snapshot.getEmailCanonical(), clientIp, memberId);
            throw new MemberUnauthorizedException(GENERIC_LOGIN_ERROR);
        }

        if (!passwordEncoder.matches(rawPassword, snapshot.getPasswordHash())) {
            rateLimitService.recordLoginFailureOrThrowIfBlocked(snapshot.getEmailCanonical(), clientIp, memberId);
            throw new MemberUnauthorizedException(GENERIC_LOGIN_ERROR);
        }

        try {
            DeletedMemberNotice notice = txTemplate.execute(status -> {
                MemberAccount locked = accountRepository
                        .findByIdForUpdate(memberId)
                        .orElseThrow(() -> new MemberUnauthorizedException("Phiên đăng nhập không còn hiệu lực."));
                if (!locked.isVerified() || locked.getCredentialVersion() != expectedCredentialVersion) {
                    throw new MemberUnauthorizedException("Phiên đăng nhập không còn hiệu lực.");
                }

                String emailCanonical = locked.getEmailCanonical();
                String locale = locked.getLocale();

                rateLimitService.assertNotLoginBlockedAndDeleteEmailKeysInTransaction(emailCanonical, clientIp);
                tokenRepository.deleteAllByMemberId(memberId);
                accountRepository.delete(locked);
                accountRepository.flush();

                Map<String, Object> auditDetail = new LinkedHashMap<>();
                auditDetail.put("event", DELETE_AUDIT_ACTION);
                auditDetail.put("occurredAtUtc", clock.instant().toString());
                String detailJson;
                try {
                    detailJson = objectMapper.writeValueAsString(auditDetail);
                } catch (JsonProcessingException ex) {
                    throw new IllegalStateException("Không thể tạo metadata audit xóa tài khoản", ex);
                }
                auditService.record(
                        DELETE_AUDIT_ACTOR,
                        DELETE_AUDIT_ACTION,
                        DELETE_AUDIT_TARGET_TYPE,
                        DELETE_AUDIT_TARGET_ID,
                        detailJson);

                return new DeletedMemberNotice(memberId, emailCanonical, locale);
            });
            if (notice == null) {
                throw new MemberServiceUnavailableException("Không thể xóa tài khoản lúc này.");
            }
            return notice;
        } catch (MemberUnauthorizedException ex) {
            throw ex;
        } catch (DataAccessException ex) {
            throw new MemberServiceUnavailableException("Không thể xóa tài khoản lúc này. Vui lòng thử lại sau.");
        }
    }

    public Optional<ActiveMemberSessionState> findActiveSessionState(long memberId) {
        return accountRepository
                .findById(memberId)
                .map(m -> new ActiveMemberSessionState(m.isVerified(), m.getCredentialVersion()));
    }

    public int cleanupExpiredPendingAndTokens() {
        Integer deleted = txTemplate.execute(status -> cleanupExpiredPendingAndTokensInTx());
        return deleted != null ? deleted : 0;
    }

    private int cleanupExpiredPendingAndTokensInTx() {
        Instant now = clock.instant();
        int deletedAccounts = accountRepository.deleteExpiredPendingBefore(now.minus(pendingCleanupAge));
        tokenRepository.deleteExpiredOrConsumed(now);
        return deletedAccounts;
    }

    private String issueTokenInTx(long memberId, Purpose purpose, Duration ttl, Instant now) {
        byte[] bytes = new byte[32];
        SECURE_RANDOM.nextBytes(bytes);
        String rawToken = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
        String tokenHash = sha256Hex(rawToken);
        tokenRepository.save(new MemberActionToken(memberId, purpose, tokenHash, now.plus(ttl), now));
        return rawToken;
    }

    private void validateNewMemberPassword(String rawPassword) {
        boolean prod = environment.acceptsProfiles(Profiles.of("prod"));
        Optional<PolicyViolation> violation = passwordPolicyValidator.validatePassword(rawPassword, prod);
        if (violation.isPresent()) {
            PolicyViolation v = violation.get();
            throw new MemberValidationException(
                    "VALIDATION_FAILED",
                    "Mật khẩu không hợp lệ: " + v.safeMessage(),
                    List.of(new FieldViolation("password", v.code(), v.safeMessage())));
        }
    }

    private void acquireEmailOperationLock(String emailCanonical) {
        String key = rateLimitService.subjectKey(BucketType.mail_email, emailCanonical);
        byte[] digest = sha256Bytes("member_account:" + key);
        int k1 = 500;
        int k2 = ByteBuffer.wrap(digest).getInt();
        entityManager
                .createNativeQuery("SELECT pg_advisory_xact_lock(:k1, :k2)")
                .setParameter("k1", k1)
                .setParameter("k2", k2)
                .getSingleResult();
    }

    static String sha256Hex(String rawToken) {
        return HexFormat.of().formatHex(sha256Bytes(rawToken));
    }

    private static byte[] sha256Bytes(String value) {
        try {
            return MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8));
        } catch (NoSuchAlgorithmException ex) {
            throw new IllegalStateException(ex);
        }
    }
}
