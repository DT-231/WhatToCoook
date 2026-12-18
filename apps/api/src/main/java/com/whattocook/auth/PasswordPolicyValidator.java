package com.whattocook.auth;

import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.Optional;
import java.util.Set;

/**
 * Kiểm chính sách mật khẩu PO dùng chung cho bootstrap và khôi phục mật khẩu (SEC-15, SEC-16).
 * Tuyệt đối không đưa giá trị mật khẩu/hash vào thông báo lỗi.
 */
public final class PasswordPolicyValidator {

    public static final int DEFAULT_MIN_LENGTH = 15;
    public static final int MAX_BCRYPT_UTF8_BYTES = 72;
    public static final int MAX_USERNAME_LENGTH = 64;

    private static final Set<String> BLOCKED_PROD_DEFAULTS = Set.of("change-me", "whattocook");

    public record PolicyViolation(String code, String safeMessage) {}

    private final int minLength;

    public PasswordPolicyValidator(int minLength) {
        if (minLength < 1) {
            throw new IllegalArgumentException("whattocook.auth.password-min-length phải >= 1");
        }
        this.minLength = minLength;
    }

    public int minLength() {
        return minLength;
    }

    public Optional<PolicyViolation> validatePassword(String rawPassword, boolean prodProfile) {
        if (rawPassword == null || rawPassword.isEmpty() || rawPassword.trim().isEmpty()) {
            return Optional.of(new PolicyViolation("PASSWORD_MISSING", "thiếu mật khẩu hoặc chỉ chứa khoảng trắng"));
        }
        if (containsNonPrintable(rawPassword)) {
            return Optional.of(new PolicyViolation(
                    "PASSWORD_NON_PRINTABLE", "mật khẩu chứa ký tự điều khiển không in được"));
        }
        if (prodProfile && BLOCKED_PROD_DEFAULTS.contains(rawPassword.trim().toLowerCase(Locale.ROOT))) {
            return Optional.of(new PolicyViolation(
                    "DEFAULT_PASSWORD_FORBIDDEN", "không được dùng mật khẩu mặc định ở môi trường prod"));
        }
        int codePoints = rawPassword.codePointCount(0, rawPassword.length());
        if (codePoints < minLength) {
            return Optional.of(new PolicyViolation(
                    "PASSWORD_TOO_SHORT", "mật khẩu chưa đạt độ dài tối thiểu " + minLength + " ký tự"));
        }
        if (rawPassword.getBytes(StandardCharsets.UTF_8).length > MAX_BCRYPT_UTF8_BYTES) {
            return Optional.of(new PolicyViolation(
                    "PASSWORD_TOO_LONG",
                    "mật khẩu vượt quá giới hạn " + MAX_BCRYPT_UTF8_BYTES + " byte UTF-8 của bộ mã hóa"));
        }
        return Optional.empty();
    }

    public Optional<PolicyViolation> validateUsername(String rawUsername) {
        if (rawUsername == null || rawUsername.isBlank()) {
            return Optional.of(new PolicyViolation("USERNAME_MISSING", "thiếu ADMIN_USERNAME"));
        }
        if (!rawUsername.equals(rawUsername.trim()) || containsNonPrintable(rawUsername)) {
            return Optional.of(new PolicyViolation(
                    "USERNAME_INVALID", "ADMIN_USERNAME không được có khoảng trắng đầu/cuối hoặc ký tự điều khiển"));
        }
        if (rawUsername.codePointCount(0, rawUsername.length()) > MAX_USERNAME_LENGTH) {
            return Optional.of(new PolicyViolation(
                    "USERNAME_TOO_LONG", "ADMIN_USERNAME vượt quá " + MAX_USERNAME_LENGTH + " ký tự"));
        }
        return Optional.empty();
    }

    static boolean containsNonPrintable(String value) {
        for (int i = 0; i < value.length(); ) {
            int cp = value.codePointAt(i);
            int type = Character.getType(cp);
            if (Character.isISOControl(cp)
                    || type == Character.SURROGATE
                    || type == Character.UNASSIGNED
                    || cp == 0xFFFE
                    || cp == 0xFFFF) {
                return true;
            }
            i += Character.charCount(cp);
        }
        return false;
    }

    public static String sanitizeForLog(String value) {
        if (value == null) {
            return "<null>";
        }
        StringBuilder sb = new StringBuilder(Math.min(value.length(), 64));
        int count = 0;
        for (int i = 0; i < value.length() && count < 64; ) {
            int cp = value.codePointAt(i);
            sb.appendCodePoint(Character.isISOControl(cp) ? '?' : cp);
            i += Character.charCount(cp);
            count++;
        }
        return sb.toString();
    }
}
