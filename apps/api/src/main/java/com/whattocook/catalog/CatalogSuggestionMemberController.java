package com.whattocook.catalog;

import com.fasterxml.jackson.core.JsonParser;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.whattocook.catalog.CatalogSuggestionService.MemberPage;
import com.whattocook.catalog.CatalogSuggestionService.Receipt;
import com.whattocook.catalog.CatalogSuggestionService.Submission;
import com.whattocook.common.AdminQuerySupport;
import com.whattocook.post.PostQuerySupport;
import jakarta.servlet.http.HttpServletRequest;
import java.io.IOException;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.InvalidMediaTypeException;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** Endpoint thành viên gửi và theo dõi đề xuất danh mục (/api/member/suggestions, T40). */
@RestController
@RequestMapping("/api/member/suggestions")
@ConditionalOnWebApplication(type = ConditionalOnWebApplication.Type.SERVLET)
public class CatalogSuggestionMemberController {

    static final int MAX_BODY_BYTES = 4096;

    private final CatalogSuggestionService service;
    private final ObjectMapper strictMapper;

    public CatalogSuggestionMemberController(CatalogSuggestionService service, ObjectMapper mapper) {
        this.service = service;
        this.strictMapper = mapper.copy()
                .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
                .enable(JsonParser.Feature.STRICT_DUPLICATE_DETECTION);
    }

    @PostMapping(
            value = "/ingredients",
            consumes = MediaType.APPLICATION_JSON_VALUE,
            produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<Receipt> submitNewIngredient(HttpServletRequest req, Authentication auth) {
        long memberId = PostQuerySupport.requireMemberId(auth);
        PostQuerySupport.validateQuery(req, Set.of());
        Map<String, Object> body = readJsonBody(req);
        Submission result = service.submitNewIngredient(memberId, body);
        return ResponseEntity.status(result.created() ? HttpStatus.CREATED : HttpStatus.OK)
                .cacheControl(CacheControl.noStore())
                .body(result.receipt());
    }

    @PostMapping(
            value = "/ingredients/{id}/rename",
            consumes = MediaType.APPLICATION_JSON_VALUE,
            produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<Receipt> submitIngredientRename(
            @PathVariable String id, HttpServletRequest req, Authentication auth) {
        long memberId = PostQuerySupport.requireMemberId(auth);
        PostQuerySupport.validateQuery(req, Set.of());
        Map<String, Object> body = readJsonBody(req);
        Submission result = service.submitRename(
                memberId, CatalogSuggestionService.KIND_RENAME_INGREDIENT, id, body);
        return ResponseEntity.status(result.created() ? HttpStatus.CREATED : HttpStatus.OK)
                .cacheControl(CacheControl.noStore())
                .body(result.receipt());
    }

    @PostMapping(
            value = "/units/{id}/rename",
            consumes = MediaType.APPLICATION_JSON_VALUE,
            produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<Receipt> submitUnitRename(
            @PathVariable String id, HttpServletRequest req, Authentication auth) {
        long memberId = PostQuerySupport.requireMemberId(auth);
        PostQuerySupport.validateQuery(req, Set.of());
        Map<String, Object> body = readJsonBody(req);
        Submission result = service.submitRename(
                memberId, CatalogSuggestionService.KIND_RENAME_UNIT, id, body);
        return ResponseEntity.status(result.created() ? HttpStatus.CREATED : HttpStatus.OK)
                .cacheControl(CacheControl.noStore())
                .body(result.receipt());
    }

    @GetMapping(produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<MemberPage> listMine(HttpServletRequest req, Authentication auth) {
        long memberId = PostQuerySupport.requireMemberId(auth);
        PostQuerySupport.validateQuery(req, Set.of("cursor", "size"));
        MemberPage page = service.listMine(memberId, req.getParameter("cursor"), req.getParameter("size"));
        return ResponseEntity.ok()
                .header("Cache-Control", AdminQuerySupport.NO_STORE)
                .body(page);
    }

    private Map<String, Object> readJsonBody(HttpServletRequest req) {
        return readJsonObject(req, strictMapper, true);
    }

    public static Map<String, Object> readJsonObject(
            HttpServletRequest req, ObjectMapper strictMapper, boolean required) {
        String contentType = req.getContentType();
        if (contentType != null && !isJsonContentType(contentType)) {
            throw CatalogSuggestionService.problem(
                    HttpStatus.UNSUPPORTED_MEDIA_TYPE,
                    "UNSUPPORTED_MEDIA_TYPE",
                    "Content-Type phải là application/json.");
        }
        try {
            byte[] bytes = req.getInputStream().readNBytes(MAX_BODY_BYTES + 1);
            if (bytes.length > MAX_BODY_BYTES) {
                throw CatalogSuggestionService.problem(
                        HttpStatus.PAYLOAD_TOO_LARGE,
                        "PAYLOAD_TOO_LARGE",
                        "Nội dung yêu cầu vượt quá " + MAX_BODY_BYTES + " byte.");
            }
            if (bytes.length == 0) {
                if (!required) {
                    return Map.of();
                }
                throw CatalogSuggestionService.problem(
                        HttpStatus.BAD_REQUEST, "INVALID_PARAMETER", "Dữ liệu JSON không hợp lệ.");
            }
            if (contentType == null) {
                throw CatalogSuggestionService.problem(
                        HttpStatus.UNSUPPORTED_MEDIA_TYPE,
                        "UNSUPPORTED_MEDIA_TYPE",
                        "Content-Type phải là application/json.");
            }
            Map<String, Object> parsed = strictMapper.readValue(bytes, new TypeReference<Map<String, Object>>() {});
            if (parsed == null) {
                throw CatalogSuggestionService.problem(
                        HttpStatus.BAD_REQUEST, "INVALID_PARAMETER", "Dữ liệu JSON không hợp lệ.");
            }
            return parsed;
        } catch (IOException ex) {
            throw CatalogSuggestionService.problem(
                    HttpStatus.BAD_REQUEST, "INVALID_PARAMETER", "Dữ liệu JSON không hợp lệ.");
        }
    }

    private static boolean isJsonContentType(String rawContentType) {
        try {
            MediaType mediaType = MediaType.parseMediaType(rawContentType);
            String subtype = mediaType.getSubtype().toLowerCase(Locale.ROOT);
            return "application".equalsIgnoreCase(mediaType.getType())
                    && ("json".equals(subtype) || subtype.endsWith("+json"));
        } catch (InvalidMediaTypeException ex) {
            return false;
        }
    }
}
