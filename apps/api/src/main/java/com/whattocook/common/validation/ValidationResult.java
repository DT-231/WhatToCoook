package com.whattocook.common.validation;

import java.util.List;
import java.util.Objects;

/**
 * Kết quả kiểm dữ liệu dùng chung cho import và admin (T04).
 * Gom toàn bộ lỗi kèm đường dẫn trường chính xác thay vì dừng ở lỗi đầu tiên.
 */
public record ValidationResult(List<Violation> errors) {

    public static final String REQUIRED = "REQUIRED";
    public static final String TOO_LONG = "TOO_LONG";
    public static final String LIMIT_EXCEEDED = "LIMIT_EXCEEDED";
    public static final String DUPLICATE_ID = "DUPLICATE_ID";
    public static final String AMBIGUOUS_ALIAS = "AMBIGUOUS_ALIAS";
    public static final String UNKNOWN_CUISINE = "UNKNOWN_CUISINE";
    public static final String UNKNOWN_INGREDIENT = "UNKNOWN_INGREDIENT";
    public static final String UNKNOWN_UNIT = "UNKNOWN_UNIT";
    public static final String INVALID_ID = "INVALID_ID";
    public static final String INVALID_PARAMETER = "INVALID_PARAMETER";
    public static final String INVALID_LANGUAGE = "INVALID_LANGUAGE";
    public static final String INVALID_SERVINGS = "INVALID_SERVINGS";
    public static final String INVALID_STATUS = "INVALID_STATUS";
    public static final String INVALID_SOURCE_URL = "INVALID_SOURCE_URL";
    public static final String UNRESOLVED_REVIEW = "UNRESOLVED_REVIEW";
    public static final String INVALID_ROLE = "INVALID_ROLE";
    public static final String INVALID_QUANTITY = "INVALID_QUANTITY";

    public ValidationResult {
        errors = errors == null ? List.of() : List.copyOf(errors);
    }

    public boolean isValid() {
        return errors.isEmpty();
    }

    public record Violation(String path, String code, String message) {
        public Violation {
            Objects.requireNonNull(path, "path");
            Objects.requireNonNull(code, "code");
            Objects.requireNonNull(message, "message");
        }
    }
}
