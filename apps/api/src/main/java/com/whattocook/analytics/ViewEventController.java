package com.whattocook.analytics;

import static com.whattocook.common.validation.ValidationResult.INVALID_PARAMETER;
import static com.whattocook.common.validation.ValidationResult.REQUIRED;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.whattocook.analytics.ViewEventRateLimiter.RateLimitDecision;
import com.whattocook.auth.AdminAccountService;
import com.whattocook.auth.AdminPrincipal;
import com.whattocook.auth.AdminSessionValidationFilter;
import com.whattocook.auth.SecurityProblemDetailWriter;
import com.whattocook.common.ApiExceptionHandler.FieldError;
import com.whattocook.recipe.RecipePublicService;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpSession;
import java.io.IOException;
import java.io.InputStream;
import java.time.Clock;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.regex.Pattern;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ProblemDetail;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * Nhận sự kiện xem chi tiết công thức công khai (T20):
 * - Áp limiter 30/phút/phiên + 300/phút tổng trước khi kiểm validate/dedupe (mọi request tính vào trần tổng).
 * - Loại prefetch/bot đã biết và phiên admin tin cậy (kể cả khi client gửi giả mạo isAdmin=false).
 * - Không lưu/log IP, nguyên liệu bếp hay mã phiên; trả 204 cho mọi luồng hợp lệ để không lộ trạng thái draft/withdrawn.
 */
@RestController
@RequestMapping("/api/public/events")
@ConditionalOnWebApplication(type = ConditionalOnWebApplication.Type.SERVLET)
public class ViewEventController {

    static final int MAX_BODY_BYTES = 4096;
    static final String TOO_MANY_REQUESTS_DETAIL =
            "Quá nhiều yêu cầu ghi nhận lượt xem. Vui lòng thử lại sau.";
    private static final String NO_STORE = "no-store";
    private static final Pattern SESSION_ID_PATTERN = Pattern.compile("^[A-Za-z0-9_-]{8,64}$");
    private static final Pattern KNOWN_BOT_UA = Pattern.compile(
            "(googlebot|bingbot|baiduspider|yandex|duckduckbot|slurp|sogou|exabot|facebot|"
                    + "facebookexternalhit|ia_archiver|twitterbot|linkedinbot|whatsapp|telegrambot|"
                    + "discordbot|slackbot|applebot|semrushbot|ahrefsbot|mj12bot|dotbot|petalbot|"
                    + "pinterestbot|bingpreview|google-inspectiontool|googleother|adsbot-google|"
                    + "mediapartners-google|apis-google|crawler|spider|\\b[a-z0-9_-]*bot\\b)",
            Pattern.CASE_INSENSITIVE);

    private final ViewEventRateLimiter rateLimiter;
    private final ViewAnalyticsService analyticsService;
    private final ObjectMapper objectMapper;
    private final AdminAccountService adminAccountService;
    private final Duration sessionIdleTimeout;
    private final Duration sessionAbsoluteTimeout;
    private final Clock clock;

    @Autowired
    public ViewEventController(
            ViewEventRateLimiter rateLimiter,
            ViewAnalyticsService analyticsService,
            ObjectMapper objectMapper,
            AdminAccountService adminAccountService,
            @Value("${server.servlet.session.timeout:30m}") Duration sessionIdleTimeout,
            @Value("${whattocook.auth.session-absolute-timeout:8h}") Duration sessionAbsoluteTimeout,
            Clock clock) {
        this.rateLimiter = rateLimiter;
        this.analyticsService = analyticsService;
        this.objectMapper = objectMapper;
        this.adminAccountService = adminAccountService;
        this.sessionIdleTimeout = sessionIdleTimeout;
        this.sessionAbsoluteTimeout = sessionAbsoluteTimeout;
        this.clock = clock;
    }

