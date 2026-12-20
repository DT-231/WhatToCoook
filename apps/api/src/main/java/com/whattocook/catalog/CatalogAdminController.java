package com.whattocook.catalog;

import static com.whattocook.common.validation.ValidationResult.INVALID_PARAMETER;
import static com.whattocook.common.validation.ValidationResult.LIMIT_EXCEEDED;
import static com.whattocook.common.validation.ValidationResult.TOO_LONG;

import com.fasterxml.jackson.annotation.JsonFormat;
import com.fasterxml.jackson.databind.annotation.JsonDeserialize;
import com.whattocook.catalog.CatalogController.Name;
import com.whattocook.common.ApiExceptionHandler.FieldError;
import com.whattocook.common.validation.StrictJson;
import java.net.URI;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.regex.Pattern;
import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.http.HttpHeaders;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.context.request.WebRequest;

@RestController
@RequestMapping("/api/admin")
@ConditionalOnWebApplication(type = ConditionalOnWebApplication.Type.SERVLET)
public class CatalogAdminController {

    private static final Pattern SIGNED_ASCII_INTEGER = Pattern.compile("^[+-]?\\d+$");

    public record CatalogAdminListResponse<T>(List<T> items, long total) {
        public CatalogAdminListResponse {
            items = items == null ? List.of() : List.copyOf(items);
        }
    }

    public record IngredientAdminDto(
            String id,
            Name name,
            List<String> aliases,
            boolean defaultAvailable,
            long recipeCount,
            long version,
            List<String> warnings) {
        public IngredientAdminDto {
            aliases = aliases == null ? List.of() : List.copyOf(aliases);
            warnings = warnings == null ? List.of() : List.copyOf(warnings);
        }
    }

    public record RefAdminDto(String id, Name name, long recipeCount, long version) {}

    public record LocalizedNameInput(
            @JsonDeserialize(using = StrictJson.StrictString.class) String vi,
            @JsonDeserialize(using = StrictJson.StrictString.class) String en) {}

    public record IngredientAdminRequest(
            @JsonDeserialize(using = StrictJson.StrictString.class) String id,
            LocalizedNameInput name,
            @JsonFormat(without = JsonFormat.Feature.ACCEPT_SINGLE_VALUE_AS_ARRAY)
            @JsonDeserialize(contentUsing = StrictJson.StrictString.class)
            List<String> aliases,
            @JsonDeserialize(using = StrictJson.StrictBoolean.class) Boolean defaultAvailable,
            @JsonDeserialize(using = StrictJson.StrictLong.class) Long version) {

        public IngredientAdminRequest {
            aliases = aliases == null ? null : Collections.unmodifiableList(new ArrayList<>(aliases));
        }
    }

    public record RefAdminRequest(
            @JsonDeserialize(using = StrictJson.StrictString.class) String id,
            LocalizedNameInput name,
            @JsonDeserialize(using = StrictJson.StrictLong.class) Long version) {}

    private record ListParams(String q, int page, int size) {}

    private final CatalogAdminService service;

    public CatalogAdminController(CatalogAdminService service) {
        this.service = service;
    }

    @GetMapping("/ingredients")
    public ResponseEntity<CatalogAdminListResponse<IngredientAdminDto>> listIngredients(WebRequest request) {
        ListParams p = parseListParams(request, CatalogValidator.MAX_INGREDIENT_NAME_LENGTH);
        return okNoStore(service.listIngredients(p.q(), p.page(), p.size()));
    }

    @GetMapping("/ingredients/{id}")
    public ResponseEntity<IngredientAdminDto> getIngredient(@PathVariable("id") String id) {
        return okNoStore(service.getIngredient(id));
    }

    @PostMapping("/ingredients")
    public ResponseEntity<IngredientAdminDto> createIngredient(
            @RequestBody IngredientAdminRequest body, Authentication authentication) {
        IngredientAdminDto created = service.createIngredient(actorName(authentication), body);
        return ResponseEntity.created(URI.create("/api/admin/ingredients/" + created.id()))
                .header(HttpHeaders.CACHE_CONTROL, CatalogAdminService.NO_STORE)
                .body(created);
    }

    @PutMapping("/ingredients/{id}")
    public ResponseEntity<IngredientAdminDto> updateIngredient(
            @PathVariable("id") String id,
            @RequestBody IngredientAdminRequest body,
            Authentication authentication) {
        return okNoStore(service.updateIngredient(actorName(authentication), id, body));
    }

