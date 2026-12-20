package com.whattocook.audit;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.whattocook.audit.AuditController.AuditLogEntryDto;
import com.whattocook.audit.AuditController.AuditLogPageResponse;
import com.whattocook.common.AdminQuerySupport;
import com.whattocook.common.ApiExceptionHandler.FieldError;
import com.whattocook.common.validation.ValidationResult;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Đọc nhật ký thao tác admin có lọc, phân trang có trần và lọc bỏ trường nhạy cảm (T17, SEC-63). */
@Service
public class AuditQueryService {

    private static final Set<String> SENSITIVE_EXACT_KEYS = Set.of(
            "password",
            "passwordhash",
            "hash",
            "secret",
            "token",
            "xsrftoken",
            "csrftoken",
            "cookie",
            "session",
            "sessionid",
            "jsessionid",
            "ip",
            "clientip",
            "remoteaddr",
            "forwarded",
            "xforwardedfor",
            "kitchen",
            "selectedingredients",
            "email");

    private final AuditLogRepository auditLogRepository;
    private final ObjectMapper objectMapper;

    public AuditQueryService(AuditLogRepository auditLogRepository, ObjectMapper objectMapper) {
        this.auditLogRepository = auditLogRepository;
        this.objectMapper = objectMapper;
    }

    @Transactional(readOnly = true)
    public AuditLogPageResponse listAuditLogs(
            String actor,
            String action,
            String targetType,
            Instant fromInstant,
            Instant toInstant,
            int page,
            int size) {
        if (page < 0 || size <= 0 || size > AdminQuerySupport.MAX_PAGE_SIZE
                || (long) page * (long) size > Integer.MAX_VALUE) {
            throw AdminQuerySupport.validationFailed(List.of(new FieldError(
                    "page", ValidationResult.LIMIT_EXCEEDED, "Tham số phân trang vượt giới hạn")));
        }

        Page<AuditLog> resultPage = auditLogRepository.findFilteredPage(
                actor, action, targetType, fromInstant, toInstant, PageRequest.of(page, size));
        List<AuditLogEntryDto> items = resultPage.getContent().stream()
                .map(this::toEntryDto)
                .toList();
        return new AuditLogPageResponse(items, resultPage.getTotalElements());
    }

    private AuditLogEntryDto toEntryDto(AuditLog entry) {
        String rawDetail = entry.getDetail();
        if (rawDetail == null || rawDetail.isBlank()) {
            return new AuditLogEntryDto(
                    entry.getId(),
                    entry.getActor(),
                    entry.getAction(),
                    entry.getTargetType(),
                    entry.getTargetId(),
                    null,
                    null,
                    null,
                    List.of(),
                    null,
                    entry.getCreatedAt());
        }

        String trimmed = rawDetail.trim();
        if (trimmed.startsWith("{")) {
            try {
                JsonNode root = objectMapper.readTree(trimmed);
                if (root instanceof ObjectNode obj) {
                    return fromJsonDetail(entry, obj);
                }
            } catch (JsonProcessingException ignored) {
                // Fall back to plain detail handling below
            }
        }

        return new AuditLogEntryDto(
                entry.getId(),
                entry.getActor(),
                entry.getAction(),
                entry.getTargetType(),
                entry.getTargetId(),
                null,
                null,
                null,
                List.of(),
                sanitizePlainText(trimmed),
                entry.getCreatedAt());
    }

    private AuditLogEntryDto fromJsonDetail(AuditLog entry, ObjectNode obj) {
        String reason = null;
        JsonNode reasonNode = obj.get("reason");
        if (reasonNode != null && reasonNode.isTextual() && !reasonNode.asText().isBlank()) {
            reason = reasonNode.asText();
        }

        JsonNode before = sanitizeJsonNode(obj.get("before"));
        JsonNode after = sanitizeJsonNode(obj.get("after"));

        List<String> changedFields = new ArrayList<>();
        JsonNode changedNode = obj.get("changedFields");
        if (changedNode != null && changedNode.isArray()) {
            for (JsonNode item : changedNode) {
                if (item != null && item.isTextual() && !isSensitiveKey(item.asText())) {
                    changedFields.add(item.asText());
                }
            }
        }

        String summary = null;
        if (before == null && after == null) {
            JsonNode eventNode = obj.get("event");
            if (eventNode != null && eventNode.isTextual() && !eventNode.asText().isBlank()) {
                summary = eventNode.asText();
            } else {
                JsonNode sanitizedRoot = sanitizeJsonNode(obj);
                if (sanitizedRoot != null && !sanitizedRoot.isEmpty()) {
                    summary = sanitizedRoot.toString();
                }
            }
        }

        return new AuditLogEntryDto(
                entry.getId(),
                entry.getActor(),
                entry.getAction(),
                entry.getTargetType(),
                entry.getTargetId(),
                reason,
                before,
                after,
                changedFields,
                summary,
                entry.getCreatedAt());
    }

    private JsonNode sanitizeJsonNode(JsonNode node) {
        if (node == null || node.isNull()) {
            return null;
        }
        if (node.isObject()) {
            ObjectNode copy = objectMapper.createObjectNode();
            for (var field : node.properties()) {
                if (isSensitiveKey(field.getKey())) {
                    continue;
                }
                JsonNode sanitizedChild = sanitizeJsonNode(field.getValue());
                copy.set(field.getKey(), sanitizedChild);
            }
            return copy;
        }
        if (node.isArray()) {
            ArrayNode copy = objectMapper.createArrayNode();
            for (JsonNode item : node) {
                copy.add(sanitizeJsonNode(item));
            }
            return copy;
        }
        return node;
    }

    private static boolean isSensitiveKey(String rawKey) {
        if (rawKey == null) {
            return false;
        }
        String normalized = rawKey.toLowerCase(Locale.ROOT).replace("_", "").replace("-", "");
        return SENSITIVE_EXACT_KEYS.contains(normalized)
                || normalized.contains("password")
                || normalized.contains("secret")
                || normalized.contains("token")
                || normalized.contains("cookie");
    }

    private static String sanitizePlainText(String text) {
        String lower = text.toLowerCase(Locale.ROOT);
        if (lower.contains("password")
                || lower.contains("secret")
                || lower.contains("token")
                || lower.contains("cookie")
                || lower.contains("session")) {
            return "[redacted]";
        }
        return text;
    }
}
