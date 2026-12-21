package com.whattocook.policy;

import com.fasterxml.jackson.databind.annotation.JsonDeserialize;
import com.whattocook.common.AdminQuerySupport;
import com.whattocook.common.ApiExceptionHandler.FieldError;
import com.whattocook.common.validation.StrictJson;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.http.HttpHeaders;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.context.request.WebRequest;

/** Endpoint quản lý chính sách và phiên bản cho PO (T19). */
@RestController
@RequestMapping("/api/admin/policies")
@ConditionalOnWebApplication(type = ConditionalOnWebApplication.Type.SERVLET)
public class PolicyAdminController {

    public record PolicyPublishedSummaryDto(
            long id,
            String title,
            int versionNumber,
            Instant effectiveFrom,
            String publishedBy,
            Instant publishedAt) {}

    public record PolicyDraftSummaryDto(long id, String title, Instant updatedAt, String createdBy) {}

    public record PolicyAdminSummaryDto(
            String type,
            long pageVersion,
            PolicyPublishedSummaryDto published,
            PolicyDraftSummaryDto draft) {}

    public record PolicyAdminListResponse(List<PolicyAdminSummaryDto> items) {
        public PolicyAdminListResponse {
            items = items == null ? List.of() : List.copyOf(items);
        }
    }

    public record PolicyVersionAdminDto(
            long id,
            String type,
            String locale,
            String title,
            String bodyMarkdown,
            String changeSummary,
            String status,
            Integer versionNumber,
            Instant effectiveFrom,
            String createdBy,
            String publishedBy,
            Instant publishedAt,
            Instant createdAt,
            Instant updatedAt,
            long version) {}

    public record PolicyAdminDetailDto(
            String type,
            String locale,
            long pageVersion,
            PolicyVersionAdminDto published,
            PolicyVersionAdminDto draft) {}

    public record PolicyVersionHistoryResponse(List<PolicyVersionAdminDto> items, long total) {
        public PolicyVersionHistoryResponse {
            items = items == null ? List.of() : List.copyOf(items);
        }
    }

    public record PolicyUpsertRequest(
            @JsonDeserialize(using = StrictJson.StrictLong.class) Long version,
            @JsonDeserialize(using = StrictJson.StrictString.class) String title,
            @JsonDeserialize(using = StrictJson.StrictString.class) String bodyMarkdown,
            @JsonDeserialize(using = StrictJson.StrictString.class) String changeSummary) {}

    private final PolicyAdminService policyAdminService;

    public PolicyAdminController(PolicyAdminService policyAdminService) {
        this.policyAdminService = policyAdminService;
    }

    @GetMapping
    public ResponseEntity<PolicyAdminListResponse> listPolicies() {
        return ResponseEntity.ok()
                .header(HttpHeaders.CACHE_CONTROL, AdminQuerySupport.NO_STORE)
                .body(policyAdminService.listPolicies());
    }

    @GetMapping("/{type}")
    public ResponseEntity<PolicyAdminDetailDto> getPolicy(@PathVariable String type) {
        return ResponseEntity.ok()
                .header(HttpHeaders.CACHE_CONTROL, AdminQuerySupport.NO_STORE)
                .body(policyAdminService.getPolicy(type));
    }

    @GetMapping("/{type}/versions")
    public ResponseEntity<PolicyVersionHistoryResponse> listVersions(
            @PathVariable String type, WebRequest request) {
        List<FieldError> errors = new ArrayList<>();
        int page = AdminQuerySupport.parsePage(request.getParameterValues("page"), errors);
        int size = AdminQuerySupport.parseSize(request.getParameterValues("size"), errors);
        AdminQuerySupport.checkPageOffsetBounds(page, size, errors);
        if (!errors.isEmpty()) {
            throw AdminQuerySupport.validationFailed(errors);
        }

        return ResponseEntity.ok()
                .header(HttpHeaders.CACHE_CONTROL, AdminQuerySupport.NO_STORE)
                .body(policyAdminService.listVersions(type, page, size));
    }

    @GetMapping("/{type}/versions/{versionId}")
    public ResponseEntity<PolicyVersionAdminDto> getVersion(
            @PathVariable String type, @PathVariable String versionId) {
        long parsedId;
        try {
            parsedId = Long.parseLong(versionId);
        } catch (NumberFormatException ex) {
            throw PolicyAdminService.policyVersionNotFound();
        }
        return ResponseEntity.ok()
                .header(HttpHeaders.CACHE_CONTROL, AdminQuerySupport.NO_STORE)
                .body(policyAdminService.getVersion(type, parsedId));
    }

    @PutMapping("/{type}/draft")
    public ResponseEntity<PolicyAdminDetailDto> saveDraft(
            @PathVariable String type,
            @RequestBody(required = false) PolicyUpsertRequest request,
            Authentication authentication) {
        String actor = AdminQuerySupport.actorName(authentication);
        return ResponseEntity.ok()
                .header(HttpHeaders.CACHE_CONTROL, AdminQuerySupport.NO_STORE)
                .body(policyAdminService.saveDraft(actor, type, request));
    }

    @PostMapping("/{type}/publish")
    public ResponseEntity<PolicyAdminDetailDto> publish(
            @PathVariable String type,
            @RequestBody(required = false) PolicyUpsertRequest request,
            Authentication authentication) {
        String actor = AdminQuerySupport.actorName(authentication);
        return ResponseEntity.ok()
                .header(HttpHeaders.CACHE_CONTROL, AdminQuerySupport.NO_STORE)
                .body(policyAdminService.publish(actor, type, request));
    }
}