    @DeleteMapping("/ingredients/{id}")
    public ResponseEntity<Void> deleteIngredient(
            @PathVariable("id") String id, Authentication authentication) {
        service.deleteIngredient(actorName(authentication), id);
        return ResponseEntity.noContent()
                .header(HttpHeaders.CACHE_CONTROL, CatalogAdminService.NO_STORE)
                .build();
    }

    @GetMapping("/units")
    public ResponseEntity<CatalogAdminListResponse<RefAdminDto>> listUnits(WebRequest request) {
        ListParams p = parseListParams(request, CatalogValidator.MAX_REF_NAME_LENGTH);
        return okNoStore(service.listUnits(p.q(), p.page(), p.size()));
    }

    @GetMapping("/units/{id}")
    public ResponseEntity<RefAdminDto> getUnit(@PathVariable("id") String id) {
        return okNoStore(service.getUnit(id));
    }

    @PostMapping("/units")
    public ResponseEntity<RefAdminDto> createUnit(
            @RequestBody RefAdminRequest body, Authentication authentication) {
        RefAdminDto created = service.createUnit(actorName(authentication), body);
        return ResponseEntity.created(URI.create("/api/admin/units/" + created.id()))
                .header(HttpHeaders.CACHE_CONTROL, CatalogAdminService.NO_STORE)
                .body(created);
    }

    @PutMapping("/units/{id}")
    public ResponseEntity<RefAdminDto> updateUnit(
            @PathVariable("id") String id,
            @RequestBody RefAdminRequest body,
            Authentication authentication) {
        return okNoStore(service.updateUnit(actorName(authentication), id, body));
    }

    @DeleteMapping("/units/{id}")
    public ResponseEntity<Void> deleteUnit(
            @PathVariable("id") String id, Authentication authentication) {
        service.deleteUnit(actorName(authentication), id);
        return ResponseEntity.noContent()
                .header(HttpHeaders.CACHE_CONTROL, CatalogAdminService.NO_STORE)
                .build();
    }

    @GetMapping("/cuisines")
    public ResponseEntity<CatalogAdminListResponse<RefAdminDto>> listCuisines(WebRequest request) {
        ListParams p = parseListParams(request, CatalogValidator.MAX_REF_NAME_LENGTH);
        return okNoStore(service.listCuisines(p.q(), p.page(), p.size()));
    }

    @GetMapping("/cuisines/{id}")
    public ResponseEntity<RefAdminDto> getCuisine(@PathVariable("id") String id) {
        return okNoStore(service.getCuisine(id));
    }

    @PostMapping("/cuisines")
    public ResponseEntity<RefAdminDto> createCuisine(
            @RequestBody RefAdminRequest body, Authentication authentication) {
        RefAdminDto created = service.createCuisine(actorName(authentication), body);
        return ResponseEntity.created(URI.create("/api/admin/cuisines/" + created.id()))
                .header(HttpHeaders.CACHE_CONTROL, CatalogAdminService.NO_STORE)
                .body(created);
    }

    @PutMapping("/cuisines/{id}")
    public ResponseEntity<RefAdminDto> updateCuisine(
            @PathVariable("id") String id,
            @RequestBody RefAdminRequest body,
            Authentication authentication) {
        return okNoStore(service.updateCuisine(actorName(authentication), id, body));
    }

    @DeleteMapping("/cuisines/{id}")
    public ResponseEntity<Void> deleteCuisine(
            @PathVariable("id") String id, Authentication authentication) {
        service.deleteCuisine(actorName(authentication), id);
        return ResponseEntity.noContent()
                .header(HttpHeaders.CACHE_CONTROL, CatalogAdminService.NO_STORE)
                .build();
    }

    private static <T> ResponseEntity<T> okNoStore(T body) {
        return ResponseEntity.ok()
                .header(HttpHeaders.CACHE_CONTROL, CatalogAdminService.NO_STORE)
                .body(body);
    }

    private static String actorName(Authentication authentication) {
        if (authentication == null || !NameNormalizer.hasText(authentication.getName())) {
            throw new IllegalStateException("Authenticated admin principal is required");
        }
        return authentication.getName();
    }

