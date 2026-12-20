package com.whattocook.audit;

import static com.whattocook.common.validation.ValidationResult.INVALID_PARAMETER;

import com.fasterxml.jackson.databind.JsonNode;
import com.whattocook.common.AdminQuerySupport;
import com.whattocook.common.ApiExceptionHandler.FieldError;
import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.List;
import java.util.regex.Pattern;
import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.http.HttpHeaders;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.context.request.WebRequest;

/** Endpoint đọc lịch sử thao tác quản trị (chỉ PO, không có endpoint xóa). */
@RestController
@RequestMapping("/api/admin/audit")
@ConditionalOnWebApplication(type = ConditionalOnWebApplication.Type.SERVLET)
public class AuditController {

    private static final int MAX_ACTOR_LENGTH = 100;
    private static final int MAX_TYPE_ACTION_LENGTH = 64;
    private static final int MAX_TIMESTAMP_LENGTH = 64;
    private static final ZoneId VIETNAM_ZONE = ZoneId.of("Asia/Ho_Chi_Minh");
    private static final Pattern ISO_LOCAL_DATE = Pattern.compile("^\\d{4}-\\d{2}-\\d{2}$");

    public record AuditLogEntryDto(
            Long id,
            String actor,
            String action,
            String targetType,
            String targetId,
            String reason,
            JsonNode before,
            JsonNode after,
            List<String> changedFields,
            String summary,
            Instant createdAt) {

        public AuditLogEntryDto {
            changedFields = changedFields == null ? List.of() : List.copyOf(changedFields);
        }
    }

    public record AuditLogPageResponse(List<AuditLogEntryDto> items, long total) {
        public AuditLogPageResponse {
            items = items == null ? List.of() : List.copyOf(items);
        }
    }

    private final AuditQueryService auditQueryService;

    public AuditController(AuditQueryService auditQueryService) {
        this.auditQueryService = auditQueryService;
    }

    @GetMapping
    public ResponseEntity<AuditLogPageResponse> listAuditLogs(WebRequest request) {
        List<FieldError> errors = new ArrayList<>();

        String actor = AdminQuerySupport.parseOptionalString(
                request.getParameterValues("actor"), "actor", MAX_ACTOR_LENGTH, false, errors);
        String action = AdminQuerySupport.parseOptionalString(
                request.getParameterValues("action"), "action", MAX_TYPE_ACTION_LENGTH, false, errors);
        String targetType = AdminQuerySupport.parseOptionalString(
                request.getParameterValues("targetType"), "targetType", MAX_TYPE_ACTION_LENGTH, false, errors);
        Instant fromInstant = parseBound(request.getParameterValues("from"), "from", false, errors);
        Instant toInstant = parseBound(request.getParameterValues("to"), "to", true, errors);
        if (fromInstant != null && toInstant != null && fromInstant.isAfter(toInstant)) {
            errors.add(new FieldError("from", INVALID_PARAMETER, "Thời gian bắt đầu không được sau thời gian kết thúc"));
        }

        int page = AdminQuerySupport.parsePage(request.getParameterValues("page"), errors);
        int size = AdminQuerySupport.parseSize(request.getParameterValues("size"), errors);
        AdminQuerySupport.checkPageOffsetBounds(page, size, errors);

        if (!errors.isEmpty()) {
            throw AdminQuerySupport.validationFailed(errors);
        }

        return ResponseEntity.ok()
                .header(HttpHeaders.CACHE_CONTROL, AdminQuerySupport.NO_STORE)
                .body(auditQueryService.listAuditLogs(
                        actor, action, targetType, fromInstant, toInstant, page, size));
    }

    private static Instant parseBound(
            String[] values, String field, boolean endOfDay, List<FieldError> errors) {
        String raw = AdminQuerySupport.parseOptionalString(values, field, MAX_TIMESTAMP_LENGTH, false, errors);
        if (raw == null) {
            return null;
        }
        try {
            if (ISO_LOCAL_DATE.matcher(raw).matches()) {
                LocalDate date = LocalDate.parse(raw);
                return endOfDay
                        ? date.plusDays(1).atStartOfDay(VIETNAM_ZONE).toInstant().minusNanos(1_000)
                        : date.atStartOfDay(VIETNAM_ZONE).toInstant();
            }
            return OffsetDateTime.parse(raw).toInstant();
        } catch (DateTimeParseException ex) {
            errors.add(new FieldError(
                    field, INVALID_PARAMETER, field + " phải theo định dạng YYYY-MM-DD hoặc ISO-8601 UTC/offset"));
            return null;
        }
    }
}
