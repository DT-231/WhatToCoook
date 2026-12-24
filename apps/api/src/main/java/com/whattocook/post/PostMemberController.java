package com.whattocook.post;

import com.fasterxml.jackson.annotation.JsonFormat;
import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.annotation.JsonDeserialize;
import com.whattocook.common.AdminQuerySupport;
import com.whattocook.common.ApiExceptionHandler.FieldError;
import com.whattocook.common.validation.StrictJson;
import com.whattocook.common.validation.ValidationResult;
import com.whattocook.member.MemberPrincipal;
import com.whattocook.recipe.RecipePublicController.RecipeDetailDto;
import jakarta.servlet.http.HttpServletRequest;
import java.io.IOException;
import java.io.InputStream;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Objects;
import java.util.regex.Pattern;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ProblemDetail;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.security.core.Authentication;
import org.springframework.web.ErrorResponseException;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** Endpoint bài đăng cộng đồng cho thành viên đã đăng nhập (/api/member/posts, T32). */
@RestController
@RequestMapping("/api/member/posts")
@ConditionalOnWebApplication(type = ConditionalOnWebApplication.Type.SERVLET)
public class PostMemberController {

    public static final int DEFAULT_MAX_REQUEST_BODY_BYTES = 262_144;
    private static final URI MEMBER_POSTS_INSTANCE = URI.create("/api/member/posts");
    private static final Pattern POSITIVE_INTEGER = Pattern.compile("^\\d+$");

    @JsonIgnoreProperties(ignoreUnknown = false)
    public record PostSourceInput(
            @JsonDeserialize(using = StrictJson.StrictString.class) String title,
            @JsonDeserialize(using = StrictJson.StrictString.class) String url,
            @JsonDeserialize(using = StrictJson.StrictLocalDate.class) LocalDate accessedOn) {}

    @JsonIgnoreProperties(ignoreUnknown = false)
    public record PostIngredientLineInput(
            @JsonDeserialize(using = StrictJson.StrictString.class) String ingredientId,
            @JsonDeserialize(using = StrictJson.StrictString.class) String amountText,
            @JsonDeserialize(using = StrictJson.StrictString.class) String unitId,
            @JsonDeserialize(using = StrictJson.StrictString.class) String role,
            @JsonDeserialize(using = StrictJson.StrictBoolean.class) Boolean optional) {}

    @JsonIgnoreProperties(ignoreUnknown = false)
    public record PostRecipeInput(
            @JsonDeserialize(using = StrictJson.StrictString.class) String title,
            @JsonDeserialize(using = StrictJson.StrictString.class) String language,
            @JsonDeserialize(using = StrictJson.StrictString.class) String cuisineId,
            @JsonDeserialize(using = StrictJson.StrictInteger.class) Integer servings,
            PostSourceInput source,
            @JsonFormat(without = JsonFormat.Feature.ACCEPT_SINGLE_VALUE_AS_ARRAY)
            List<PostIngredientLineInput> ingredients,
            @JsonFormat(without = JsonFormat.Feature.ACCEPT_SINGLE_VALUE_AS_ARRAY)
            @JsonDeserialize(contentUsing = StrictJson.StrictString.class)
            List<String> steps) {

        public PostRecipeInput {
            ingredients = ingredients == null ? null : Collections.unmodifiableList(new ArrayList<>(ingredients));
            steps = steps == null ? null : Collections.unmodifiableList(new ArrayList<>(steps));
        }
    }

    @JsonIgnoreProperties(ignoreUnknown = false)
    public record PostVideoInput(
            @JsonDeserialize(using = StrictJson.StrictString.class) String url) {}

    @JsonIgnoreProperties(ignoreUnknown = false)
    public record CreatePostRequest(
            @JsonDeserialize(using = StrictJson.StrictString.class) String body,
            @JsonDeserialize(using = StrictJson.StrictString.class) String visibility,
            PostRecipeInput recipe,
            PostVideoInput video) {}

    @JsonIgnoreProperties(ignoreUnknown = false)
    public record UpdatePostRequest(
            @JsonDeserialize(using = StrictJson.StrictString.class) String body,
            @JsonDeserialize(using = StrictJson.StrictString.class) String visibility,
            PostRecipeInput recipe,
            @JsonDeserialize(using = StrictJson.StrictBoolean.class) Boolean removeRecipe,
            PostVideoInput video,
            @JsonDeserialize(using = StrictJson.StrictBoolean.class) Boolean removeVideo,
            @JsonDeserialize(using = StrictJson.StrictLong.class) Long version) {}

