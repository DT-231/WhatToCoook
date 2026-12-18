package com.whattocook.auth;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.whattocook.audit.AuditService;
import java.time.Clock;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Nghiệp vụ khởi tạo PO một lần và khôi phục mật khẩu PO lúc startup (T13).
 * Reset mật khẩu và ghi audit_log chạy trong cùng một transaction để rollback nguyên tử nếu audit lỗi.
 */
@Service
public class AdminAccountService {

    public static final String RESET_AUDIT_ACTOR = "startup";
    public static final String RESET_AUDIT_ACTION = "PASSWORD_RESET";
    public static final String RESET_AUDIT_TARGET_TYPE = "admin_user";
    public static final String RESET_AUDIT_EVENT = "đã reset mật khẩu";

    public record ActiveSessionCheck(boolean enabled, long tokenVersion) {}

    private final AdminUserRepository adminUserRepository;
    private final AuditService auditService;
    private final PasswordEncoder passwordEncoder;
    private final ObjectMapper objectMapper;
    private final Clock clock;

    public AdminAccountService(
            AdminUserRepository adminUserRepository,
            AuditService auditService,
            PasswordEncoder passwordEncoder,
            ObjectMapper objectMapper,
            Clock clock) {
        this.adminUserRepository = adminUserRepository;
        this.auditService = auditService;
        this.passwordEncoder = passwordEncoder;
        this.objectMapper = objectMapper;
        this.clock = clock;
    }

    @Transactional(readOnly = true)
    public boolean hasAnyAdminUser() {
        return adminUserRepository.count() > 0;
    }

    @Transactional(readOnly = true)
    public Optional<ActiveSessionCheck> findActiveSessionCheck(Long id) {
        if (id == null) {
            return Optional.empty();
        }
        return adminUserRepository
                .findById(id)
                .map(u -> new ActiveSessionCheck(u.isEnabled(), u.getTokenVersion()));
    }

    @Transactional
    public boolean bootstrapOnceIfEmpty(String username, String rawPassword) {
        List<AdminUser> existing = adminUserRepository.findAllForUpdate();
        if (!existing.isEmpty()) {
            return false;
        }
        String hash = passwordEncoder.encode(rawPassword);
        AdminUser created = new AdminUser(username, hash, true, clock.instant());
        adminUserRepository.saveAndFlush(created);
        return true;
    }

    @Transactional
    public String resetExistingPoPassword(String rawNewPassword) {
        List<AdminUser> users = adminUserRepository.findAllForUpdate();
        if (users.isEmpty()) {
            throw new AdminStartupPolicyException(
                    "NO_ADMIN_USER", "chưa có tài khoản PO trong hệ thống; không tự chuyển thao tác reset thành bootstrap");
        }
        if (users.size() != 1) {
            throw new AdminStartupPolicyException(
                    "MULTIPLE_ADMIN_USERS", "phát hiện nhiều hơn một bản ghi admin_user trong chế độ một PO");
        }

        AdminUser po = users.get(0);
        Instant now = clock.instant();
        po.resetPasswordHash(passwordEncoder.encode(rawNewPassword));
        adminUserRepository.saveAndFlush(po);

        Map<String, Object> metadata = new LinkedHashMap<>();
        metadata.put("event", RESET_AUDIT_EVENT);
        metadata.put("targetUsername", po.getUsername());
        metadata.put("resetAtUtc", now.toString());
        metadata.put("source", "startup:ADMIN_PASSWORD_RESET_ENABLED");
        String detailJson;
        try {
            detailJson = objectMapper.writeValueAsString(metadata);
        } catch (JsonProcessingException ex) {
            throw new IllegalStateException("Không thể tạo metadata audit cho reset mật khẩu PO", ex);
        }

        auditService.record(
                RESET_AUDIT_ACTOR, RESET_AUDIT_ACTION, RESET_AUDIT_TARGET_TYPE, po.getUsername(), detailJson);
        return po.getUsername();
    }

    public static final class AdminStartupPolicyException extends RuntimeException {
        private final String reasonCode;

        public AdminStartupPolicyException(String reasonCode, String safeMessage) {
            super(safeMessage);
            this.reasonCode = reasonCode;
        }

        public String reasonCode() {
            return reasonCode;
        }
    }
}
