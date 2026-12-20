package com.whattocook.review;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.SerializationFeature;
import com.whattocook.audit.AuditController;
import com.whattocook.audit.AuditLog;
import com.whattocook.audit.AuditLogRepository;
import com.whattocook.audit.AuditQueryService;
import com.whattocook.audit.AuditService;
import com.whattocook.catalog.CatalogRepositories.UnitRepository;
import com.whattocook.common.ApiExceptionHandler;
import com.whattocook.recipe.RecipeAdminRepository;
import com.whattocook.recipe.RecipeAdminRepository.AdminRecipeSummaryRow;
import com.whattocook.recipe.RecipeAdminService;
import com.whattocook.recipe.RecipeValidator;
import jakarta.persistence.EntityManager;
import java.lang.reflect.Proxy;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.Pageable;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.converter.json.Jackson2ObjectMapperBuilder;
import org.springframework.http.converter.json.MappingJackson2HttpMessageConverter;
import org.springframework.security.authentication.TestingAuthenticationToken;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

class ReviewAndAuditControllerTest {

    private record AuditCall(
            String actor, String action, String targetType, Instant from, Instant to, Pageable pageable) {}

    private static final class StubState {
        final List<List<Object>> queueCalls = new ArrayList<>();
        final List<AuditCall> auditCalls = new ArrayList<>();
        List<AdminRecipeSummaryRow> queueRows = List.of();
        List<AuditLog> auditRows = List.of();

        RecipeAdminRepository recipeRepo() {
            return (RecipeAdminRepository) Proxy.newProxyInstance(
                    RecipeAdminRepository.class.getClassLoader(),
                    new Class<?>[] {RecipeAdminRepository.class},
                    (proxy, method, args) -> {
                        if (method.getDeclaringClass() == Object.class) {
                            return switch (method.getName()) {
                                case "toString" -> "StubRecipeAdminRepository";
                                case "hashCode" -> System.identityHashCode(proxy);
                                case "equals" -> proxy == args[0];
                                default -> throw new UnsupportedOperationException(method.getName());
                            };
                        }
                        if ("findAdminRecipesPage".equals(method.getName())) {
                            queueCalls.add(Arrays.asList(args));
                            return new PageImpl<>(queueRows, (Pageable) args[3], queueRows.size());
                        }
                        throw new UnsupportedOperationException("Unexpected: " + method.getName());
                    });
        }

        UnitRepository unitRepo() {
            return (UnitRepository) Proxy.newProxyInstance(
                    UnitRepository.class.getClassLoader(),
                    new Class<?>[] {UnitRepository.class},
                    (proxy, method, args) -> List.of());
        }

        AuditLogRepository auditRepo() {
            return (AuditLogRepository) Proxy.newProxyInstance(
                    AuditLogRepository.class.getClassLoader(),
                    new Class<?>[] {AuditLogRepository.class},
                    (proxy, method, args) -> {
                        if (method.getDeclaringClass() == Object.class) {
                            return switch (method.getName()) {
                                case "toString" -> "StubAuditLogRepository";
                                case "hashCode" -> System.identityHashCode(proxy);
                                case "equals" -> proxy == args[0];
                                default -> throw new UnsupportedOperationException(method.getName());
                            };
                        }
                        if ("findFilteredPage".equals(method.getName())) {
                            auditCalls.add(new AuditCall(
                                    (String) args[0],
                                    (String) args[1],
                                    (String) args[2],
                                    (Instant) args[3],
                                    (Instant) args[4],
                                    (Pageable) args[5]));
                            return new PageImpl<>(auditRows, (Pageable) args[5], auditRows.size());
                        }
                        throw new UnsupportedOperationException("Unexpected: " + method.getName());
                    });
        }

        EntityManager entityManager() {
            return (EntityManager) Proxy.newProxyInstance(
                    EntityManager.class.getClassLoader(),
                    new Class<?>[] {EntityManager.class},
                    (proxy, method, args) -> {
                        throw new UnsupportedOperationException("Unexpected EM call: " + method.getName());
                    });
        }
    }

    private StubState stub;
    private MockMvc mvc;
    private TestingAuthenticationToken adminAuth;