    @JsonIgnoreProperties(ignoreUnknown = false)
    public record DeletePostRequest(
            @JsonDeserialize(using = StrictJson.StrictLong.class) Long version) {}

    public record MemberPostDto(
            long id,
            boolean isAuthor,
            String authorDisplayName,
            String body,
            String visibility,
            String status,
            String hiddenNotice,
            RecipeDetailDto recipe,
            PostVideoDto video,
            Long version,
            Instant createdAt,
            Instant updatedAt) {}

    public record MemberPostListResponse(
            List<MemberPostDto> items,
            String nextCursor,
            boolean hasMore) {
        public MemberPostListResponse {
            items = items == null ? List.of() : List.copyOf(items);
        }
    }

    private final PostService postService;
    private final ObjectMapper strictObjectMapper;
    private final int maxRequestBodyBytes;

    @Autowired
    public PostMemberController(
            PostService postService,
            ObjectMapper objectMapper,
            @Value("${whattocook.post.max-request-body-bytes:262144}") int maxRequestBodyBytes) {
        if (maxRequestBodyBytes <= 0 || maxRequestBodyBytes == Integer.MAX_VALUE) {
            throw new IllegalArgumentException("whattocook.post.max-request-body-bytes phải trong khoảng (0, Integer.MAX_VALUE)");
        }
        this.postService = postService;
        this.strictObjectMapper = objectMapper.copy().enable(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES);
        this.maxRequestBodyBytes = maxRequestBodyBytes;
    }

    @PostMapping
    public ResponseEntity<MemberPostDto> createPost(
            HttpServletRequest request, Authentication authentication) {
        long memberId = requireMemberId(authentication);
        CreatePostRequest body = parseStrictJson(readBoundedBody(request), CreatePostRequest.class);
        MemberPostDto created = postService.createPost(memberId, body);
        return ResponseEntity.created(URI.create("/api/member/posts/" + created.id()))
                .header(HttpHeaders.CACHE_CONTROL, AdminQuerySupport.NO_STORE)
                .body(created);
    }

    @GetMapping
    public ResponseEntity<MemberPostListResponse> listMyPosts(
            HttpServletRequest request, Authentication authentication) {
        long memberId = requireMemberId(authentication);
        List<FieldError> errors = new ArrayList<>();

        parseMineFlag(request.getParameterValues("mine"), errors);
        String cursor = parseSingleString(request.getParameterValues("cursor"), "cursor", errors);
        Integer size = parseOptionalSize(request.getParameterValues("size"), errors);
        if (!errors.isEmpty()) {
            throw PostService.validationFailed(errors);
        }

        return ResponseEntity.ok()
                .header(HttpHeaders.CACHE_CONTROL, AdminQuerySupport.NO_STORE)
                .body(postService.listMyPosts(memberId, cursor, size));
    }

    @GetMapping("/{id}")
    public ResponseEntity<MemberPostDto> getPost(
            @PathVariable("id") String rawId, Authentication authentication) {
        long memberId = requireMemberId(authentication);
        long postId = parsePositivePostIdOrNotFound(rawId);
        return ResponseEntity.ok()
                .header(HttpHeaders.CACHE_CONTROL, AdminQuerySupport.NO_STORE)
                .body(postService.getMemberPost(memberId, postId));
    }

    @PutMapping("/{id}")
    public ResponseEntity<MemberPostDto> updatePost(
            @PathVariable("id") String rawId,
            HttpServletRequest request,
            Authentication authentication) {
        long memberId = requireMemberId(authentication);
        long postId = parsePositivePostIdOrNotFound(rawId);
        UpdatePostRequest body = parseStrictJson(readBoundedBody(request), UpdatePostRequest.class);
        return ResponseEntity.ok()
                .header(HttpHeaders.CACHE_CONTROL, AdminQuerySupport.NO_STORE)
                .body(postService.updatePost(memberId, postId, body));
    }

