package com.whattocook.common;

import static com.whattocook.common.validation.ValidationResult.INVALID_PARAMETER;
import static com.whattocook.common.validation.ValidationResult.LIMIT_EXCEEDED;
import static com.whattocook.common.validation.ValidationResult.TOO_LONG;

import com.whattocook.catalog.NameNormalizer;
import com.whattocook.common.ApiExceptionHandler.FieldError;
import java.util.List;
import java.util.regex.Pattern;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.security.core.Authentication;
import org.springframework.web.ErrorResponseException;

/** Dùng chung cho các controller admin (recipe, review, audit): actor, phân trang có trần, query filter, ProblemDetail. */
public final class AdminQuerySupport {

    public static final String NO_STORE = "no-store";
    public static final int DEFAULT_PAGE_SIZE = 20;
    public static final int MAX_PAGE_SIZE = 100;

    private static final Pattern SIGNED_ASCII_INTEGER = Pattern.compile("^[+-]?\\d+$");

    private AdminQuerySupport() {}

    public static String actorName(Authentication authentication) {
        if (authentication == null || !NameNormalizer.hasText(authentication.getName())) {
            throw new IllegalStateException("Authenticated admin principal is required");
        }
        return authentication.getName();
    }

    public static String parseOptionalString(
            String[] values, String field, int maxCodePoints, boolean allowWhitespaceOnly, List<FieldError> errors) {
        if (values == null || values.length == 0) {
            return null;
        }
        if (values.length > 1) {
            errors.add(new FieldError(field, INVALID_PARAMETER, "Tham số " + field + " chỉ được truyền một lần"));
            return null;
        }
        String raw = values[0];
        if (raw == null || raw.isEmpty()) {
            return null;
        }
        if (!NameNormalizer.hasText(raw)) {
            if (!allowWhitespaceOnly) {
                errors.add(new FieldError(field, INVALID_PARAMETER, field + " không hợp lệ"));
            }
            return null;
        }
        if (raw.codePointCount(0, raw.length()) > maxCodePoints) {
            errors.add(new FieldError(field, TOO_LONG, field + " vượt quá " + maxCodePoints + " ký tự"));
            return null;
        }
        return raw;
    }

    public static int parsePage(String[] values, List<FieldError> errors) {
        if (values == null || values.length == 0) {
            return 0;
        }
        if (values.length > 1) {
            errors.add(new FieldError("page", INVALID_PARAMETER, "Tham số page chỉ được truyền một lần"));
            return 0;
        }
        String raw = values[0];
        if (raw == null || !SIGNED_ASCII_INTEGER.matcher(raw).matches()) {
            errors.add(new FieldError("page", INVALID_PARAMETER, "page phải là số nguyên >= 0"));
            return 0;
        }
        try {
            int parsed = Integer.parseInt(raw);
            if (parsed < 0) {
                errors.add(new FieldError("page", INVALID_PARAMETER, "page phải là số nguyên >= 0"));
                return 0;
            }
            return parsed;
        } catch (NumberFormatException ex) {
            errors.add(new FieldError(
                    "page",
                    raw.startsWith("-") ? INVALID_PARAMETER : LIMIT_EXCEEDED,
                    "page không hợp lệ"));
            return 0;
        }
    }

    public static int parseSize(String[] values, List<FieldError> errors) {
        if (values == null || values.length == 0) {
            return DEFAULT_PAGE_SIZE;
        }
        if (values.length > 1) {
            errors.add(new FieldError("size", INVALID_PARAMETER, "Tham số size chỉ được truyền một lần"));
            return DEFAULT_PAGE_SIZE;
        }
        String raw = values[0];
        if (raw == null || !SIGNED_ASCII_INTEGER.matcher(raw).matches()) {
            errors.add(new FieldError("size", INVALID_PARAMETER, "size phải là số nguyên dương"));
            return DEFAULT_PAGE_SIZE;
        }
        try {
            int parsed = Integer.parseInt(raw);
            if (parsed <= 0) {
                errors.add(new FieldError("size", INVALID_PARAMETER, "size phải là số nguyên dương"));
                return DEFAULT_PAGE_SIZE;
            }
            if (parsed > MAX_PAGE_SIZE) {
                errors.add(new FieldError(
                        "size", LIMIT_EXCEEDED, "size không được vượt quá " + MAX_PAGE_SIZE));
                return DEFAULT_PAGE_SIZE;
            }
            return parsed;
        } catch (NumberFormatException ex) {
            errors.add(new FieldError(
                    "size",
                    raw.startsWith("-") ? INVALID_PARAMETER : LIMIT_EXCEEDED,
                    raw.startsWith("-")
                            ? "size phải là số nguyên dương"
                            : "size không được vượt quá " + MAX_PAGE_SIZE));
            return DEFAULT_PAGE_SIZE;
        }
    }

    public static void checkPageOffsetBounds(int page, int size, List<FieldError> errors) {
        if (errors.stream().noneMatch(e -> "page".equals(e.field()) || "size".equals(e.field()))
                && (long) page * (long) size > Integer.MAX_VALUE) {
            errors.add(new FieldError(
                    "page", LIMIT_EXCEEDED, "page * size không được vượt quá " + Integer.MAX_VALUE));
        }
    }

    public static ErrorResponseException validationFailed(List<FieldError> errors) {
        ProblemDetail pd = ProblemDetail.forStatusAndDetail(HttpStatus.BAD_REQUEST, "Dữ liệu không hợp lệ");
        pd.setProperty("code", "VALIDATION_FAILED");
        pd.setProperty("errors", List.copyOf(errors));
        ErrorResponseException ex = new ErrorResponseException(HttpStatus.BAD_REQUEST, pd, null);
        ex.getHeaders().set(HttpHeaders.CACHE_CONTROL, NO_STORE);
        return ex;
    }
}