    @BeforeEach
    void setUp() {
        ObjectMapper objectMapper = Jackson2ObjectMapperBuilder.json()
                .featuresToDisable(SerializationFeature.WRITE_DATES_AS_TIMESTAMPS)
                .build();
        stub = new StubState();
        EntityManager em = stub.entityManager();
        RecipeAdminService recipeAdminService = new RecipeAdminService(
                stub.recipeRepo(),
                stub.unitRepo(),
                new RecipeValidator(),
                new AuditService(em),
                em,
                objectMapper,
                Clock.fixed(Instant.parse("2026-12-20T10:00:00Z"), ZoneOffset.UTC));
        AuditQueryService auditQueryService = new AuditQueryService(stub.auditRepo(), objectMapper);

        mvc = MockMvcBuilders.standaloneSetup(
                        new ReviewController(recipeAdminService), new AuditController(auditQueryService))
                .setControllerAdvice(new ApiExceptionHandler())
                .setMessageConverters(new MappingJackson2HttpMessageConverter(objectMapper))
                .build();
        adminAuth = new TestingAuthenticationToken("admin", "N/A", "ROLE_ADMIN");
    }

    @Test
    void reviewQueueAlwaysFiltersPendingReviewAndEnforcesPaginationBounds() throws Exception {
        mvc.perform(get("/api/admin/review-queue")
                        .param("page", "-1")
                        .param("size", "101")
                        .param("q", "x".repeat(201)))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"))
                .andExpect(jsonPath("$.errors.length()").value(3));

        mvc.perform(get("/api/admin/review-queue").param("page", "107374183").param("size", "20"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].code").value("LIMIT_EXCEEDED"));

        assertThat(stub.queueCalls).isEmpty();

        stub.queueRows = List.of(new AdminRecipeSummaryRow() {
            @Override public String getId() { return "pho-bo"; }
            @Override public String getTitle() { return "Phở bò"; }
            @Override public String getStatus() { return "pending_review"; }
            @Override public String getCuisineId() { return "vietnamese"; }
            @Override public String getCuisineNameVi() { return "Việt"; }
            @Override public String getCuisineNameEn() { return "Vietnamese"; }
            @Override public Instant getUpdatedAt() { return Instant.parse("2026-12-20T09:00:00Z"); }
            @Override public Long getVersion() { return 1L; }
        });

        mvc.perform(get("/api/admin/review-queue").param("cuisineId", "vietnamese").param("q", "Phở"))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.total").value(1))
                .andExpect(jsonPath("$.items[0].id").value("pho-bo"))
                .andExpect(jsonPath("$.items[0].status").value("pending_review"));

        assertThat(stub.queueCalls).hasSize(1);
        assertThat(stub.queueCalls.get(0).get(0)).isEqualTo("pending_review");
        assertThat(stub.queueCalls.get(0).get(1)).isEqualTo("vietnamese");
        assertThat(stub.queueCalls.get(0).get(2)).isEqualTo("%phở%");
    }

    @Test
    void decisionEndpointValidatesDecisionStrictVersionAndMandatoryRejectReasonBeforeTouchingDb()
            throws Exception {
        // Reject without reason or whitespace-only reason (including ECMA NBSP/ideographic space) -> 400 REQUIRED
        for (String body : List.of(
                "{\"decision\":\"reject\",\"version\":1}",
                "{\"decision\":\"reject\",\"reason\":\"\",\"version\":1}",
                "{\"decision\":\"reject\",\"reason\":\"   \\u00A0\\u3000  \",\"version\":1}")) {
            mvc.perform(post("/api/admin/recipes/pho-bo/decision")
                            .principal(adminAuth)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(body))
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"))
                    .andExpect(jsonPath("$.errors[?(@.field=='reason')].code").value("REQUIRED"));
        }

        // Invalid decision / missing version / >1000 reason -> 400
        mvc.perform(post("/api/admin/recipes/pho-bo/decision")
                        .principal(adminAuth)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"decision\":\"publish\",\"reason\":\"" + "a".repeat(1001) + "\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"))
                .andExpect(jsonPath("$.errors[?(@.field=='decision')].code").value("INVALID_PARAMETER"))
                .andExpect(jsonPath("$.errors[?(@.field=='version')].code").value("REQUIRED"))
                .andExpect(jsonPath("$.errors[?(@.field=='reason')].code").value("TOO_LONG"));

        // Non-strict JSON types -> 400 BAD_REQUEST
        mvc.perform(post("/api/admin/recipes/pho-bo/decision")
                        .principal(adminAuth)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"decision\":\"approve\",\"version\":\"1\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("BAD_REQUEST"));

        assertThat(stub.queueCalls).isEmpty();
    }

    @Test
    void auditEndpointValidatesFiltersDateBoundsPaginationRedactsSensitiveFieldsAndRejectsDelete()
            throws Exception {
        mvc.perform(get("/api/admin/audit")
                        .param("actor", "a".repeat(101))
                        .param("from", "2026-12-21")
                        .param("to", "2026-12-20")
                        .param("size", "101"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"))
                .andExpect(jsonPath("$.errors[?(@.field=='actor')].code").value("TOO_LONG"))
                .andExpect(jsonPath("$.errors[?(@.field=='from')].code").value("INVALID_PARAMETER"))
                .andExpect(jsonPath("$.errors[?(@.field=='size')].code").value("LIMIT_EXCEEDED"));

        mvc.perform(get("/api/admin/audit").param("from", "not-a-date"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("from"));

        mvc.perform(get("/api/admin/audit").param("page", "107374183").param("size", "20"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].code").value("LIMIT_EXCEEDED"));

        assertThat(stub.auditCalls).isEmpty();

        stub.auditRows = List.of(
                new AuditLog(
                        "admin",
                        "RECIPE_REJECT",
                        "recipe",
                        "pho-bo",
                        """
                        {
                          "before": {"status": "pending_review", "version": 1, "passwordHash": "secret-hash", "clientIp": "10.0.0.1"},
                          "after": {"status": "rejected", "version": 2, "token": "tok-123", "kitchen": ["egg"]},
                          "reason": "Thiếu định lượng muối"
                        }
                        """),
                new AuditLog(
                        "system:bootstrap-reset",
                        "ADMIN_PASSWORD_RESET",
                        "admin_user",
                        "admin",
                        "{\"event\":\"ADMIN_PASSWORD_RESET\",\"targetUsername\":\"admin\",\"source\":\"startup:ADMIN_PASSWORD_RESET_ENABLED\"}"),
                new AuditLog("import", "IMPORT_CREATE", "recipe", "R001", "status=draft"));

        String body = mvc.perform(get("/api/admin/audit")
                        .param("actor", "admin")
                        .param("action", "RECIPE_REJECT")
                        .param("targetType", "recipe")
                        .param("from", "2026-12-20")
                        .param("to", "2026-12-20"))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.total").value(3))
                .andExpect(jsonPath("$.items[0].reason").value("Thiếu định lượng muối"))
                .andExpect(jsonPath("$.items[0].before.status").value("pending_review"))
                .andExpect(jsonPath("$.items[0].after.status").value("rejected"))
                .andExpect(jsonPath("$.items[0].before.passwordHash").doesNotExist())
                .andExpect(jsonPath("$.items[0].before.clientIp").doesNotExist())
                .andExpect(jsonPath("$.items[0].after.token").doesNotExist())
                .andExpect(jsonPath("$.items[0].after.kitchen").doesNotExist())
                .andExpect(jsonPath("$.items[1].summary").value("ADMIN_PASSWORD_RESET"))
                .andExpect(jsonPath("$.items[2].summary").value("status=draft"))
                .andReturn()
                .getResponse()
                .getContentAsString();

        assertThat(body).doesNotContain("secret-hash", "10.0.0.1", "tok-123");
        assertThat(stub.auditCalls).hasSize(1);
        assertThat(stub.auditCalls.get(0).from()).isEqualTo(Instant.parse("2026-12-19T17:00:00Z"));
        assertThat(stub.auditCalls.get(0).to()).isEqualTo(Instant.parse("2026-12-20T16:59:59.999999Z"));

        // No delete endpoint exists on audit
        mvc.perform(delete("/api/admin/audit")).andExpect(status().isMethodNotAllowed());
        mvc.perform(delete("/api/admin/audit/1")).andExpect(status().isNotFound());
    }
}