    private static ListParams parseListParams(WebRequest request, int maxQueryLength) {
        List<FieldError> errors = new ArrayList<>();
        String q = parseQueryFilter(request.getParameterValues("q"), maxQueryLength, errors);
        int page = parsePage(request.getParameterValues("page"), errors);
        int size = parseSize(request.getParameterValues("size"), errors);
        if (errors.stream().noneMatch(e -> "page".equals(e.field()) || "size".equals(e.field()))
                && (long) page * (long) size > Integer.MAX_VALUE) {
            errors.add(new FieldError(
                    "page", LIMIT_EXCEEDED, "page * size không được vượt quá " + Integer.MAX_VALUE));
        }
        if (!errors.isEmpty()) {
            throw CatalogAdminService.validationFailed(errors);
        }
        return new ListParams(q, page, size);
    }

    private static String parseQueryFilter(String[] values, int maxLength, List<FieldError> errors) {
        if (values == null || values.length == 0) {
            return null;
        }
        if (values.length > 1) {
            errors.add(new FieldError("q", INVALID_PARAMETER, "Tham số q chỉ được truyền một lần"));
            return null;
        }
        String raw = values[0];
        if (raw == null || raw.isEmpty()) {
            return null;
        }
        if (raw.codePointCount(0, raw.length()) > maxLength) {
            errors.add(new FieldError("q", TOO_LONG, "Từ khóa tìm kiếm vượt quá " + maxLength + " ký tự"));
            return null;
        }
        return NameNormalizer.hasText(raw) ? raw : null;
    }

    private static int parsePage(String[] values, List<FieldError> errors) {
        if (values == null || values.length == 0) {
            return 0;
        }
        if (values.length > 1) {
            errors.add(new FieldError("page", INVALID_PARAMETER, "Tham số page chỉ được truyền một lần"));
            return 0;
        }
        String raw = values[0];
        if (raw == null || !SIGNED_ASCII_INTEGER.matcher(raw).matches()) {
            errors.add(new FieldError("page", INVALID_PARAMETER, "page phải là số nguyên >= 0"));
            return 0;
        }
        try {
            int parsed = Integer.parseInt(raw);
            if (parsed < 0) {
                errors.add(new FieldError("page", INVALID_PARAMETER, "page phải là số nguyên >= 0"));
                return 0;
            }
            return parsed;
        } catch (NumberFormatException ex) {
            errors.add(new FieldError(
                    "page", raw.startsWith("-") ? INVALID_PARAMETER : LIMIT_EXCEEDED, "page không hợp lệ"));
            return 0;
        }
    }

    private static int parseSize(String[] values, List<FieldError> errors) {
        if (values == null || values.length == 0) {
            return CatalogAdminService.DEFAULT_LIST_SIZE;
        }
        if (values.length > 1) {
            errors.add(new FieldError("size", INVALID_PARAMETER, "Tham số size chỉ được truyền một lần"));
            return CatalogAdminService.DEFAULT_LIST_SIZE;
        }
        String raw = values[0];
        if (raw == null || !SIGNED_ASCII_INTEGER.matcher(raw).matches()) {
            errors.add(new FieldError("size", INVALID_PARAMETER, "size phải là số nguyên dương"));
            return CatalogAdminService.DEFAULT_LIST_SIZE;
        }
        try {
            int parsed = Integer.parseInt(raw);
            if (parsed <= 0) {
                errors.add(new FieldError("size", INVALID_PARAMETER, "size phải là số nguyên dương"));
                return CatalogAdminService.DEFAULT_LIST_SIZE;
            }
            if (parsed > CatalogAdminService.MAX_LIST_SIZE) {
                errors.add(new FieldError(
                        "size", LIMIT_EXCEEDED, "size không được vượt quá " + CatalogAdminService.MAX_LIST_SIZE));
                return CatalogAdminService.DEFAULT_LIST_SIZE;
            }
            return parsed;
        } catch (NumberFormatException ex) {
            errors.add(new FieldError(
                    "size",
                    raw.startsWith("-") ? INVALID_PARAMETER : LIMIT_EXCEEDED,
                    raw.startsWith("-")
                            ? "size phải là số nguyên dương"
                            : "size không được vượt quá " + CatalogAdminService.MAX_LIST_SIZE));
            return CatalogAdminService.DEFAULT_LIST_SIZE;
        }
    }
}