    @PostMapping("/view")
    public ResponseEntity<?> recordView(HttpServletRequest request, Authentication authentication) {
        byte[] rawBody = readBoundedBody(request);
        JsonNode root = (rawBody != null && rawBody.length <= MAX_BODY_BYTES)
                ? parseJsonObject(objectMapper, rawBody)
                : null;

        String validSessionId = extractValidSessionId(root);
        // Filter chạy trước CsrfFilter đã tính limiter; chỉ kiểm dự phòng khi controller được gọi độc lập.
        if (!Boolean.TRUE.equals(request.getAttribute(ViewEventRateLimiterFilter.RATE_LIMIT_APPLIED_ATTR))) {
            RateLimitDecision limit = rateLimiter.tryAcquire(validSessionId);
            if (!limit.allowed()) {
                ProblemDetail pd = SecurityProblemDetailWriter.create(
                        request,
                        HttpStatus.TOO_MANY_REQUESTS,
                        "TOO_MANY_REQUESTS",
                        TOO_MANY_REQUESTS_DETAIL);
                return ResponseEntity.status(HttpStatus.TOO_MANY_REQUESTS)
                        .contentType(MediaType.APPLICATION_PROBLEM_JSON)
                        .header(HttpHeaders.CACHE_CONTROL, NO_STORE)
                        .header(HttpHeaders.RETRY_AFTER, Long.toString(limit.retryAfterSeconds()))
                        .body(pd);
            }
        }

        List<FieldError> errors = new ArrayList<>();
        if (rawBody == null || rawBody.length > MAX_BODY_BYTES) {
            errors.add(new FieldError("body", INVALID_PARAMETER, "Nội dung yêu cầu vượt quá giới hạn hoặc không đọc được"));
        } else if (root == null) {
            errors.add(new FieldError("body", INVALID_PARAMETER, "Payload JSON không hợp lệ"));
        }

        String recipeId = extractStrictText(root, "recipeId");
        if (root != null) {
            if (recipeId == null) {
                errors.add(new FieldError("recipeId", REQUIRED, "recipeId là bắt buộc và phải là chuỗi"));
            } else if (!RecipePublicService.isLookupCandidate(recipeId)) {
                errors.add(new FieldError("recipeId", INVALID_PARAMETER, "recipeId không hợp lệ"));
            }
            if (validSessionId == null) {
                errors.add(new FieldError(
                        "sessionId",
                        root.has("sessionId") ? INVALID_PARAMETER : REQUIRED,
                        "sessionId phải là chuỗi 8–64 ký tự [A-Za-z0-9_-]"));
            }
        }

        if (!errors.isEmpty()) {
            ProblemDetail pd = ProblemDetail.forStatusAndDetail(HttpStatus.BAD_REQUEST, "Dữ liệu không hợp lệ");
            pd.setProperty("code", "VALIDATION_FAILED");
            pd.setProperty("errors", List.copyOf(errors));
            return ResponseEntity.badRequest()
                    .contentType(MediaType.APPLICATION_PROBLEM_JSON)
                    .header(HttpHeaders.CACHE_CONTROL, NO_STORE)
                    .body(pd);
        }

        if (isPrefetchOrBot(request)) {
            return ResponseEntity.noContent().header(HttpHeaders.CACHE_CONTROL, NO_STORE).build();
        }

        if (isAuthenticatedAdmin(request, authentication)) {
            return ResponseEntity.noContent().header(HttpHeaders.CACHE_CONTROL, NO_STORE).build();
        }

        analyticsService.recordPublicView(recipeId, validSessionId);
        return ResponseEntity.noContent().header(HttpHeaders.CACHE_CONTROL, NO_STORE).build();
    }

    static boolean isValidSessionId(String value) {
        return value != null && SESSION_ID_PATTERN.matcher(value).matches();
    }

    static byte[] readBoundedBody(HttpServletRequest request) {
        try (InputStream in = request.getInputStream()) {
            return in.readNBytes(MAX_BODY_BYTES + 1);
        } catch (IOException ex) {
            return null;
        }
    }

    static JsonNode parseJsonObject(ObjectMapper mapper, byte[] rawBody) {
        if (rawBody == null || rawBody.length == 0) {
            return null;
        }
        try {
            JsonNode tree = mapper.readTree(rawBody);
            return tree != null && tree.isObject() ? tree : null;
        } catch (IOException ex) {
            return null;
        }
    }

    private static String extractStrictText(JsonNode root, String field) {
        if (root == null) {
            return null;
        }
        JsonNode node = root.get(field);
        return node != null && node.isTextual() ? node.textValue() : null;
    }

    static String extractValidSessionId(JsonNode root) {
        String candidate = extractStrictText(root, "sessionId");
        return isValidSessionId(candidate) ? candidate : null;
    }

    private static boolean isPrefetchOrBot(HttpServletRequest request) {
        if (isPrefetchHeader(request.getHeader("Purpose"))
                || isPrefetchHeader(request.getHeader("Sec-Purpose"))
                || isPrefetchHeader(request.getHeader("X-Moz"))
                || "1".equals(request.getHeader("Next-Router-Prefetch"))
                || "1".equals(request.getHeader("X-Nextjs-Data"))) {
            return true;
        }
        String ua = request.getHeader(HttpHeaders.USER_AGENT);
        return ua != null && KNOWN_BOT_UA.matcher(ua).find();
    }

    private static boolean isPrefetchHeader(String header) {
        return header != null && header.toLowerCase(Locale.ROOT).contains("prefetch");
    }

    private boolean isAuthenticatedAdmin(HttpServletRequest request, Authentication authentication) {
        if (authentication == null || !authentication.isAuthenticated()) {
            return false;
        }
        boolean hasAdminRole = authentication.getAuthorities().stream()
                .anyMatch(a -> "ROLE_ADMIN".equals(a.getAuthority()));
        if (!hasAdminRole) {
            return false;
        }
        if (authentication.getPrincipal() instanceof AdminPrincipal) {
            HttpSession session = request.getSession(false);
            if (session == null) {
                return false;
            }
            if (adminAccountService == null) {
                return false;
            }
            String failure = AdminSessionValidationFilter.validateActiveSessionFailureReason(
                    authentication,
                    session,
                    adminAccountService,
                    sessionIdleTimeout,
                    sessionAbsoluteTimeout,
                    clock.instant());
            return failure == null;
        }
        return true;
    }
}
