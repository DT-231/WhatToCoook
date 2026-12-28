package com.whattocook.catalog;

import com.fasterxml.jackson.core.JsonParser;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.whattocook.auth.AdminPrincipal;
import com.whattocook.auth.AdminUser;
import com.whattocook.auth.AdminUserRepository;
import com.whattocook.catalog.CatalogSuggestionService.AdminPage;
import com.whattocook.catalog.CatalogSuggestionService.AdminSuggestionDetail;
import com.whattocook.catalog.CatalogSuggestionService.DecisionResult;
import com.whattocook.common.AdminQuerySupport;
import com.whattocook.post.PostQuerySupport;
import jakarta.servlet.http.HttpServletRequest;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;
import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** Endpoint admin xem và duyệt đề xuất danh mục (/api/admin/suggestions, T40). */
@RestController
@RequestMapping("/api/admin/suggestions")
@ConditionalOnWebApplication(type = ConditionalOnWebApplication.Type.SERVLET)
public class CatalogSuggestionAdminController {

    private static final Pattern POSITIVE_ID = Pattern.compile("^[1-9][0-9]{0,18}$");

    private final CatalogSuggestionService service;
    private final AdminUserRepository adminUsers;
    private final ObjectMapper strictMapper;

    public CatalogSuggestionAdminController(
            CatalogSuggestionService service, AdminUserRepository adminUsers, ObjectMapper mapper) {
        this.service = service;
        this.adminUsers = adminUsers;
        this.strictMapper = mapper.copy()
                .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
                .enable(JsonParser.Feature.STRICT_DUPLICATE_DETECTION);
    }

    @GetMapping(produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<AdminPage> list(HttpServletRequest req) {
        PostQuerySupport.validateQuery(req, Set.of("status", "kind", "cursor", "size"));
        AdminPage page = service.listAdmin(
                req.getParameter("status"),
                req.getParameter("kind"),
                req.getParameter("cursor"),
                req.getParameter("size"));
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(page);
    }

    @GetMapping(value = "/{id}", produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<AdminSuggestionDetail> detail(@PathVariable String id, HttpServletRequest req) {
        PostQuerySupport.validateQuery(req, Set.of());
        return ResponseEntity.ok()
                .cacheControl(CacheControl.noStore())
                .body(service.getAdminDetail(parsePositiveId(id)));
    }

    @PostMapping(
            value = "/{id}/decision",
            consumes = MediaType.APPLICATION_JSON_VALUE,
            produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<DecisionResult> decide(
            @PathVariable String id, HttpServletRequest req, Authentication auth) {
        PostQuerySupport.validateQuery(req, Set.of());
        Map<String, Object> body = CatalogSuggestionMemberController.readJsonObject(req, strictMapper, true);
        String username = AdminQuerySupport.actorName(auth);
        Long adminId = resolveAdminId(auth, username);
        return ResponseEntity.ok()
                .cacheControl(CacheControl.noStore())
                .body(service.decide(parsePositiveId(id), adminId, username, body));
    }

    @PostMapping(value = "/{id}/obsolete", produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<DecisionResult> markObsolete(
            @PathVariable String id, HttpServletRequest req, Authentication auth) {
        PostQuerySupport.validateQuery(req, Set.of());
        Map<String, Object> body = CatalogSuggestionMemberController.readJsonObject(req, strictMapper, false);
        if (!body.isEmpty()) {
            throw CatalogSuggestionService.problem(
                    HttpStatus.BAD_REQUEST, "INVALID_PARAMETER", "Endpoint không nhận tham số body.");
        }
        String username = AdminQuerySupport.actorName(auth);
        Long adminId = resolveAdminId(auth, username);
        return ResponseEntity.ok()
                .cacheControl(CacheControl.noStore())
                .body(service.markObsolete(parsePositiveId(id), adminId, username));
    }

    private Long resolveAdminId(Authentication auth, String username) {
        if (auth != null && auth.getPrincipal() instanceof AdminPrincipal principal) {
            return principal.getId();
        }
        return adminUsers.findByUsername(username).map(AdminUser::getId).orElse(null);
    }

    private static long parsePositiveId(String raw) {
        if (raw == null || !POSITIVE_ID.matcher(raw).matches()) {
            throw CatalogSuggestionService.suggestionNotFound();
        }
        try {
            return Long.parseLong(raw);
        } catch (NumberFormatException ex) {
            throw CatalogSuggestionService.suggestionNotFound();
        }
    }
}
