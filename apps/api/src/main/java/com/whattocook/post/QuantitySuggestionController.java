package com.whattocook.post;

import com.fasterxml.jackson.core.JsonParser;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.whattocook.catalog.CatalogSuggestionMemberController;
import com.whattocook.common.AdminQuerySupport;
import com.whattocook.post.QuantitySuggestionService.DecisionResult;
import com.whattocook.post.QuantitySuggestionService.IncomingSuggestionDetail;
import com.whattocook.post.QuantitySuggestionService.IncomingSuggestionPage;
import com.whattocook.post.QuantitySuggestionService.MySuggestionPage;
import com.whattocook.post.QuantitySuggestionService.Receipt;
import com.whattocook.post.QuantitySuggestionService.Submission;
import jakarta.servlet.http.HttpServletRequest;
import java.util.Map;
import java.util.Set;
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

/** Endpoint góp ý định lượng công thức cộng đồng (T40c). */
@RestController
@RequestMapping("/api/member")
@ConditionalOnWebApplication(type = ConditionalOnWebApplication.Type.SERVLET)
public class QuantitySuggestionController {

    private final QuantitySuggestionService service;
    private final ObjectMapper strictMapper;

    public QuantitySuggestionController(QuantitySuggestionService service, ObjectMapper mapper) {
        this.service = service;
        this.strictMapper = mapper.copy()
                .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
                .enable(JsonParser.Feature.STRICT_DUPLICATE_DETECTION);
    }

    @PostMapping(
            value = "/posts/{id}/quantity-suggestions",
            consumes = MediaType.APPLICATION_JSON_VALUE,
            produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<Receipt> submit(
            @PathVariable("id") String rawPostId, HttpServletRequest req, Authentication auth) {
        long memberId = PostQuerySupport.requireMemberId(auth);
        PostQuerySupport.validateQuery(req, Set.of());
        long postId = parsePositiveId(rawPostId);
        Map<String, Object> body = CatalogSuggestionMemberController.readJsonObject(req, strictMapper, true);
        Submission result = service.submit(memberId, postId, body);
        return ResponseEntity.status(result.created() ? HttpStatus.CREATED : HttpStatus.OK)
                .cacheControl(CacheControl.noStore())
                .body(result.receipt());
    }

    @GetMapping(value = "/quantity-suggestions", produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<MySuggestionPage> listMine(HttpServletRequest req, Authentication auth) {
        long memberId = PostQuerySupport.requireMemberId(auth);
        PostQuerySupport.validateQuery(req, Set.of("cursor", "size"));
        MySuggestionPage page = service.listMine(memberId, req.getParameter("cursor"), req.getParameter("size"));
        return ResponseEntity.ok()
                .header("Cache-Control", AdminQuerySupport.NO_STORE)
                .body(page);
    }

    @GetMapping(value = "/quantity-suggestions/incoming", produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<IncomingSuggestionPage> listIncoming(HttpServletRequest req, Authentication auth) {
        long memberId = PostQuerySupport.requireMemberId(auth);
        PostQuerySupport.validateQuery(req, Set.of("status", "cursor", "size"));
        IncomingSuggestionPage page = service.listIncoming(
                memberId, req.getParameter("status"), req.getParameter("cursor"), req.getParameter("size"));
        return ResponseEntity.ok()
                .header("Cache-Control", AdminQuerySupport.NO_STORE)
                .body(page);
    }

    @GetMapping(value = "/quantity-suggestions/incoming/{id}", produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<IncomingSuggestionDetail> getIncomingDetail(
            @PathVariable("id") String rawId, HttpServletRequest req, Authentication auth) {
        long memberId = PostQuerySupport.requireMemberId(auth);
        PostQuerySupport.validateQuery(req, Set.of());
        long suggestionId = parsePositiveId(rawId);
        return ResponseEntity.ok()
                .header("Cache-Control", AdminQuerySupport.NO_STORE)
                .body(service.getIncomingDetail(memberId, suggestionId));
    }

    @PostMapping(
            value = "/quantity-suggestions/incoming/{id}/decision",
            consumes = MediaType.APPLICATION_JSON_VALUE,
            produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<DecisionResult> decide(
            @PathVariable("id") String rawId, HttpServletRequest req, Authentication auth) {
        long memberId = PostQuerySupport.requireMemberId(auth);
        PostQuerySupport.validateQuery(req, Set.of());
        long suggestionId = parsePositiveId(rawId);
        Map<String, Object> body = CatalogSuggestionMemberController.readJsonObject(req, strictMapper, true);
        return ResponseEntity.ok()
                .header("Cache-Control", AdminQuerySupport.NO_STORE)
                .body(service.decide(memberId, suggestionId, body));
    }

    private static long parsePositiveId(String rawId) {
        Long id = PostQuerySupport.parsePositiveLongOrNull(rawId);
        if (id == null) {
            throw QuantitySuggestionService.notFound();
        }
        return id;
    }
}