    @DeleteMapping("/{id}")
    public ResponseEntity<Void> deletePost(
            @PathVariable("id") String rawId,
            HttpServletRequest request,
            Authentication authentication) {
        long memberId = requireMemberId(authentication);
        long postId = parsePositivePostIdOrNotFound(rawId);
        byte[] rawBytes = readBoundedBody(request);
        DeletePostRequest body = isBlankUtf8(rawBytes)
                ? null
                : parseStrictJson(rawBytes, DeletePostRequest.class);
        Long version = resolveDeleteVersion(body, request.getParameterValues("version"));
        postService.deletePost(memberId, postId, version);
        return ResponseEntity.noContent()
                .header(HttpHeaders.CACHE_CONTROL, AdminQuerySupport.NO_STORE)
                .build();
    }

    private byte[] readBoundedBody(HttpServletRequest request) {
        long contentLength = request.getContentLengthLong();
        if (contentLength > maxRequestBodyBytes) {
            throw payloadTooLarge(maxRequestBodyBytes);
        }
        try (InputStream in = request.getInputStream()) {
            byte[] bytes = in.readNBytes(maxRequestBodyBytes + 1);
            if (bytes.length > maxRequestBodyBytes) {
                throw payloadTooLarge(maxRequestBodyBytes);
            }
            return bytes;
        } catch (IOException ex) {
            throw badJsonRequest();
        }
    }

    private <T> T parseStrictJson(byte[] rawBytes, Class<T> targetClass) {
        if (rawBytes == null || rawBytes.length == 0) {
            throw badJsonRequest();
        }
        try {
            return strictObjectMapper.readValue(rawBytes, targetClass);
        } catch (IOException ex) {
            throw badJsonRequest();
        }
    }

    private static boolean isBlankUtf8(byte[] rawBytes) {
        if (rawBytes == null || rawBytes.length == 0) {
            return true;
        }
        return new String(rawBytes, StandardCharsets.UTF_8).isBlank();
    }

    private static ErrorResponseException payloadTooLarge(int maxBytes) {
        ProblemDetail pd = ProblemDetail.forStatusAndDetail(
                HttpStatus.PAYLOAD_TOO_LARGE,
                "Nội dung yêu cầu vượt quá giới hạn " + maxBytes + " byte.");
        pd.setInstance(MEMBER_POSTS_INSTANCE);
        pd.setProperty("code", "PAYLOAD_TOO_LARGE");
        ErrorResponseException ex = new ErrorResponseException(HttpStatus.PAYLOAD_TOO_LARGE, pd, null);
        ex.getHeaders().set(HttpHeaders.CACHE_CONTROL, AdminQuerySupport.NO_STORE);
        return ex;
    }

    private static ErrorResponseException badJsonRequest() {
        ProblemDetail pd = ProblemDetail.forStatusAndDetail(HttpStatus.BAD_REQUEST, "Dữ liệu JSON không hợp lệ.");
        pd.setInstance(MEMBER_POSTS_INSTANCE);
        pd.setProperty("code", "BAD_REQUEST");
        ErrorResponseException ex = new ErrorResponseException(HttpStatus.BAD_REQUEST, pd, null);
        ex.getHeaders().set(HttpHeaders.CACHE_CONTROL, AdminQuerySupport.NO_STORE);
        return ex;
    }

    @ExceptionHandler(HttpMessageNotReadableException.class)
    ResponseEntity<ProblemDetail> handleUnreadableJson(HttpServletRequest request) {
        ProblemDetail pd = ProblemDetail.forStatusAndDetail(HttpStatus.BAD_REQUEST, "Dữ liệu JSON không hợp lệ.");
        pd.setInstance(MEMBER_POSTS_INSTANCE);
        pd.setProperty("code", "BAD_REQUEST");
        return ResponseEntity.badRequest()
                .contentType(MediaType.APPLICATION_PROBLEM_JSON)
                .header(HttpHeaders.CACHE_CONTROL, AdminQuerySupport.NO_STORE)
                .body(pd);
    }

    private static long requireMemberId(Authentication authentication) {
        if (authentication == null || !(authentication.getPrincipal() instanceof MemberPrincipal principal)) {
            throw new IllegalStateException("Authenticated member principal is required");
        }
        return principal.getMemberId();
    }

    private static long parsePositivePostIdOrNotFound(String rawId) {
        Long id = parsePositiveLongOrNull(rawId);
        if (id == null) {
            throw postNotFound();
        }
        return id;
    }

