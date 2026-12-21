package com.whattocook.policy;

import com.whattocook.common.AdminQuerySupport;
import java.time.Instant;
import java.util.List;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.ErrorResponseException;

@Service
public class PolicyPublicService {

    static final String LOCALE_VI = "vi";

    private final PolicyVersionRepository policyVersions;

    public PolicyPublicService(PolicyVersionRepository policyVersions) {
        this.policyVersions = policyVersions;
    }

    public record PolicyPublicSummaryDto(
            String type, String title, int versionNumber, Instant effectiveFrom) {}

    public record PolicyPublicListResponse(List<PolicyPublicSummaryDto> items) {
        public PolicyPublicListResponse {
            items = items == null ? List.of() : List.copyOf(items);
        }
    }

    public record PolicyPublicDto(
            String type,
            String locale,
            String title,
            String bodyMarkdown,
            int versionNumber,
            Instant effectiveFrom) {}

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public PolicyPublicListResponse listPublishedPolicies() {
        List<PolicyPublicSummaryDto> items = policyVersions
                .findByLocaleAndStatusOrderByTypeAsc(LOCALE_VI, PolicyStatus.PUBLISHED)
                .stream()
                .filter(v -> PolicyType.fromPath(v.getType()) != null)
                .map(v -> new PolicyPublicSummaryDto(
                        v.getType(), v.getTitle(), v.getVersionNumber(), v.getEffectiveFrom()))
                .toList();
        return new PolicyPublicListResponse(items);
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public PolicyPublicDto getPublishedPolicy(String rawType) {
        PolicyType type = PolicyType.fromPath(rawType);
        if (type == null) {
            throw policyNotFound();
        }
        PolicyVersion published = policyVersions
                .findByTypeAndLocaleAndStatus(type.dbValue(), LOCALE_VI, PolicyStatus.PUBLISHED)
                .orElseThrow(PolicyPublicService::policyNotFound);
        return new PolicyPublicDto(
                published.getType(),
                published.getLocale(),
                published.getTitle(),
                published.getBodyMarkdown(),
                published.getVersionNumber(),
                published.getEffectiveFrom());
    }

    static ErrorResponseException policyNotFound() {
        ProblemDetail pd = ProblemDetail.forStatusAndDetail(HttpStatus.NOT_FOUND, "Không tìm thấy chính sách");
        pd.setProperty("code", "NOT_FOUND");
        ErrorResponseException ex = new ErrorResponseException(HttpStatus.NOT_FOUND, pd, null);
        ex.getHeaders().set(HttpHeaders.CACHE_CONTROL, AdminQuerySupport.NO_STORE);
        return ex;
    }
}
