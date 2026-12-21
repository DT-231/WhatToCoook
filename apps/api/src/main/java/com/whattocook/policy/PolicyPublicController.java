package com.whattocook.policy;

import com.whattocook.policy.PolicyPublicService.PolicyPublicDto;
import com.whattocook.policy.PolicyPublicService.PolicyPublicListResponse;
import com.whattocook.common.AdminQuerySupport;
import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.http.HttpHeaders;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** Endpoint công khai chỉ trả các bản chính sách đã công bố tiếng Việt (T19 AC2/AC7/AC8). */
@RestController
@RequestMapping("/api/public/policies")
@ConditionalOnWebApplication(type = ConditionalOnWebApplication.Type.SERVLET)
public class PolicyPublicController {

    private final PolicyPublicService policyPublicService;

    public PolicyPublicController(PolicyPublicService policyPublicService) {
        this.policyPublicService = policyPublicService;
    }

    @GetMapping
    public ResponseEntity<PolicyPublicListResponse> listPublished() {
        return ResponseEntity.ok()
                .header(HttpHeaders.CACHE_CONTROL, AdminQuerySupport.NO_STORE)
                .body(policyPublicService.listPublishedPolicies());
    }

    @GetMapping("/{type}")
    public ResponseEntity<PolicyPublicDto> getPublished(@PathVariable String type) {
        return ResponseEntity.ok()
                .header(HttpHeaders.CACHE_CONTROL, AdminQuerySupport.NO_STORE)
                .body(policyPublicService.getPublishedPolicy(type));
    }
}
