package com.whattocook.analytics;

import static com.whattocook.common.validation.ValidationResult.INVALID_PARAMETER;
import static com.whattocook.common.validation.ValidationResult.LIMIT_EXCEEDED;
import static com.whattocook.common.validation.ValidationResult.REQUIRED;

import com.whattocook.analytics.AnalyticsTimeSupport.DateRange;
import com.whattocook.analytics.ViewAnalyticsService.AnalyticsOverviewDto;
import com.whattocook.analytics.ViewAnalyticsService.RecipeAnalyticsDetailDto;
import com.whattocook.common.AdminQuerySupport;
import com.whattocook.common.ApiExceptionHandler.FieldError;
import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.List;
import java.util.regex.Pattern;
import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.http.HttpHeaders;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.context.request.WebRequest;

/** Báo cáo thống kê lượt xem công thức chỉ dành cho PO (T20). */
@RestController
@RequestMapping("/api/admin/analytics")
@ConditionalOnWebApplication(type = ConditionalOnWebApplication.Type.SERVLET)
public class AnalyticsAdminController {

    private static final String INVALID_DATE_RANGE = "INVALID_DATE_RANGE";
    private static final Pattern ISO_DATE = Pattern.compile("^\\d{4}-\\d{2}-\\d{2}$");
    private static final Pattern POSITIVE_INT = Pattern.compile("^[+-]?\\d+$");

    private final ViewAnalyticsService analyticsService;

    public AnalyticsAdminController(ViewAnalyticsService analyticsService) {
        this.analyticsService = analyticsService;
    }

    @GetMapping("/recipes")
    public ResponseEntity<AnalyticsOverviewDto> getOverview(WebRequest request) {
        List<FieldError> errors = new ArrayList<>();
        DateRange range = parseDateRange(request, errors);
        int limit = parseLimit(request.getParameterValues("limit"), errors);
        if (!errors.isEmpty()) {
            throw AdminQuerySupport.validationFailed(errors);
        }
        return ResponseEntity.ok()
                .header(HttpHeaders.CACHE_CONTROL, AdminQuerySupport.NO_STORE)
                .body(analyticsService.getOverview(range.from(), range.to(), limit));
    }

    @GetMapping("/recipes/{id}")
    public ResponseEntity<RecipeAnalyticsDetailDto> getRecipeAnalytics(
            @PathVariable("id") String id, WebRequest request) {
        List<FieldError> errors = new ArrayList<>();
        DateRange range = parseDateRange(request, errors);
        if (!errors.isEmpty()) {
            throw AdminQuerySupport.validationFailed(errors);
        }
        return ResponseEntity.ok()
                .header(HttpHeaders.CACHE_CONTROL, AdminQuerySupport.NO_STORE)
                .body(analyticsService.getRecipeDetail(id, range.from(), range.to()));
    }

    private DateRange parseDateRange(WebRequest request, List<FieldError> errors) {
        LocalDate from = parseOptionalDate(request.getParameterValues("from"), "from", errors);
        LocalDate to = parseOptionalDate(request.getParameterValues("to"), "to", errors);

        boolean hasFromError = errors.stream().anyMatch(e -> "from".equals(e.field()));
        boolean hasToError = errors.stream().anyMatch(e -> "to".equals(e.field()));
        if (hasFromError || hasToError) {
            return null;
        }
        if (from == null && to == null) {
            return analyticsService.defaultDateRange();
        }
        if (from == null) {
            errors.add(new FieldError("from", REQUIRED, "Cần truyền cả ngày bắt đầu (from) và ngày kết thúc (to)"));
            return null;
        }
        if (to == null) {
            errors.add(new FieldError("to", REQUIRED, "Cần truyền cả ngày bắt đầu (from) và ngày kết thúc (to)"));
            return null;
        }
        if (from.isAfter(to)) {
            errors.add(new FieldError("from", INVALID_DATE_RANGE, "Ngày bắt đầu không được sau ngày kết thúc"));
            return null;
        }
        long spanDays = ChronoUnit.DAYS.between(from, to) + 1L;
        int maxRangeDays = analyticsService.getMaxRangeDays();
        if (spanDays > maxRangeDays) {
            errors.add(new FieldError(
                    "to",
                    LIMIT_EXCEEDED,
                    "Khoảng ngày báo cáo không được vượt quá " + maxRangeDays + " ngày"));
            return null;
        }
        return new DateRange(from, to);
    }

    private static LocalDate parseOptionalDate(String[] values, String field, List<FieldError> errors) {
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
        if (!ISO_DATE.matcher(raw).matches()) {
            errors.add(new FieldError(field, INVALID_PARAMETER, field + " phải đúng định dạng YYYY-MM-DD"));
            return null;
        }
        try {
            return LocalDate.parse(raw);
        } catch (DateTimeParseException ex) {
            errors.add(new FieldError(field, INVALID_PARAMETER, field + " không phải ngày hợp lệ"));
            return null;
        }
    }

    private int parseLimit(String[] values, List<FieldError> errors) {
        int defaultLimit = analyticsService.getDefaultTopLimit();
        int maxLimit = analyticsService.getMaxTopLimit();
        if (values == null || values.length == 0) {
            return defaultLimit;
        }
        if (values.length > 1) {
            errors.add(new FieldError("limit", INVALID_PARAMETER, "Tham số limit chỉ được truyền một lần"));
            return defaultLimit;
        }
        String raw = values[0];
        if (raw == null || raw.isEmpty()) {
            return defaultLimit;
        }
        if (!POSITIVE_INT.matcher(raw).matches()) {
            errors.add(new FieldError("limit", INVALID_PARAMETER, "limit phải là số nguyên dương"));
            return defaultLimit;
        }
        try {
            int parsed = Integer.parseInt(raw);
            if (parsed <= 0) {
                errors.add(new FieldError("limit", INVALID_PARAMETER, "limit phải là số nguyên dương"));
                return defaultLimit;
            }
            if (parsed > maxLimit) {
                errors.add(new FieldError("limit", LIMIT_EXCEEDED, "limit không được vượt quá " + maxLimit));
                return defaultLimit;
            }
            return parsed;
        } catch (NumberFormatException ex) {
            errors.add(new FieldError(
                    "limit",
                    raw.startsWith("-") ? INVALID_PARAMETER : LIMIT_EXCEEDED,
                    raw.startsWith("-")
                            ? "limit phải là số nguyên dương"
                            : "limit không được vượt quá " + maxLimit));
            return defaultLimit;
        }
    }
}
