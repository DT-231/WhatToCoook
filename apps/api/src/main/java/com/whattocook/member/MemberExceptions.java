package com.whattocook.member;

import java.util.List;

/** Các ngoại lệ nghiệp vụ và hạ tầng riêng cho luồng tài khoản thành viên (T27). */
public final class MemberExceptions {

    private MemberExceptions() {}

    public static final class MemberValidationException extends RuntimeException {
        private final String code;
        private final List<FieldViolation> violations;

        public record FieldViolation(String field, String code, String message) {}

        public MemberValidationException(String code, String safeMessage, List<FieldViolation> violations) {
            super(safeMessage);
            this.code = code;
            this.violations = violations == null ? List.of() : List.copyOf(violations);
        }

        public String code() {
            return code;
        }

        public List<FieldViolation> violations() {
            return violations;
        }
    }

    public static final class InvalidOrExpiredLinkException extends RuntimeException {
        public InvalidOrExpiredLinkException() {
            super("Liên kết không còn hiệu lực. Vui lòng yêu cầu liên kết mới.");
        }
    }

    public static final class CompromisedPasswordException extends RuntimeException {
        public CompromisedPasswordException() {
            super("Mật khẩu này đã xuất hiện trong dữ liệu bị lộ. Vui lòng chọn mật khẩu khác.");
        }
    }

    public static final class PasswordCheckUnavailableException extends RuntimeException {
        public PasswordCheckUnavailableException() {
            super("Không thể kiểm tra độ an toàn mật khẩu lúc này. Vui lòng thử lại sau.");
        }
    }

    public static final class MemberRateLimitException extends RuntimeException {
        private final long retryAfterSeconds;

        public MemberRateLimitException(long retryAfterSeconds) {
            super("Bạn thao tác quá nhiều lần. Vui lòng thử lại sau.");
            this.retryAfterSeconds = Math.max(1L, retryAfterSeconds);
        }

        public long retryAfterSeconds() {
            return retryAfterSeconds;
        }
    }

    public static final class MemberUnauthorizedException extends RuntimeException {
        public MemberUnauthorizedException(String safeMessage) {
            super(safeMessage);
        }
    }

    public static final class MemberServiceUnavailableException extends RuntimeException {
        public MemberServiceUnavailableException(String safeMessage) {
            super(safeMessage);
        }
    }
}
