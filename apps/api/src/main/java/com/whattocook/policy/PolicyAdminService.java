package com.whattocook.policy;

import static com.whattocook.common.validation.ValidationResult.REQUIRED;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.whattocook.audit.AuditService;
import com.whattocook.common.AdminQuerySupport;
import com.whattocook.common.ApiExceptionHandler.FieldError;
import com.whattocook.policy.PolicyAdminController.PolicyAdminDetailDto;
import com.whattocook.policy.PolicyAdminController.PolicyAdminListResponse;
import com.whattocook.policy.PolicyAdminController.PolicyAdminSummaryDto;
import com.whattocook.policy.PolicyAdminController.PolicyDraftSummaryDto;
import com.whattocook.policy.PolicyAdminController.PolicyPublishedSummaryDto;
import com.whattocook.policy.PolicyAdminController.PolicyUpsertRequest;
import com.whattocook.policy.PolicyAdminController.PolicyVersionAdminDto;
import com.whattocook.policy.PolicyAdminController.PolicyVersionHistoryResponse;
import com.whattocook.policy.PolicyValidator.ValidatedPolicyInput;
import jakarta.persistence.EntityManager;
import jakarta.persistence.OptimisticLockException;
import jakarta.persistence.PersistenceException;
import java.sql.SQLException;
import java.time.Clock;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import org.hibernate.StaleStateException;
import org.hibernate.exception.ConstraintViolationException;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.dao.OptimisticLockingFailureException;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.ErrorResponseException;

@Service
public class PolicyAdminService {

    static final String LOCALE_VI = PolicyPublicService.LOCALE_VI;
    static final String TARGET_TYPE = "policy_page";
    static final String ACTION_DRAFT_CREATE = "POLICY_DRAFT_CREATE";
    static final String ACTION_DRAFT_UPDATE = "POLICY_DRAFT_UPDATE";
    static final String ACTION_PUBLISH = "POLICY_PUBLISH";

    private static final List<PolicyType> ORDERED_TYPES = List.of(PolicyType.TERMS, PolicyType.PRIVACY);

    private final PolicyPageRepository policyPages;
    private final PolicyVersionRepository policyVersions;
    private final PolicyValidator policyValidator;
    private final AuditService auditService;
    private final EntityManager entityManager;
    private final ObjectMapper objectMapper;
    private final Clock clock;

