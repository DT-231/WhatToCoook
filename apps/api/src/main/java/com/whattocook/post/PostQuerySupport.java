package com.whattocook.post;

import com.whattocook.common.AdminQuerySupport;
import com.whattocook.common.ApiExceptionHandler.FieldError;
import com.whattocook.common.validation.ValidationResult;
import com.whattocook.member.MemberPrincipal;
import jakarta.servlet.http.HttpServletRequest;
import java.net.URI;
import java.util.ArrayList;
import java.util.List;
import java.util.regex.Pattern;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.security.core.Authentication;
import org.springframework.web.ErrorResponseException;

/**
 * Tiện ích dùng chung cho phân trang cursor/size, ID đường dẫn dương và ProblemDetail chuẩn (T32, T35).
 */
public final class PostQuerySupport {

    private static final Pattern POSITIVE_INTEGER = Pattern.compile("^\\d+$");
    private static final Pattern SIGNED_INTEGER = Pattern.compile("^[+-]?\\d+$");

    public record CursorPageQuery(String cursor, Integer size) {}

    private PostQuerySupport() {}

    public static void validateQuery(HttpServletRequest request, java.util.Set<String> allowed) {
        String raw = request.getQueryString();
        if (raw == null) return;
        var seen = new java.util.HashSet<String>();
        int start = 0;
        while (true) {
            int end = raw.indexOf('&', start);
            if (end < 0) end = raw.length();
            String part = raw.substring(start, end);
            int equals = part.indexOf('=');
            String name;
            try {
                name = java.net.URLDecoder.decode(equals < 0 ? part : part.substring(0, equals),
                        java.nio.charset.StandardCharsets.UTF_8);
            } catch (IllegalArgumentException ex) {
                throw invalidQuery();
            }
            if (name.isEmpty() || !allowed.contains(name) || !seen.add(name)
                    || equals < 0 || equals == part.length() - 1) {
                throw invalidQuery();
            }
            if (end == raw.length()) return;
            start = end + 1;
        }
    }

    private static ErrorResponseException invalidQuery() {
        var ex = PostCommentService.invalid("INVALID_PARAMETER");
        ex.getBody().setProperty("errors", List.of(new FieldError("query", "INVALID_PARAMETER", "Invalid query")));
        return ex;
    }

    public static long requireMemberId(Authentication authentication) {
        if (authentication == null || !(authentication.getPrincipal() instanceof MemberPrincipal principal)) {
            throw new IllegalStateException("Authenticated member principal is required");
        }
        return principal.getMemberId();
    }

    public static Long parsePositiveLongOrNull(String rawId) {
        if (rawId == null || !POSITIVE_INTEGER.matcher(rawId).matches()) {
            return null;
        }
        try {
            long value = Long.parseLong(rawId);
            return value > 0 ? value : null;
        } catch (NumberFormatException ex) {
            return null;
        }
    }

    public static CursorPageQuery parseCursorAndSizeOrThrow(HttpServletRequest request) {
        List<FieldError> errors = new ArrayList<>();
        String cursor = parseSingleString(request.getParameterValues("cursor"), "cursor", errors);
        Integer size = parseOptionalSize(request.getParameterValues("size"), errors);
        if (!errors.isEmpty()) {
            throw validationFailed(errors);
        }
        return new CursorPageQuery(cursor, size);
    }

    public static String parseSingleString(String[] values, String field, List<FieldError> errors) {
        if (values == null || values.length == 0) {
            return null;
        }
        if (values.length > 1) {
            errors.add(new FieldError(
                    field, ValidationResult.INVALID_PARAMETER, "Tham số " + field + " chỉ được truyền một lần"));
            return null;
        }
        return values[0] == null ? "" : values[0];
    }

    public static Integer parseOptionalSize(String[] values, List<FieldError> errors) {
        if (values == null || values.length == 0) {
            return null;
        }
        if (values.length > 1) {
            errors.add(new FieldError(
                    "size", ValidationResult.INVALID_PARAMETER, "Tham số size chỉ được truyền một lần"));
            return null;
        }
        String raw = values[0];
        if (raw == null || !SIGNED_INTEGER.matcher(raw).matches()) {
            errors.add(new FieldError("size", ValidationResult.INVALID_PARAMETER, "size phải là số nguyên dương"));
            return null;
        }
        try {
            int parsed = Integer.parseInt(raw);
            if (parsed <= 0) {
                errors.add(new FieldError("size", ValidationResult.INVALID_PARAMETER, "size phải là số nguyên dương"));
                return null;
            }
            return parsed;
        } catch (NumberFormatException ex) {
            errors.add(new FieldError(
                    "size",
                    raw.startsWith("-") ? ValidationResult.INVALID_PARAMETER : ValidationResult.LIMIT_EXCEEDED,
                    "size không hợp lệ"));
            return null;
        }
    }

    public static ErrorResponseException validationFailed(List<FieldError> errors) {
        ProblemDetail pd = ProblemDetail.forStatusAndDetail(HttpStatus.BAD_REQUEST, "Dữ liệu không hợp lệ");
        pd.setProperty("code", "VALIDATION_FAILED");
        pd.setProperty("errors", List.copyOf(errors));
        ErrorResponseException ex = new ErrorResponseException(HttpStatus.BAD_REQUEST, pd, null);
        ex.getHeaders().set(HttpHeaders.CACHE_CONTROL, AdminQuerySupport.NO_STORE);
        return ex;
    }

    public static ErrorResponseException notFound(URI fixedInstance, String detail) {
        ProblemDetail pd = ProblemDetail.forStatusAndDetail(HttpStatus.NOT_FOUND, detail);
        pd.setInstance(fixedInstance);
        pd.setProperty("code", "NOT_FOUND");
        ErrorResponseException ex = new ErrorResponseException(HttpStatus.NOT_FOUND, pd, null);
        ex.getHeaders().set(HttpHeaders.CACHE_CONTROL, AdminQuerySupport.NO_STORE);
        return ex;
    }

    public static ErrorResponseException tooManyRequests(long retryAfterSeconds) {
        ProblemDetail pd = ProblemDetail.forStatusAndDetail(
                HttpStatus.TOO_MANY_REQUESTS, "Bạn thao tác quá nhiều lần. Vui lòng thử lại sau.");
        pd.setProperty("code", "TOO_MANY_REQUESTS");
        ErrorResponseException ex = new ErrorResponseException(HttpStatus.TOO_MANY_REQUESTS, pd, null);
        ex.getHeaders().set(HttpHeaders.CACHE_CONTROL, AdminQuerySupport.NO_STORE);
        ex.getHeaders().set(HttpHeaders.RETRY_AFTER, Long.toString(Math.max(1L, retryAfterSeconds)));
        return ex;
    }
}