    static Long parsePositiveLongOrNull(String rawId) {
        if (rawId == null || !POSITIVE_INTEGER.matcher(rawId).matches()) {
            return null;
        }
        try {
            long value = Long.parseLong(rawId);
            return value > 0 ? value : null;
        } catch (NumberFormatException ex) {
            return null;
        }
    }

    private static void parseMineFlag(String[] values, List<FieldError> errors) {
        if (values == null || values.length == 0) {
            return;
        }
        if (values.length > 1) {
            errors.add(new FieldError("mine", ValidationResult.INVALID_PARAMETER, "Tham số mine chỉ được truyền một lần"));
            return;
        }
        if (!"true".equals(values[0])) {
            errors.add(new FieldError("mine", ValidationResult.INVALID_PARAMETER, "Hiện chỉ hỗ trợ mine=true"));
        }
    }

    private static String parseSingleString(String[] values, String field, List<FieldError> errors) {
        if (values == null || values.length == 0) {
            return null;
        }
        if (values.length > 1) {
            errors.add(new FieldError(field, ValidationResult.INVALID_PARAMETER, "Tham số " + field + " chỉ được truyền một lần"));
            return null;
        }
        return values[0];
    }

    private static Integer parseOptionalSize(String[] values, List<FieldError> errors) {
        if (values == null || values.length == 0) {
            return null;
        }
        if (values.length > 1) {
            errors.add(new FieldError("size", ValidationResult.INVALID_PARAMETER, "Tham số size chỉ được truyền một lần"));
            return null;
        }
        String raw = values[0];
        if (raw == null || raw.isEmpty()) {
            return null;
        }
        if (!Pattern.matches("^[+-]?\\d+$", raw)) {
            errors.add(new FieldError("size", ValidationResult.INVALID_PARAMETER, "size phải là số nguyên dương"));
            return null;
        }
        try {
            int parsed = Integer.parseInt(raw);
            if (parsed <= 0) {
                errors.add(new FieldError("size", ValidationResult.INVALID_PARAMETER, "size phải là số nguyên dương"));
                return null;
            }
            return parsed;
        } catch (NumberFormatException ex) {
            errors.add(new FieldError(
                    "size",
                    raw.startsWith("-") ? ValidationResult.INVALID_PARAMETER : ValidationResult.LIMIT_EXCEEDED,
                    "size không hợp lệ"));
            return null;
        }
    }

    private static Long resolveDeleteVersion(DeletePostRequest body, String[] queryVersions) {
        Long queryVersion = null;
        if (queryVersions != null && queryVersions.length > 0) {
            if (queryVersions.length > 1) {
                throw PostService.validationFailed(List.of(
                        new FieldError("version", ValidationResult.INVALID_PARAMETER, "Tham số version chỉ được truyền một lần")));
            }
            String raw = queryVersions[0];
            if (raw != null && !raw.isEmpty()) {
                if (!Pattern.matches("^[+-]?\\d+$", raw)) {
                    throw PostService.validationFailed(List.of(
                            new FieldError("version", ValidationResult.INVALID_PARAMETER, "version phải là số nguyên >= 0")));
                }
                try {
                    queryVersion = Long.parseLong(raw);
                } catch (NumberFormatException ex) {
                    throw PostService.validationFailed(List.of(
                            new FieldError("version", ValidationResult.INVALID_PARAMETER, "version không hợp lệ")));
                }
            }
        }
        Long bodyVersion = body != null ? body.version() : null;
        if (bodyVersion != null && queryVersion != null && !Objects.equals(bodyVersion, queryVersion)) {
            throw PostService.validationFailed(List.of(
                    new FieldError("version", ValidationResult.INVALID_PARAMETER, "version giữa body và query không khớp")));
        }
        return bodyVersion != null ? bodyVersion : queryVersion;
    }

    static ErrorResponseException postNotFound() {
        ProblemDetail pd = ProblemDetail.forStatusAndDetail(HttpStatus.NOT_FOUND, "Nội dung không còn khả dụng.");
        pd.setInstance(MEMBER_POSTS_INSTANCE);
        pd.setProperty("code", "NOT_FOUND");
        ErrorResponseException ex = new ErrorResponseException(HttpStatus.NOT_FOUND, pd, null);
        ex.getHeaders().set(HttpHeaders.CACHE_CONTROL, AdminQuerySupport.NO_STORE);
        return ex;
    }
}
