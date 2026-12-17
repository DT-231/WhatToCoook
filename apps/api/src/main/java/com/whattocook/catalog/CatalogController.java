package com.whattocook.catalog;

import static com.whattocook.common.validation.ValidationResult.LIMIT_EXCEEDED;
import static com.whattocook.common.validation.ValidationResult.REQUIRED;
import static com.whattocook.common.validation.ValidationResult.TOO_LONG;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.whattocook.common.ApiExceptionHandler.FieldError;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.List;
import java.util.regex.Pattern;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.http.ResponseEntity;
import org.springframework.web.ErrorResponseException;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.context.request.WebRequest;

@RestController
@RequestMapping("/api/public")
public class CatalogController {

    public record Name(String vi, String en) {}

    public record IngredientDto(String id, Name name, List<String> aliases, boolean defaultAvailable) {}

    public record RefDto(String id, Name name) {}

    public record CatalogDto(List<IngredientDto> ingredients, List<RefDto> units, List<RefDto> cuisines) {}

    public record IngredientSearchDto(String id, Name name, String matchedBy, String matchedText) {}

    private static final Pattern SIGNED_ASCII_INTEGER = Pattern.compile("^[+-]?\\d+$");
    private static final String INVALID_LIMIT = "INVALID_LIMIT";
    private static final String INVALID_PARAMETER = "INVALID_PARAMETER";

    private final CatalogService catalogService;
    private final ObjectMapper objectMapper;
    private final String catalogCacheControl;
    private final int defaultSearchLimit;
    private final int maxSearchLimit;
    private final int maxQueryLength;

    public CatalogController(
            CatalogService catalogService,
            ObjectMapper objectMapper,
            @Value("${whattocook.catalog.cache-max-age-seconds:300}") long cacheMaxAgeSeconds,
            @Value("${whattocook.catalog.search.default-limit:10}") int defaultSearchLimit,
            @Value("${whattocook.catalog.search.max-limit:20}") int maxSearchLimit,
            @Value("${whattocook.catalog.search.max-query-length:100}") int maxQueryLength) {
        if (cacheMaxAgeSeconds < 0
                || defaultSearchLimit <= 0
                || maxSearchLimit < defaultSearchLimit
                || maxQueryLength <= 0) {
            throw new IllegalArgumentException("Invalid whattocook.catalog configuration");
        }
        this.catalogService = catalogService;
        this.objectMapper = objectMapper;
        this.catalogCacheControl = "public, max-age=" + cacheMaxAgeSeconds;
        this.defaultSearchLimit = defaultSearchLimit;
        this.maxSearchLimit = maxSearchLimit;
        this.maxQueryLength = maxQueryLength;
    }

    @GetMapping("/catalog")
    public ResponseEntity<CatalogDto> getCatalog() {
        CatalogDto catalog = catalogService.getPublicCatalog();
        return ResponseEntity.ok()
                .header(HttpHeaders.CACHE_CONTROL, catalogCacheControl)
                .eTag(computeEtag(catalog))
                .body(catalog);
    }

    @GetMapping("/ingredients/search")
    public List<IngredientSearchDto> searchIngredients(WebRequest request) {
        List<FieldError> errors = new ArrayList<>();

        String[] qValues = request.getParameterValues("q");
        String normalizedQuery = null;
        if (qValues == null || qValues.length == 0) {
            errors.add(new FieldError("q", REQUIRED, "Thiếu tham số tìm kiếm q"));
        } else if (qValues.length > 1) {
            errors.add(new FieldError("q", INVALID_PARAMETER, "Tham số q chỉ được truyền một lần"));
        } else {
            String rawQ = qValues[0];
            if (!NameNormalizer.hasText(rawQ)) {
                errors.add(new FieldError("q", REQUIRED, "Từ khóa tìm kiếm không được để trống"));
            } else if (rawQ.codePointCount(0, rawQ.length()) > maxQueryLength) {
                errors.add(new FieldError(
                        "q", TOO_LONG, "Từ khóa tìm kiếm vượt quá " + maxQueryLength + " ký tự"));
            } else {
                normalizedQuery = NameNormalizer.normalize(rawQ);
            }
        }

        int limit = defaultSearchLimit;
        String[] limitValues = request.getParameterValues("limit");
        if (limitValues != null && limitValues.length > 0) {
            if (limitValues.length > 1) {
                errors.add(new FieldError("limit", INVALID_PARAMETER, "Tham số limit chỉ được truyền một lần"));
            } else {
                String rawLimit = limitValues[0];
                if (rawLimit == null || !SIGNED_ASCII_INTEGER.matcher(rawLimit).matches()) {
                    errors.add(new FieldError("limit", INVALID_LIMIT, "limit phải là số nguyên dương"));
                } else {
                    try {
                        int parsed = Integer.parseInt(rawLimit);
                        if (parsed <= 0) {
                            errors.add(new FieldError("limit", INVALID_LIMIT, "limit phải là số nguyên dương"));
                        } else if (parsed > maxSearchLimit) {
                            errors.add(new FieldError(
                                    "limit", LIMIT_EXCEEDED, "limit không được vượt quá " + maxSearchLimit));
                        } else {
                            limit = parsed;
                        }
                    } catch (NumberFormatException ex) {
                        String code = rawLimit.startsWith("-") ? INVALID_LIMIT : LIMIT_EXCEEDED;
                        String message = rawLimit.startsWith("-")
                                ? "limit phải là số nguyên dương"
                                : "limit không được vượt quá " + maxSearchLimit;
                        errors.add(new FieldError("limit", code, message));
                    }
                }
            }
        }

        if (!errors.isEmpty()) {
            ProblemDetail pd = ProblemDetail.forStatusAndDetail(HttpStatus.BAD_REQUEST, "Dữ liệu không hợp lệ");
            pd.setProperty("code", "VALIDATION_FAILED");
            pd.setProperty("errors", List.copyOf(errors));
            throw new ErrorResponseException(HttpStatus.BAD_REQUEST, pd, null);
        }

        return catalogService.searchIngredients(normalizedQuery, limit);
    }

    private String computeEtag(CatalogDto catalog) {
        try {
            byte[] payload = objectMapper.writeValueAsBytes(catalog);
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(payload);
            return "\"" + HexFormat.of().formatHex(digest) + "\"";
        } catch (JsonProcessingException | NoSuchAlgorithmException ex) {
            throw new IllegalStateException("Failed to compute catalog ETag", ex);
        }
    }
}