    public PolicyAdminService(
            PolicyPageRepository policyPages,
            PolicyVersionRepository policyVersions,
            PolicyValidator policyValidator,
            AuditService auditService,
            EntityManager entityManager,
            ObjectMapper objectMapper,
            Clock clock) {
        this.policyPages = policyPages;
        this.policyVersions = policyVersions;
        this.policyValidator = policyValidator;
        this.auditService = auditService;
        this.entityManager = entityManager;
        this.objectMapper = objectMapper;
        this.clock = clock == null ? Clock.systemUTC() : clock;
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public PolicyAdminListResponse listPolicies() {
        Map<String, PolicyPage> pageByType = new LinkedHashMap<>();
        for (PolicyPage page : policyPages.findAllByOrderByTypeAsc()) {
            pageByType.put(page.getType(), page);
        }

        Map<String, PolicyVersion> publishedByType = new LinkedHashMap<>();
        Map<String, PolicyVersion> draftByType = new LinkedHashMap<>();
        for (PolicyVersion pv : policyVersions.findByLocaleAndStatusIn(
                LOCALE_VI, List.of(PolicyStatus.PUBLISHED, PolicyStatus.DRAFT))) {
            if (pv.getStatus() == PolicyStatus.PUBLISHED) {
                publishedByType.put(pv.getType(), pv);
            } else if (pv.getStatus() == PolicyStatus.DRAFT) {
                draftByType.put(pv.getType(), pv);
            }
        }

        List<PolicyAdminSummaryDto> items = new ArrayList<>(ORDERED_TYPES.size());
        for (PolicyType type : ORDERED_TYPES) {
            PolicyPage page = pageByType.get(type.dbValue());
            long pageVersion = page == null ? 0L : page.getVersion();
            PolicyVersion pub = publishedByType.get(type.dbValue());
            PolicyVersion drf = draftByType.get(type.dbValue());
            items.add(new PolicyAdminSummaryDto(
                    type.dbValue(),
                    pageVersion,
                    pub == null
                            ? null
                            : new PolicyPublishedSummaryDto(
                                    pub.getId(),
                                    pub.getTitle(),
                                    pub.getVersionNumber(),
                                    pub.getEffectiveFrom(),
                                    pub.getPublishedBy(),
                                    pub.getPublishedAt()),
                    drf == null
                            ? null
                            : new PolicyDraftSummaryDto(
                                    drf.getId(), drf.getTitle(), drf.getUpdatedAt(), drf.getCreatedBy())));
        }
        return new PolicyAdminListResponse(items);
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public PolicyAdminDetailDto getPolicy(String rawType) {
        PolicyType type = requirePolicyType(rawType);
        PolicyPage page = policyPages.findById(type.dbValue()).orElseThrow(PolicyAdminService::policyNotFound);
        return buildDetailDto(page);
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public PolicyVersionHistoryResponse listVersions(String rawType, int page, int size) {
        PolicyType type = requirePolicyType(rawType);
        if (!policyPages.existsById(type.dbValue())) {
            throw policyNotFound();
        }
        Page<PolicyVersion> resultPage = policyVersions.findByTypeAndLocaleOrderByIdDesc(
                type.dbValue(), LOCALE_VI, PageRequest.of(page, size));
        List<PolicyVersionAdminDto> items = resultPage.getContent().stream()
                .map(PolicyAdminService::toVersionDto)
                .toList();
        return new PolicyVersionHistoryResponse(items, resultPage.getTotalElements());
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public PolicyVersionAdminDto getVersion(String rawType, long versionId) {
        PolicyType type = requirePolicyType(rawType);
        if (versionId <= 0) {
            throw policyVersionNotFound();
        }
        PolicyVersion version = policyVersions
                .findByIdAndTypeAndLocale(versionId, type.dbValue(), LOCALE_VI)
                .orElseThrow(PolicyAdminService::policyVersionNotFound);
        return toVersionDto(version);
    }

    @Transactional(rollbackFor = Exception.class)
    public PolicyAdminDetailDto saveDraft(String actor, String rawType, PolicyUpsertRequest request) {
        PolicyType type = requirePolicyType(rawType);
        ValidatedPolicyInput input = validateRequest(request);

        PolicyPage page = policyPages.findById(type.dbValue()).orElseThrow(PolicyAdminService::policyNotFound);
        if (page.getVersion() != input.version()) {
            throw staleVersion();
        }

        Instant now = clock.instant();
        // Cập nhật PolicyPage và flush trước để lấy row lock trên PostgreSQL và phát hiện xung đột đồng thời.
        page.touch(now);
        flushWithConflictCheck();

        PolicyVersion existingDraft = policyVersions
                .findByTypeAndLocaleAndStatus(type.dbValue(), LOCALE_VI, PolicyStatus.DRAFT)
                .orElse(null);

        String auditAction;
        String auditDetail;
        if (existingDraft == null) {
            PolicyVersion created = PolicyVersion.createDraft(
                    type.dbValue(),
                    LOCALE_VI,
                    input.title(),
                    input.bodyMarkdown(),
                    input.changeSummary(),
                    actor,
                    now);
            policyVersions.save(created);
            flushWithConflictCheck();
            auditAction = ACTION_DRAFT_CREATE;
            auditDetail = buildCreateAuditJson(created);
        } else {
            DraftSnapshot before = DraftSnapshot.fromEntity(existingDraft);
            existingDraft.updateDraft(input.title(), input.bodyMarkdown(), input.changeSummary(), now);
            flushWithConflictCheck();
            DraftSnapshot after = DraftSnapshot.fromEntity(existingDraft);
            auditAction = ACTION_DRAFT_UPDATE;
            auditDetail = buildUpdateAuditJson(before, after);
        }

        auditService.record(actor, auditAction, TARGET_TYPE, type.dbValue(), auditDetail);
        entityManager.flush();
        return buildDetailDto(page);
    }

    @Transactional(rollbackFor = Exception.class)
    public PolicyAdminDetailDto publish(String actor, String rawType, PolicyUpsertRequest request) {
        PolicyType type = requirePolicyType(rawType);
        ValidatedPolicyInput input = validateRequest(request);

        PolicyPage page = policyPages.findById(type.dbValue()).orElseThrow(PolicyAdminService::policyNotFound);
        if (page.getVersion() != input.version()) {
            throw staleVersion();
        }

        Instant now = clock.instant();
        page.touch(now);
        flushWithConflictCheck();

        PolicyVersion previousPublished = policyVersions
                .findByTypeAndLocaleAndStatus(type.dbValue(), LOCALE_VI, PolicyStatus.PUBLISHED)
                .orElse(null);
        PolicyVersion existingDraft = policyVersions
                .findByTypeAndLocaleAndStatus(type.dbValue(), LOCALE_VI, PolicyStatus.DRAFT)
                .orElse(null);

        Map<String, Object> beforeSnapshot = previousPublished != null
                ? snapshotSummary(previousPublished)
                : (existingDraft != null ? snapshotSummary(existingDraft) : null);

        int nextVersionNumber = policyVersions.findMaxVersionNumber(type.dbValue(), LOCALE_VI) + 1;

        if (previousPublished != null) {
            previousPublished.markSuperseded(now);
            // Giải phóng partial unique index uq_policy_version_one_published trước khi gán bản mới.
            flushWithConflictCheck();
        }

        PolicyVersion published;
        if (existingDraft != null) {
            existingDraft.publish(
                    input.title(), input.bodyMarkdown(), input.changeSummary(), nextVersionNumber, actor, now);
            published = existingDraft;
        } else {
            published = PolicyVersion.createPublished(
                    type.dbValue(),
                    LOCALE_VI,
                    input.title(),
                    input.bodyMarkdown(),
                    input.changeSummary(),
                    nextVersionNumber,
                    actor,
                    now);
            policyVersions.save(published);
        }
        flushWithConflictCheck();

        Map<String, Object> auditPayload = new LinkedHashMap<>();
        auditPayload.put("before", beforeSnapshot);
        auditPayload.put("after", snapshotSummary(published));
        if (previousPublished != null) {
            auditPayload.put("supersededVersionId", previousPublished.getId());
            auditPayload.put("supersededVersionNumber", previousPublished.getVersionNumber());
        }
        auditService.record(actor, ACTION_PUBLISH, TARGET_TYPE, type.dbValue(), toJson(auditPayload));
        entityManager.flush();

        return buildDetailDto(page);
    }

    private ValidatedPolicyInput validateRequest(PolicyUpsertRequest request) {
        if (request == null) {
            throw AdminQuerySupport.validationFailed(
                    List.of(new FieldError("", REQUIRED, "Request body không được để trống")));
        }
        List<FieldError> errors = new ArrayList<>();
        ValidatedPolicyInput input = policyValidator.validate(
                request.version(), request.title(), request.bodyMarkdown(), request.changeSummary(), errors);
        if (!errors.isEmpty() || input == null) {
            throw AdminQuerySupport.validationFailed(errors);
        }
        return input;
    }

    private PolicyAdminDetailDto buildDetailDto(PolicyPage page) {
        PolicyVersion published = policyVersions
                .findByTypeAndLocaleAndStatus(page.getType(), LOCALE_VI, PolicyStatus.PUBLISHED)
                .orElse(null);
        PolicyVersion draft = policyVersions
                .findByTypeAndLocaleAndStatus(page.getType(), LOCALE_VI, PolicyStatus.DRAFT)
                .orElse(null);
        return new PolicyAdminDetailDto(
                page.getType(),
                LOCALE_VI,
                page.getVersion(),
                published == null ? null : toVersionDto(published),
                draft == null ? null : toVersionDto(draft));
    }

    private void flushWithConflictCheck() {
        try {
            entityManager.flush();
        } catch (OptimisticLockingFailureException | OptimisticLockException | StaleStateException ex) {
            throw staleVersion();
        } catch (DataIntegrityViolationException | PersistenceException ex) {
            if (isConflictConstraintOrSerialization(ex)) {
                throw staleVersion();
            }
            throw ex;
        }
    }

    private static boolean isConflictConstraintOrSerialization(Throwable ex) {
        Throwable cur = ex;
        while (cur != null) {
            if (cur instanceof ConstraintViolationException cve) {
                String constraint = cve.getConstraintName();
                if (constraint != null && constraint.startsWith("uq_policy_version_")) {
                    return true;
                }
            }
            if (cur instanceof SQLException sqlEx) {
                String state = sqlEx.getSQLState();
                if ("23505".equals(state) || "40001".equals(state)) {
                    return true;
                }
            }
            cur = cur.getCause();
        }
        return false;
    }

    private static PolicyType requirePolicyType(String rawType) {
        PolicyType type = PolicyType.fromPath(rawType);
        if (type == null) {
            throw policyNotFound();
        }
        return type;
    }

    private static PolicyVersionAdminDto toVersionDto(PolicyVersion v) {
        return new PolicyVersionAdminDto(
                v.getId(),
                v.getType(),
                v.getLocale(),
                v.getTitle(),
                v.getBodyMarkdown(),
                v.getChangeSummary(),
                v.getStatus().dbValue(),
                v.getVersionNumber(),
                v.getEffectiveFrom(),
                v.getCreatedBy(),
                v.getPublishedBy(),
                v.getPublishedAt(),
                v.getCreatedAt(),
                v.getUpdatedAt(),
                v.getVersion());
    }

    private Map<String, Object> snapshotSummary(PolicyVersion v) {
        Map<String, Object> map = new LinkedHashMap<>();
        map.put("versionId", v.getId());
        map.put("status", v.getStatus().dbValue());
        map.put("versionNumber", v.getVersionNumber());
        map.put("title", v.getTitle());
        map.put("bodyMarkdown", v.getBodyMarkdown());
        if (v.getChangeSummary() != null) {
            map.put("changeSummary", v.getChangeSummary());
        }
        if (v.getEffectiveFrom() != null) {
            map.put("effectiveFrom", v.getEffectiveFrom().toString());
        }
        map.put("version", v.getVersion());
        return map;
    }

    private String buildCreateAuditJson(PolicyVersion created) {
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("before", null);
        payload.put("after", snapshotSummary(created));
        return toJson(payload);
    }

    private String buildUpdateAuditJson(DraftSnapshot before, DraftSnapshot after) {
        Map<String, Object> beforeDiff = new LinkedHashMap<>();
        Map<String, Object> afterDiff = new LinkedHashMap<>();
        List<String> changedFields = new ArrayList<>();

        recordFieldDiff("title", before.title(), after.title(), beforeDiff, afterDiff, changedFields);
        recordFieldDiff(
                "bodyMarkdown", before.bodyMarkdown(), after.bodyMarkdown(), beforeDiff, afterDiff, changedFields);
        recordFieldDiff(
                "changeSummary", before.changeSummary(), after.changeSummary(), beforeDiff, afterDiff, changedFields);

        beforeDiff.put("version", before.version());
        afterDiff.put("version", after.version());

        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("changedFields", changedFields);
        payload.put("before", beforeDiff);
        payload.put("after", afterDiff);
        return toJson(payload);
    }

    private static void recordFieldDiff(
            String field,
            Object beforeVal,
            Object afterVal,
            Map<String, Object> beforeDiff,
            Map<String, Object> afterDiff,
            List<String> changedFields) {
        if (!Objects.equals(beforeVal, afterVal)) {
            changedFields.add(field);
            beforeDiff.put(field, beforeVal);
            afterDiff.put(field, afterVal);
        }
    }

    private record DraftSnapshot(String title, String bodyMarkdown, String changeSummary, long version) {
        static DraftSnapshot fromEntity(PolicyVersion v) {
            return new DraftSnapshot(v.getTitle(), v.getBodyMarkdown(), v.getChangeSummary(), v.getVersion());
        }
    }

    private String toJson(Object value) {
        try {
            return objectMapper.writeValueAsString(value);
        } catch (JsonProcessingException ex) {
            throw new IllegalStateException("Failed to serialize policy audit payload", ex);
        }
    }

    static ErrorResponseException policyNotFound() {
        ProblemDetail pd = ProblemDetail.forStatusAndDetail(HttpStatus.NOT_FOUND, "Không tìm thấy chính sách");
        pd.setProperty("code", "NOT_FOUND");
        ErrorResponseException ex = new ErrorResponseException(HttpStatus.NOT_FOUND, pd, null);
        ex.getHeaders().set(HttpHeaders.CACHE_CONTROL, AdminQuerySupport.NO_STORE);
        return ex;
    }

    static ErrorResponseException policyVersionNotFound() {
        ProblemDetail pd = ProblemDetail.forStatusAndDetail(
                HttpStatus.NOT_FOUND, "Không tìm thấy phiên bản chính sách");
        pd.setProperty("code", "NOT_FOUND");
        ErrorResponseException ex = new ErrorResponseException(HttpStatus.NOT_FOUND, pd, null);
        ex.getHeaders().set(HttpHeaders.CACHE_CONTROL, AdminQuerySupport.NO_STORE);
        return ex;
    }

    static ErrorResponseException staleVersion() {
        ProblemDetail pd = ProblemDetail.forStatusAndDetail(
                HttpStatus.CONFLICT, "Nội dung đã thay đổi. Hãy xem lại trước khi tiếp tục.");
        pd.setProperty("code", "STALE_VERSION");
        ErrorResponseException ex = new ErrorResponseException(HttpStatus.CONFLICT, pd, null);
        ex.getHeaders().set(HttpHeaders.CACHE_CONTROL, AdminQuerySupport.NO_STORE);
        return ex;
    }
}
