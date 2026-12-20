package com.whattocook.recipe;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.user;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.whattocook.AbstractPostgresIT;
import jakarta.servlet.http.Cookie;
import java.lang.reflect.Proxy;
import java.sql.Connection;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Consumer;
import javax.sql.DataSource;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.BeansException;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.config.BeanDefinition;
import org.springframework.beans.factory.config.BeanPostProcessor;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.context.annotation.Role;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;

@AutoConfigureMockMvc
@Import(RecipeAdminControllerIT.SqlHookConfig.class)
class RecipeAdminControllerIT extends AbstractPostgresIT {

    static final class SqlHook {
        private final List<String> statements = new CopyOnWriteArrayList<>();
        private final AtomicReference<Consumer<String>> beforePrepare = new AtomicReference<>();

        void clear() {
            statements.clear();
        }

        void setBeforePrepare(Consumer<String> hook) {
            beforePrepare.set(hook);
        }

        void clearBeforePrepare() {
            beforePrepare.set(null);
        }

        void record(String sql) {
            if (sql != null) {
                String trimmed = sql.trim();
                statements.add(trimmed);
                Consumer<String> hook = beforePrepare.get();
                if (hook != null) {
                    hook.accept(trimmed);
                }
            }
        }

        List<String> statements() {
            return List.copyOf(statements);
        }
    }

    @TestConfiguration
    static class SqlHookConfig {
        @Bean
        @Role(BeanDefinition.ROLE_INFRASTRUCTURE)
        static SqlHook recipeAdminSqlHook() {
            return new SqlHook();
        }

        @Bean
        static BeanPostProcessor recipeAdminDataSourcePostProcessor(SqlHook recipeAdminSqlHook) {
            return new BeanPostProcessor() {
                @Override
                public Object postProcessAfterInitialization(Object bean, String beanName) throws BeansException {
                    if (!(bean instanceof DataSource delegate)) {
                        return bean;
                    }
                    return Proxy.newProxyInstance(
                            DataSource.class.getClassLoader(),
                            new Class<?>[] {DataSource.class},
                            (proxy, method, args) -> {
                                Object result = method.invoke(delegate, args);
                                if ("getConnection".equals(method.getName()) && result instanceof Connection conn) {
                                    return wrapConnection(conn, recipeAdminSqlHook);
                                }
                                return result;
                            });
                }

                private static Connection wrapConnection(Connection conn, SqlHook hook) {
                    return (Connection) Proxy.newProxyInstance(
                            Connection.class.getClassLoader(),
                            new Class<?>[] {Connection.class},
                            (proxy, method, args) -> {
                                String name = method.getName();
                                if (("prepareStatement".equals(name) || "prepareCall".equals(name))
                                        && args != null
                                        && args.length > 0
                                        && args[0] instanceof String sql) {
                                    hook.record(sql);
                                }
                                return method.invoke(conn, args);
                            });
                }
            };
        }
    }

    @Autowired MockMvc mvc;
    @Autowired JdbcTemplate jdbc;
    @Autowired ObjectMapper objectMapper;
    @Autowired SqlHook sqlHook;

    @BeforeEach
    void setUp() {
        sqlHook.clearBeforePrepare();
        sqlHook.clear();
        cleanRecipeTables();
        seedCatalog();
    }

    @AfterEach
    void tearDown() {
        sqlHook.clearBeforePrepare();
        cleanRecipeTables();
    }

    private void cleanRecipeTables() {
        jdbc.execute(
                "TRUNCATE TABLE audit_log, recipe_step, recipe_ingredient, recipe, ingredient_alias, ingredient, unit, cuisine RESTART IDENTITY CASCADE");
    }

    private void seedCatalog() {
        jdbc.update(
                """
                INSERT INTO cuisine (id, name_vi, name_en) VALUES
                    ('vietnamese', 'Việt', 'Vietnamese'),
                    ('korean', 'Hàn', 'Korean')
                """);
        jdbc.update(
                """
                INSERT INTO unit (id, name_vi, name_en) VALUES
                    ('g', 'gam', 'g'),
                    ('piece', 'quả', 'piece'),
                    ('tbsp', 'muỗng canh', 'tbsp')
                """);
        jdbc.update(
                """
                INSERT INTO ingredient (id, name_vi, name_en, default_available) VALUES
                    ('salt', 'Muối', 'Salt', TRUE),
                    ('sugar', 'Đường', 'Sugar', TRUE),
                    ('fish-sauce', 'Nước mắm', 'Fish sauce', TRUE),
                    ('cooking-oil', 'Dầu ăn', 'Cooking oil', TRUE),
                    ('tomato', 'Cà chua', 'Tomato', FALSE),
                    ('egg', 'Trứng', 'Egg', FALSE),
                    ('scallion', 'Hành lá', 'Scallion', FALSE),
                    ('beef', 'Thịt bò', 'Beef', FALSE)
                """);
    }

    private Cookie fetchCsrfCookie() throws Exception {
        MvcResult res = mvc.perform(get("/api/auth/csrf"))
                .andExpect(status().isOk())
                .andReturn();
        Cookie cookie = res.getResponse().getCookie("XSRF-TOKEN");
        assertThat(cookie).isNotNull();
        return cookie;
    }

    private MockHttpSession loginAsAdmin() throws Exception {
        Cookie csrf = fetchCsrfCookie();
        MvcResult res = mvc.perform(post("/api/auth/login")
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(
                                Map.of("username", "admin", "password", DEFAULT_IT_LOGIN_VALUE))))
                .andExpect(status().isOk())
                .andReturn();
        return (MockHttpSession) res.getRequest().getSession(false);
    }

    private static String validCreateBody(String id, String title, List<String> reviewNotes) {
        String notesJson = reviewNotes.stream()
                .map(n -> "\"" + n + "\"")
                .reduce((a, b) -> a + "," + b)
                .orElse("");
        return """
                {
                  "id": "%s",
                  "title": "%s",
                  "language": "vi",
                  "cuisineId": "vietnamese",
                  "servings": 2,
                  "source": {
                    "title": "Sổ tay bếp",
                    "url": "https://example.com/recipes/%s",
                    "accessedOn": "2026-12-18"
                  },
                  "reviewNotes": [%s],
                  "ingredients": [
                    { "ingredientId": "tomato", "amountText": "2", "unitId": "piece", "role": "main", "optional": false },
                    { "ingredientId": "egg", "amountText": "3", "unitId": "piece", "role": "main", "optional": false },
                    { "ingredientId": "scallion", "amountText": "Vừa đủ", "unitId": null, "role": "secondary", "optional": true }
                  ],
                  "steps": [
                    "Sơ chế cà chua và hành lá.",
                    "Đánh trứng và nấu canh."
                  ]
                }
                """.formatted(id, title, id, notesJson);
    }

    @Test
    void enforcesSecurityMatrix401And403AndCsrfAcrossAllSixAdminRecipeEndpoints() throws Exception {
        // Seed one recipe so GET /{id} and /preview are tested against an existing target too
        MockHttpSession adminSession = loginAsAdmin();
        Cookie adminCsrf = fetchCsrfCookie();
        mvc.perform(post("/api/admin/recipes")
                        .session(adminSession)
                        .cookie(adminCsrf)
                        .header("X-XSRF-TOKEN", adminCsrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(validCreateBody("sec-check-soup", "Canh kiểm quyền", List.of())))
                .andExpect(status().isCreated());

        // 1. Anonymous -> 401 across all admin recipe/review/audit endpoints + security headers + no CORS
        Cookie anonCsrf = fetchCsrfCookie();
        for (var req : List.of(
                get("/api/admin/recipes"),
                get("/api/admin/recipes/sec-check-soup"),
                get("/api/admin/recipes/sec-check-soup/preview"),
                get("/api/admin/review-queue"),
                get("/api/admin/audit"),
                post("/api/admin/recipes")
                        .cookie(anonCsrf)
                        .header("X-XSRF-TOKEN", anonCsrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{}"),
                put("/api/admin/recipes/sec-check-soup")
                        .cookie(anonCsrf)
                        .header("X-XSRF-TOKEN", anonCsrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{}"),
                post("/api/admin/recipes/sec-check-soup/status")
                        .cookie(anonCsrf)
                        .header("X-XSRF-TOKEN", anonCsrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{}"),
                post("/api/admin/recipes/sec-check-soup/decision")
                        .cookie(anonCsrf)
                        .header("X-XSRF-TOKEN", anonCsrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{}"))) {
            mvc.perform(req.header(HttpHeaders.ORIGIN, "https://evil.example"))
                    .andExpect(status().isUnauthorized())
                    .andExpect(header().string("X-Content-Type-Options", "nosniff"))
                    .andExpect(header().string("X-Frame-Options", "DENY"))
                    .andExpect(header().doesNotExist(HttpHeaders.ACCESS_CONTROL_ALLOW_ORIGIN))
                    .andExpect(jsonPath("$.code").value("UNAUTHORIZED"));
        }

        // 2. Non-admin (ROLE_USER) with valid CSRF -> 403 across all admin recipe/review/audit endpoints
        Cookie userCsrf = fetchCsrfCookie();
        for (var req : List.of(
                get("/api/admin/recipes"),
                get("/api/admin/recipes/sec-check-soup"),
                get("/api/admin/recipes/sec-check-soup/preview"),
                get("/api/admin/review-queue"),
                get("/api/admin/audit"),
                post("/api/admin/recipes")
                        .cookie(userCsrf)
                        .header("X-XSRF-TOKEN", userCsrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{}"),
                put("/api/admin/recipes/sec-check-soup")
                        .cookie(userCsrf)
                        .header("X-XSRF-TOKEN", userCsrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{}"),
                post("/api/admin/recipes/sec-check-soup/status")
                        .cookie(userCsrf)
                        .header("X-XSRF-TOKEN", userCsrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{}"),
                post("/api/admin/recipes/sec-check-soup/decision")
                        .cookie(userCsrf)
                        .header("X-XSRF-TOKEN", userCsrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{}"))) {
            mvc.perform(req.with(user("member").roles("USER")))
                    .andExpect(status().isForbidden())
                    .andExpect(jsonPath("$.code").value("FORBIDDEN"));
        }

        // 3. Admin session missing CSRF on all write endpoints -> 403 FORBIDDEN
        for (var req : List.of(
                post("/api/admin/recipes")
                        .session(adminSession)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(validCreateBody("no-csrf-recipe", "No CSRF", List.of())),
                put("/api/admin/recipes/sec-check-soup")
                        .session(adminSession)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"version\":0}"),
                post("/api/admin/recipes/sec-check-soup/status")
                        .session(adminSession)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"to\":\"pending_review\",\"version\":0}"),
                post("/api/admin/recipes/sec-check-soup/decision")
                        .session(adminSession)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"decision\":\"approve\",\"version\":0}"))) {
            mvc.perform(req)
                    .andExpect(status().isForbidden())
                    .andExpect(jsonPath("$.code").value("FORBIDDEN"));
        }

        // 4. Audit delete is never available
        int auditsBeforeDelete = jdbc.queryForObject("SELECT COUNT(*) FROM audit_log", Integer.class);
        mvc.perform(delete("/api/admin/audit")
                        .session(adminSession)
                        .cookie(adminCsrf)
                        .header("X-XSRF-TOKEN", adminCsrf.getValue()))
                .andExpect(status().isMethodNotAllowed());
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM audit_log", Integer.class))
                .isEqualTo(auditsBeforeDelete);
    }

    @Test
    void createValidatesAggregatedErrorsForcesDraftRejectsDuplicateIdAndWritesSingleAudit() throws Exception {
        MockHttpSession session = loginAsAdmin();
        Cookie csrf = fetchCsrfCookie();

        // 1. Multi-error payload -> 400 VALIDATION_FAILED with >=3 path errors, DB & audit untouched
        String invalidPayload = """
                {
                  "id": "invalid-slug-ok",
                  "title": "",
                  "language": "vi",
                  "cuisineId": "missing-cuisine",
                  "servings": 0,
                  "source": {
                    "title": "Nguồn",
                    "url": "http://not-https.example",
                    "accessedOn": null
                  },
                  "reviewNotes": [],
                  "ingredients": [
                    { "ingredientId": "tomato", "amountText": "0", "unitId": "piece", "role": "main", "optional": false }
                  ],
                  "steps": ["Bước 1"]
                }
                """;
        mvc.perform(post("/api/admin/recipes")
                        .session(session)
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(invalidPayload))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"))
                .andExpect(jsonPath("$.errors.length()").value(5))
                .andExpect(jsonPath("$.errors[?(@.field=='title')].code").value("REQUIRED"))
                .andExpect(jsonPath("$.errors[?(@.field=='cuisineId')].code").value("UNKNOWN_CUISINE"))
                .andExpect(jsonPath("$.errors[?(@.field=='servings')].code").value("INVALID_SERVINGS"))
                .andExpect(jsonPath("$.errors[?(@.field=='source.url')].code").value("INVALID_SOURCE_URL"))
                .andExpect(jsonPath("$.errors[?(@.field=='ingredients[0].amountText')].code").value("INVALID_QUANTITY"));

        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM recipe", Integer.class)).isZero();
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM audit_log", Integer.class)).isZero();

        // 2. Even if status=approved is passed in POST body, create ALWAYS stores draft + 1 audit row
        String createWithAttemptedStatus = """
                {
                  "id": "canh-ca-chua",
                  "title": "Canh cà chua trứng",
                  "language": "vi",
                  "cuisineId": "vietnamese",
                  "servings": 2,
                  "status": "approved",
                  "source": {
                    "title": "Sổ tay bếp",
                    "url": "https://example.com/canh-ca-chua",
                    "accessedOn": "2026-12-18"
                  },
                  "reviewNotes": ["Chờ duyệt"],
                  "ingredients": [
                    { "ingredientId": "tomato", "amountText": "2", "unitId": "piece", "role": "main", "optional": false }
                  ],
                  "steps": ["Nấu canh."]
                }
                """;
        mvc.perform(post("/api/admin/recipes")
                        .session(session)
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(createWithAttemptedStatus))
                .andExpect(status().isCreated())
                .andExpect(header().string(HttpHeaders.LOCATION, "/api/admin/recipes/canh-ca-chua"))
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.id").value("canh-ca-chua"))
                .andExpect(jsonPath("$.status").value("draft"))
                .andExpect(jsonPath("$.version").value(0))
                .andExpect(jsonPath("$.reviewNotes[0]").value("Chờ duyệt"));

        assertThat(jdbc.queryForObject(
                "SELECT COUNT(*) FROM audit_log WHERE target_type = 'recipe' AND target_id = 'canh-ca-chua' AND action = 'RECIPE_CREATE'",
                Integer.class)).isEqualTo(1);

        // 3. Duplicate ID -> 409 DUPLICATE_ID, no second audit row
        mvc.perform(post("/api/admin/recipes")
                        .session(session)
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(validCreateBody("canh-ca-chua", "Trùng ID", List.of())))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("DUPLICATE_ID"));

        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM audit_log", Integer.class)).isEqualTo(1);

        // 4. Simultaneous duplicate POST pairs -> each pair yields exactly 201 + 409 DUPLICATE_ID, 1 recipe, 1 create audit
        for (int pair = 0; pair < 5; pair++) {
            String slug = "dup-race-" + pair;
            String body = validCreateBody(slug, "Trùng đồng thời " + pair, List.of());
            CountDownLatch ready = new CountDownLatch(2);
            CountDownLatch go = new CountDownLatch(1);
            ExecutorService pool = Executors.newFixedThreadPool(2);
            try {
                Future<MvcResult> f1 = pool.submit(() -> {
                    ready.countDown();
                    go.await(5, TimeUnit.SECONDS);
                    return mvc.perform(post("/api/admin/recipes")
                                    .session(session)
                                    .cookie(csrf)
                                    .header("X-XSRF-TOKEN", csrf.getValue())
                                    .contentType(MediaType.APPLICATION_JSON)
                                    .content(body))
                            .andReturn();
                });
                Future<MvcResult> f2 = pool.submit(() -> {
                    ready.countDown();
                    go.await(5, TimeUnit.SECONDS);
                    return mvc.perform(post("/api/admin/recipes")
                                    .session(session)
                                    .cookie(csrf)
                                    .header("X-XSRF-TOKEN", csrf.getValue())
                                    .contentType(MediaType.APPLICATION_JSON)
                                    .content(body))
                            .andReturn();
                });
                assertThat(ready.await(5, TimeUnit.SECONDS)).isTrue();
                go.countDown();

                MvcResult r1 = f1.get(10, TimeUnit.SECONDS);
                MvcResult r2 = f2.get(10, TimeUnit.SECONDS);
                assertThat(List.of(r1.getResponse().getStatus(), r2.getResponse().getStatus()))
                        .containsExactlyInAnyOrder(201, 409);

                MvcResult conflict = r1.getResponse().getStatus() == 409 ? r1 : r2;
                assertThat(objectMapper.readTree(conflict.getResponse().getContentAsString())
                                .get("code")
                                .asText())
                        .isEqualTo("DUPLICATE_ID");
            } finally {
                pool.shutdownNow();
            }

            assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM recipe WHERE id = ?", Integer.class, slug))
                    .isEqualTo(1);
            assertThat(jdbc.queryForObject(
                            "SELECT COUNT(*) FROM audit_log WHERE target_id = ? AND action = 'RECIPE_CREATE'",
                            Integer.class,
                            slug))
                    .isEqualTo(1);
        }
    }

    @Test
    void publishWithdrawRestoreBaselineAndImmediatePublicExposureIntegration() throws Exception {
        MockHttpSession session = loginAsAdmin();
        Cookie csrf = fetchCsrfCookie();

        // Create draft WITH unresolved reviewNote
        mvc.perform(post("/api/admin/recipes")
                        .session(session)
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(validCreateBody("canh-trung", "Canh trứng cà chua", List.of("Cần kiểm tra lại"))))
                .andExpect(status().isCreated());

        // Preview works on draft and returns EXACT public DTO (no status, reviewNotes, version)
        MvcResult previewDraft = mvc.perform(get("/api/admin/recipes/canh-trung/preview").session(session))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.id").value("canh-trung"))
                .andExpect(jsonPath("$.status").doesNotExist())
                .andExpect(jsonPath("$.reviewNotes").doesNotExist())
                .andExpect(jsonPath("$.version").doesNotExist())
                .andReturn();
        assertThat(previewDraft.getResponse().getContentAsString()).doesNotContain("Cần kiểm tra lại");

        // Draft cannot bypass review queue via /status -> approved (409 INVALID_TRANSITION), no audit added
        int auditsBeforeDraftApprove = jdbc.queryForObject("SELECT COUNT(*) FROM audit_log", Integer.class);
        mvc.perform(post("/api/admin/recipes/canh-trung/status")
                        .session(session)
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"to\":\"approved\",\"version\":0}"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("INVALID_TRANSITION"));
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM audit_log", Integer.class))
                .isEqualTo(auditsBeforeDraftApprove);

        // Draft cannot be decided before submission (409 INVALID_TRANSITION)
        mvc.perform(post("/api/admin/recipes/canh-trung/decision")
                        .session(session)
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"decision\":\"approve\",\"version\":0}"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("INVALID_TRANSITION"));

        // Submit draft -> pending_review (version 0 -> 1); still hidden from public, appears in review-queue
        mvc.perform(post("/api/admin/recipes/canh-trung/status")
                        .session(session)
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"to\":\"pending_review\",\"version\":0}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("pending_review"))
                .andExpect(jsonPath("$.version").value(1));

        mvc.perform(get("/api/admin/review-queue").session(session))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.total").value(1))
                .andExpect(jsonPath("$.items[0].id").value("canh-trung"))
                .andExpect(jsonPath("$.items[0].status").value("pending_review"));
        mvc.perform(get("/api/public/recipes/canh-trung")).andExpect(status().isNotFound());

        // Approve pending_review FAILS while reviewNotes remain non-empty (400 UNRESOLVED_REVIEW), status/audit stay
        int auditsBeforeUnresolvedApprove = jdbc.queryForObject("SELECT COUNT(*) FROM audit_log", Integer.class);
        mvc.perform(post("/api/admin/recipes/canh-trung/decision")
                        .session(session)
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"decision\":\"approve\",\"version\":1}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"))
                .andExpect(jsonPath("$.errors[0].field").value("reviewNotes"))
                .andExpect(jsonPath("$.errors[0].code").value("UNRESOLVED_REVIEW"));
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM audit_log", Integer.class))
                .isEqualTo(auditsBeforeUnresolvedApprove);

        // Reject without reason or whitespace-only reason is rejected (400 REQUIRED), status stays pending_review
        mvc.perform(post("/api/admin/recipes/canh-trung/decision")
                        .session(session)
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"decision\":\"reject\",\"reason\":\"   \",\"version\":1}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"))
                .andExpect(jsonPath("$.errors[0].field").value("reason"))
                .andExpect(jsonPath("$.errors[0].code").value("REQUIRED"));
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM audit_log", Integer.class))
                .isEqualTo(auditsBeforeUnresolvedApprove);

        // Valid reject with reason -> rejected (version 1 -> 2), leaves review-queue, public stays 404
        mvc.perform(post("/api/admin/recipes/canh-trung/decision")
                        .session(session)
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"decision\":\"reject\",\"reason\":\"Còn ghi chú kiểm tra\",\"version\":1}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("rejected"))
                .andExpect(jsonPath("$.version").value(2));
        mvc.perform(get("/api/admin/review-queue").session(session))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.total").value(0));
        mvc.perform(get("/api/public/recipes/canh-trung")).andExpect(status().isNotFound());

        // Decision on rejected recipe or invalid rejected -> approved/pending_review transitions are rejected
        int auditsBeforeRejected = jdbc.queryForObject("SELECT COUNT(*) FROM audit_log", Integer.class);
        mvc.perform(post("/api/admin/recipes/canh-trung/decision")
                        .session(session)
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"decision\":\"approve\",\"version\":2}"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("INVALID_TRANSITION"));
        mvc.perform(post("/api/admin/recipes/canh-trung/status")
                        .session(session)
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"to\":\"pending_review\",\"version\":2}"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("INVALID_TRANSITION"));
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM audit_log", Integer.class))
                .isEqualTo(auditsBeforeRejected);

        // Reopen rejected -> draft (version 2 -> 3)
        mvc.perform(post("/api/admin/recipes/canh-trung/status")
                        .session(session)
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"to\":\"draft\",\"version\":2}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("draft"))
                .andExpect(jsonPath("$.version").value(3));

        // Clear reviewNotes via PUT (version 3 -> 4) and verify ingredient/step row replacement & updatedAt change
        String createdAtStr = jdbc.queryForObject(
                "SELECT updated_at::text FROM recipe WHERE id = 'canh-trung'", String.class);
        mvc.perform(put("/api/admin/recipes/canh-trung")
                        .session(session)
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "title": "Canh trứng cà chua",
                                  "language": "vi",
                                  "cuisineId": "vietnamese",
                                  "servings": 2,
                                  "source": {
                                    "title": "Sổ tay bếp",
                                    "url": "https://example.com/recipes/canh-trung",
                                    "accessedOn": "2026-12-18"
                                  },
                                  "reviewNotes": [],
                                  "ingredients": [
                                    { "ingredientId": "egg", "amountText": "4", "unitId": "piece", "role": "main", "optional": false },
                                    { "ingredientId": "tomato", "amountText": "2", "unitId": "piece", "role": "main", "optional": false }
                                  ],
                                  "steps": ["Đánh trứng và nấu canh."],
                                  "version": 3
                                }
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("draft"))
                .andExpect(jsonPath("$.version").value(4))
                .andExpect(jsonPath("$.ingredients.length()").value(2))
                .andExpect(jsonPath("$.ingredients[0].ingredient.id").value("egg"))
                .andExpect(jsonPath("$.steps.length()").value(1));

        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM recipe_ingredient WHERE recipe_id = 'canh-trung'", Integer.class))
                .isEqualTo(2);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM recipe_step WHERE recipe_id = 'canh-trung'", Integer.class))
                .isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT updated_at::text FROM recipe WHERE id = 'canh-trung'", String.class))
                .isNotEqualTo(createdAtStr);
        String updateAuditDetail = jdbc.queryForObject(
                "SELECT detail FROM audit_log WHERE target_id = 'canh-trung' AND action = 'RECIPE_UPDATE'",
                String.class);
        JsonNode auditNode = objectMapper.readTree(updateAuditDetail);
        assertThat(auditNode.has("before")).isTrue();
        assertThat(auditNode.has("after")).isTrue();
        assertThat(auditNode.get("after").get("version").asLong()).isEqualTo(4L);

        // Invalid transition draft -> withdrawn is rejected (409 INVALID_TRANSITION), no audit added
        int auditsBeforeInvalid = jdbc.queryForObject("SELECT COUNT(*) FROM audit_log", Integer.class);
        mvc.perform(post("/api/admin/recipes/canh-trung/status")
                        .session(session)
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"to\":\"withdrawn\",\"version\":4}"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("INVALID_TRANSITION"));
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM audit_log", Integer.class)).isEqualTo(auditsBeforeInvalid);

        // Invalid enum -> 400 VALIDATION_FAILED, no audit
        mvc.perform(post("/api/admin/recipes/canh-trung/status")
                        .session(session)
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"to\":\"bogus_status\",\"version\":4}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"))
                .andExpect(jsonPath("$.errors[0].field").value("to"))
                .andExpect(jsonPath("$.errors[0].code").value("INVALID_STATUS"));
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM audit_log", Integer.class)).isEqualTo(auditsBeforeInvalid);

        // Submit draft -> pending_review (version 4 -> 5), then approve via /decision (version 5 -> 6)
        mvc.perform(post("/api/admin/recipes/canh-trung/status")
                        .session(session)
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"to\":\"pending_review\",\"version\":4}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("pending_review"))
                .andExpect(jsonPath("$.version").value(5));
        mvc.perform(post("/api/admin/recipes/canh-trung/decision")
                        .session(session)
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"decision\":\"approve\",\"version\":5}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("approved"))
                .andExpect(jsonPath("$.version").value(6));

        // Decision on approved recipe is rejected (409 INVALID_TRANSITION)
        mvc.perform(post("/api/admin/recipes/canh-trung/decision")
                        .session(session)
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"decision\":\"reject\",\"reason\":\"Thử lại\",\"version\":6}"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("INVALID_TRANSITION"));

        // Public detail, ids, and matching immediately expose the approved recipe
        mvc.perform(get("/api/public/recipes/canh-trung"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.id").value("canh-trung"));
        mvc.perform(get("/api/public/recipes/ids"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].id").value("canh-trung"));
        String matchAfterPublish = mvc.perform(post("/api/public/recipes/match")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"available\":[\"tomato\",\"egg\"]}"))
                .andExpect(status().isOk())
                .andReturn()
                .getResponse()
                .getContentAsString();
        assertThat(matchAfterPublish).contains("canh-trung");

        // Approved edits save directly as approved under PO default (version 6 -> 7)
        mvc.perform(put("/api/admin/recipes/canh-trung")
                        .session(session)
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(addVersion(validCreateBody("canh-trung", "Canh trứng đặc biệt", List.of()), 6)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("approved"))
                .andExpect(jsonPath("$.title").value("Canh trứng đặc biệt"))
                .andExpect(jsonPath("$.version").value(7));

        // Approved edit with unresolved reviewNotes MUST fail publish-level validation (400 UNRESOLVED_REVIEW)
        mvc.perform(put("/api/admin/recipes/canh-trung")
                        .session(session)
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(addVersion(
                                validCreateBody("canh-trung", "Canh trứng đặc biệt", List.of("Còn ghi chú")), 7)))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"))
                .andExpect(jsonPath("$.errors[0].field").value("reviewNotes"))
                .andExpect(jsonPath("$.errors[0].code").value("UNRESOLVED_REVIEW"));

        // Nonexistent ID on detail/preview/put/status/decision returns 404 NOT_FOUND
        mvc.perform(get("/api/admin/recipes/does-not-exist").session(session)).andExpect(status().isNotFound());
        mvc.perform(get("/api/admin/recipes/does-not-exist/preview").session(session)).andExpect(status().isNotFound());

        // Withdraw approved -> withdrawn (version 7 -> 8) with optional reason
        mvc.perform(post("/api/admin/recipes/canh-trung/status")
                        .session(session)
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"to\":\"withdrawn\",\"version\":7,\"reason\":\"Rà lại định lượng\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("withdrawn"))
                .andExpect(jsonPath("$.version").value(8));

        // Public endpoints immediately hide withdrawn recipe (404 + absent from ids + absent from match)
        mvc.perform(get("/api/public/recipes/canh-trung")).andExpect(status().isNotFound());
        assertThat(mvc.perform(get("/api/public/recipes/ids"))
                        .andExpect(status().isOk())
                        .andReturn()
                        .getResponse()
                        .getContentAsString())
                .doesNotContain("canh-trung");
        assertThat(mvc.perform(post("/api/public/recipes/match")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"available\":[\"tomato\",\"egg\"]}"))
                        .andExpect(status().isOk())
                        .andReturn()
                        .getResponse()
                        .getContentAsString())
                .doesNotContain("canh-trung");

        // Preview STILL works on withdrawn recipe and never exposes status/reviewNotes/version
        mvc.perform(get("/api/admin/recipes/canh-trung/preview").session(session))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.id").value("canh-trung"))
                .andExpect(jsonPath("$.status").doesNotExist())
                .andExpect(jsonPath("$.reviewNotes").doesNotExist())
                .andExpect(jsonPath("$.version").doesNotExist());

        // Direct withdrawn -> approved (via /status or /decision) MUST be rejected without mutating status or audit
        int auditsBeforeWithdrawnApprove = jdbc.queryForObject("SELECT COUNT(*) FROM audit_log", Integer.class);
        mvc.perform(post("/api/admin/recipes/canh-trung/status")
                        .session(session)
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"to\":\"approved\",\"version\":8}"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("INVALID_TRANSITION"));
        mvc.perform(post("/api/admin/recipes/canh-trung/decision")
                        .session(session)
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"decision\":\"approve\",\"version\":8}"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("INVALID_TRANSITION"));
        assertThat(jdbc.queryForObject("SELECT status FROM recipe WHERE id = 'canh-trung'", String.class))
                .isEqualTo("withdrawn");
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM audit_log", Integer.class))
                .isEqualTo(auditsBeforeWithdrawnApprove);

        // Restore withdrawn -> draft (version 8 -> 9); stays hidden from public until submitted & approved again
        mvc.perform(post("/api/admin/recipes/canh-trung/status")
                        .session(session)
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"to\":\"draft\",\"version\":8}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("draft"))
                .andExpect(jsonPath("$.version").value(9));

        mvc.perform(get("/api/public/recipes/canh-trung")).andExpect(status().isNotFound());
        assertThat(mvc.perform(post("/api/public/recipes/match")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"available\":[\"tomato\",\"egg\"]}"))
                        .andExpect(status().isOk())
                        .andReturn()
                        .getResponse()
                        .getContentAsString())
                .doesNotContain("canh-trung");

        // Submit draft -> pending_review (version 9 -> 10), still hidden from public until approved
        mvc.perform(post("/api/admin/recipes/canh-trung/status")
                        .session(session)
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"to\":\"pending_review\",\"version\":9}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("pending_review"))
                .andExpect(jsonPath("$.version").value(10));
        mvc.perform(get("/api/public/recipes/canh-trung")).andExpect(status().isNotFound());

        // Re-approve via /decision (version 10 -> 11) -> public again!
        mvc.perform(post("/api/admin/recipes/canh-trung/decision")
                        .session(session)
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"decision\":\"approve\",\"version\":10}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("approved"))
                .andExpect(jsonPath("$.version").value(11));
        mvc.perform(get("/api/public/recipes/canh-trung")).andExpect(status().isOk());
    }

    @Test
    void concurrentPutIncludingIngredientStepOnlyAndNoOpEnforcesOptimisticLockWinnerAnd409() throws Exception {
        MockHttpSession session = loginAsAdmin();
        Cookie csrf = fetchCsrfCookie();

        mvc.perform(post("/api/admin/recipes")
                        .session(session)
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(validCreateBody("concurrent-dish", "Món đồng thời", List.of())))
                .andExpect(status().isCreated());

        // Ingredient-only + step-only edits submitted concurrently with version=0
        String editA = """
                {
                  "title": "Món đồng thời",
                  "language": "vi",
                  "cuisineId": "vietnamese",
                  "servings": 2,
                  "source": { "title": "Sổ tay bếp", "url": "https://example.com/recipes/concurrent-dish", "accessedOn": "2026-12-18" },
                  "reviewNotes": [],
                  "ingredients": [
                    { "ingredientId": "beef", "amountText": "300", "unitId": "g", "role": "main", "optional": false }
                  ],
                  "steps": ["Bước A duy nhất."],
                  "version": 0
                }
                """;
        String editB = """
                {
                  "title": "Món đồng thời",
                  "language": "vi",
                  "cuisineId": "vietnamese",
                  "servings": 2,
                  "source": { "title": "Sổ tay bếp", "url": "https://example.com/recipes/concurrent-dish", "accessedOn": "2026-12-18" },
                  "reviewNotes": [],
                  "ingredients": [
                    { "ingredientId": "tomato", "amountText": "5", "unitId": "piece", "role": "main", "optional": false }
                  ],
                  "steps": ["Bước B1.", "Bước B2."],
                  "version": 0
                }
                """;

        CountDownLatch ready = new CountDownLatch(2);
        CountDownLatch go = new CountDownLatch(1);
        ExecutorService pool = Executors.newFixedThreadPool(2);
        try {
            Future<MvcResult> fA = pool.submit(() -> {
                ready.countDown();
                go.await(5, TimeUnit.SECONDS);
                return mvc.perform(put("/api/admin/recipes/concurrent-dish")
                                .session(session)
                                .cookie(csrf)
                                .header("X-XSRF-TOKEN", csrf.getValue())
                                .contentType(MediaType.APPLICATION_JSON)
                                .content(editA))
                        .andReturn();
            });
            Future<MvcResult> fB = pool.submit(() -> {
                ready.countDown();
                go.await(5, TimeUnit.SECONDS);
                return mvc.perform(put("/api/admin/recipes/concurrent-dish")
                                .session(session)
                                .cookie(csrf)
                                .header("X-XSRF-TOKEN", csrf.getValue())
                                .contentType(MediaType.APPLICATION_JSON)
                                .content(editB))
                        .andReturn();
            });
            assertThat(ready.await(5, TimeUnit.SECONDS)).isTrue();
            go.countDown();

            MvcResult rA = fA.get(10, TimeUnit.SECONDS);
            MvcResult rB = fB.get(10, TimeUnit.SECONDS);
            List<Integer> statuses = List.of(rA.getResponse().getStatus(), rB.getResponse().getStatus());
            assertThat(statuses).containsExactlyInAnyOrder(200, 409);

            MvcResult loser = rA.getResponse().getStatus() == 409 ? rA : rB;
            JsonNode loserJson = objectMapper.readTree(loser.getResponse().getContentAsString());
            assertThat(loserJson.get("code").asText()).isEqualTo("STALE_VERSION");

            MvcResult winner = rA.getResponse().getStatus() == 200 ? rA : rB;
            JsonNode winnerJson = objectMapper.readTree(winner.getResponse().getContentAsString());
            assertThat(winnerJson.get("version").asLong()).isEqualTo(1L);
        } finally {
            pool.shutdownNow();
        }

        // Exactly 1 update audit row recorded alongside the initial create audit row
        assertThat(jdbc.queryForObject(
                "SELECT COUNT(*) FROM audit_log WHERE target_id = 'concurrent-dish' AND action = 'RECIPE_UPDATE'",
                Integer.class)).isEqualTo(1);

        // No-op PUT with current version=1 must bump version -> 2 so stale version=1 cannot overwrite afterwards
        MvcResult afterFirst = mvc.perform(get("/api/admin/recipes/concurrent-dish").session(session))
                .andExpect(status().isOk())
                .andReturn();
        JsonNode current = objectMapper.readTree(afterFirst.getResponse().getContentAsString());
        String noopBody = buildPutFromAdminDto(current, 1L);

        mvc.perform(put("/api/admin/recipes/concurrent-dish")
                        .session(session)
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(noopBody))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.version").value(2));

        mvc.perform(put("/api/admin/recipes/concurrent-dish")
                        .session(session)
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(noopBody))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("STALE_VERSION"));

        // Submit draft -> pending_review (version 2 -> 3) then concurrent decision with same version=3 -> one 200, one 409 STALE_VERSION, 1 audit
        mvc.perform(post("/api/admin/recipes/concurrent-dish/status")
                        .session(session)
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"to\":\"pending_review\",\"version\":2}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.version").value(3));

        CountDownLatch statusReady = new CountDownLatch(2);
        CountDownLatch statusGo = new CountDownLatch(1);
        ExecutorService statusPool = Executors.newFixedThreadPool(2);
        try {
            Future<MvcResult> s1 = statusPool.submit(() -> {
                statusReady.countDown();
                statusGo.await(5, TimeUnit.SECONDS);
                return mvc.perform(post("/api/admin/recipes/concurrent-dish/decision")
                                .session(session)
                                .cookie(csrf)
                                .header("X-XSRF-TOKEN", csrf.getValue())
                                .contentType(MediaType.APPLICATION_JSON)
                                .content("{\"decision\":\"approve\",\"version\":3}"))
                        .andReturn();
            });
            Future<MvcResult> s2 = statusPool.submit(() -> {
                statusReady.countDown();
                statusGo.await(5, TimeUnit.SECONDS);
                return mvc.perform(post("/api/admin/recipes/concurrent-dish/decision")
                                .session(session)
                                .cookie(csrf)
                                .header("X-XSRF-TOKEN", csrf.getValue())
                                .contentType(MediaType.APPLICATION_JSON)
                                .content("{\"decision\":\"reject\",\"reason\":\"Kiểm thử cạnh tranh\",\"version\":3}"))
                        .andReturn();
            });
            assertThat(statusReady.await(5, TimeUnit.SECONDS)).isTrue();
            statusGo.countDown();
            List<Integer> statusCodes = List.of(
                    s1.get(10, TimeUnit.SECONDS).getResponse().getStatus(),
                    s2.get(10, TimeUnit.SECONDS).getResponse().getStatus());
            assertThat(statusCodes).containsExactlyInAnyOrder(200, 409);
        } finally {
            statusPool.shutdownNow();
        }
        assertThat(jdbc.queryForObject(
                "SELECT COUNT(*) FROM audit_log WHERE target_id = 'concurrent-dish' AND action IN ('RECIPE_APPROVE', 'RECIPE_REJECT')",
                Integer.class)).isEqualTo(1);

        // Retry / double-submit with stale version=3 cannot overwrite or create a second audit
        mvc.perform(post("/api/admin/recipes/concurrent-dish/decision")
                        .session(session)
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"decision\":\"reject\",\"reason\":\"Retry muộn\",\"version\":3}"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("STALE_VERSION"));
        assertThat(jdbc.queryForObject(
                "SELECT COUNT(*) FROM audit_log WHERE target_id = 'concurrent-dish' AND action IN ('RECIPE_APPROVE', 'RECIPE_REJECT')",
                Integer.class)).isEqualTo(1);
    }

    @Test
    void forcedAuditFailureRollsBackRecipeFieldsRowsVersionAndStatusInPostgres() throws Exception {
        MockHttpSession session = loginAsAdmin();
        Cookie csrf = fetchCsrfCookie();

        mvc.perform(post("/api/admin/recipes")
                        .session(session)
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(validCreateBody("rollback-dish", "Món gốc", List.of())))
                .andExpect(status().isCreated());

        // Arm SQL hook to fail when audit_log insert runs
        sqlHook.setBeforePrepare(sql -> {
            if (sql.toLowerCase(Locale.ROOT).contains("insert into audit_log")) {
                throw new IllegalStateException("Forced audit write failure");
            }
        });

        try {
            // 1. PUT must roll back title, ingredients, steps, version, updated_at
            mvc.perform(put("/api/admin/recipes/rollback-dish")
                            .session(session)
                            .cookie(csrf)
                            .header("X-XSRF-TOKEN", csrf.getValue())
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("""
                                    {
                                      "title": "Món đã bị sửa lỗi audit",
                                      "language": "vi",
                                      "cuisineId": "korean",
                                      "servings": 9,
                                      "source": { "title": "Sửa", "url": "https://example.com/edited", "accessedOn": null },
                                      "reviewNotes": [],
                                      "ingredients": [
                                        { "ingredientId": "beef", "amountText": "999", "unitId": "g", "role": "main", "optional": false }
                                      ],
                                      "steps": ["Bước mới duy nhất."],
                                      "version": 0
                                    }
                                    """))
                    .andExpect(status().isInternalServerError())
                    .andExpect(jsonPath("$.code").value("INTERNAL_ERROR"));

            // 2. Status transition must roll back status, version, updated_at
            mvc.perform(post("/api/admin/recipes/rollback-dish/status")
                            .session(session)
                            .cookie(csrf)
                            .header("X-XSRF-TOKEN", csrf.getValue())
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"to\":\"pending_review\",\"version\":0}"))
                    .andExpect(status().isInternalServerError())
                    .andExpect(jsonPath("$.code").value("INTERNAL_ERROR"));
        } finally {
            sqlHook.clearBeforePrepare();
        }

        // Submit cleanly to pending_review (0 -> 1), then force audit failure on /decision -> rolls back status/version!
        mvc.perform(post("/api/admin/recipes/rollback-dish/status")
                        .session(session)
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"to\":\"pending_review\",\"version\":0}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("pending_review"))
                .andExpect(jsonPath("$.version").value(1));

        sqlHook.setBeforePrepare(sql -> {
            if (sql.toLowerCase(Locale.ROOT).contains("insert into audit_log")) {
                throw new IllegalStateException("Forced audit write failure on decision");
            }
        });
        try {
            mvc.perform(post("/api/admin/recipes/rollback-dish/decision")
                            .session(session)
                            .cookie(csrf)
                            .header("X-XSRF-TOKEN", csrf.getValue())
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"decision\":\"approve\",\"version\":1}"))
                    .andExpect(status().isInternalServerError())
                    .andExpect(jsonPath("$.code").value("INTERNAL_ERROR"));
        } finally {
            sqlHook.clearBeforePrepare();
        }

        // Verify original DB row, ingredients (3), steps (2), version (1), status ('pending_review'), and 2 audits (create + submit)
        mvc.perform(get("/api/admin/recipes/rollback-dish").session(session))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.title").value("Món gốc"))
                .andExpect(jsonPath("$.cuisine.id").value("vietnamese"))
                .andExpect(jsonPath("$.status").value("pending_review"))
                .andExpect(jsonPath("$.version").value(1))
                .andExpect(jsonPath("$.ingredients.length()").value(3))
                .andExpect(jsonPath("$.steps.length()").value(2));

        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM audit_log WHERE target_id = 'rollback-dish'", Integer.class))
                .isEqualTo(2);
        mvc.perform(get("/api/public/recipes/rollback-dish")).andExpect(status().isNotFound());
    }

    @Test
    void adminListSupportsFiltersDeterministicUpdatedAtDescPaginationAndRunsInAtMostThreeSqlQueries() throws Exception {
        MockHttpSession session = loginAsAdmin();

        // Seed 4 recipes directly with controlled updated_at timestamps (including tied timestamps for tie-break)
        jdbc.update(
                """
                INSERT INTO recipe (id, title, language, cuisine_id, servings, status, source_title, source_url, version, updated_at)
                VALUES
                    ('r-alpha', 'Phở bò 100%', 'vi', 'vietnamese', 2, 'approved', 'Src', 'https://example.com/1', 1, TIMESTAMPTZ '2026-12-18T10:00:00Z'),
                    ('r-beta',  'Phở   gà',    'vi', 'vietnamese', 2, 'draft',    'Src', 'https://example.com/2', 0, TIMESTAMPTZ '2026-12-18T10:00:00Z'),
                    ('r-gamma', 'Kimchi soup', 'en', 'korean',     2, 'approved', 'Src', 'https://example.com/3', 2, TIMESTAMPTZ '2026-12-18T11:00:00Z'),
                    ('r-delta', 'Cơm tấm',     'vi', 'vietnamese', 1, 'withdrawn','Src', 'https://example.com/4', 3, TIMESTAMPTZ '2026-12-18T09:00:00Z')
                """);

        // Verify page 0 (size=2) query count <= 3 and deterministic ordering: r-gamma (11:00), r-alpha (10:00, 'r-alpha'<'r-beta')
        sqlHook.clear();
        mvc.perform(get("/api/admin/recipes").param("page", "0").param("size", "2").session(session))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.total").value(4))
                .andExpect(jsonPath("$.items.length()").value(2))
                .andExpect(jsonPath("$.items[0].id").value("r-gamma"))
                .andExpect(jsonPath("$.items[1].id").value("r-alpha"));
        List<String> listQueries = sqlHook.statements().stream()
                .filter(sql -> !sql.toLowerCase(Locale.ROOT).contains("admin_user"))
                .toList();
        assertThat(listQueries).hasSizeLessThanOrEqualTo(3);
        assertThat(listQueries)
                .noneMatch(sql -> sql.toLowerCase(Locale.ROOT).contains("recipe_ingredient")
                        || sql.toLowerCase(Locale.ROOT).contains("recipe_step"));

        // Page 1 (size=2) -> r-beta (10:00), r-delta (09:00)
        mvc.perform(get("/api/admin/recipes").param("page", "1").param("size", "2").session(session))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.total").value(4))
                .andExpect(jsonPath("$.items[0].id").value("r-beta"))
                .andExpect(jsonPath("$.items[1].id").value("r-delta"));

        // Filter by status + cuisineId
        mvc.perform(get("/api/admin/recipes")
                        .param("status", "approved")
                        .param("cuisineId", "vietnamese")
                        .session(session))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.total").value(1))
                .andExpect(jsonPath("$.items[0].id").value("r-alpha"));

        // Filter q with NFD Vietnamese + whitespace collapse + literal '%'
        mvc.perform(get("/api/admin/recipes")
                        .param("q", "  Pho\u031B\u0309   bo\u0300 100% ")
                        .session(session))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.total").value(1))
                .andExpect(jsonPath("$.items[0].id").value("r-alpha"));

        // Filter q matching collapsed whitespace in stored title
        mvc.perform(get("/api/admin/recipes").param("q", "phở gà").session(session))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.total").value(1))
                .andExpect(jsonPath("$.items[0].id").value("r-beta"));

        // ECMAScript whitespace regression: NBSP (U+00A0), BOM (U+FEFF), Ideographic space (U+3000)
        jdbc.update(
                """
                INSERT INTO recipe (id, title, language, cuisine_id, servings, status, source_title, source_url, version, updated_at)
                VALUES
                    ('r-nbsp', 'Canh\u00A0chua', 'vi', 'vietnamese', 2, 'draft', 'Src', 'https://example.com/nbsp', 0, TIMESTAMPTZ '2026-12-18T08:00:00Z'),
                    ('r-bom',  '\uFEFFCanh\uFEFFmăng\u3000', 'vi', 'vietnamese', 2, 'draft', 'Src', 'https://example.com/bom', 0, TIMESTAMPTZ '2026-12-18T07:00:00Z')
                """);

        // Copy exact NBSP title into q, and ordinary space into q
        mvc.perform(get("/api/admin/recipes").param("q", "Canh\u00A0chua").session(session))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.total").value(1))
                .andExpect(jsonPath("$.items[0].id").value("r-nbsp"));
        mvc.perform(get("/api/admin/recipes").param("q", "canh chua").session(session))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.total").value(1))
                .andExpect(jsonPath("$.items[0].id").value("r-nbsp"));

        // Copy exact BOM/ideographic title into q, and ordinary space into q
        mvc.perform(get("/api/admin/recipes").param("q", "\uFEFFCanh\uFEFFmăng\u3000").session(session))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.total").value(1))
                .andExpect(jsonPath("$.items[0].id").value("r-bom"));
        mvc.perform(get("/api/admin/recipes").param("q", "canh măng").session(session))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.total").value(1))
                .andExpect(jsonPath("$.items[0].id").value("r-bom"));

        // Pagination offset boundary tests against real PostgreSQL (no 500 overflow)
        mvc.perform(get("/api/admin/recipes").param("page", "107374182").param("size", "20").session(session))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(0))
                .andExpect(jsonPath("$.total").value(6));
        mvc.perform(get("/api/admin/recipes").param("page", "2147483647").param("size", "1").session(session))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(0))
                .andExpect(jsonPath("$.total").value(6));
        mvc.perform(get("/api/admin/recipes").param("page", "107374183").param("size", "20").session(session))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"))
                .andExpect(jsonPath("$.errors[0].field").value("page"))
                .andExpect(jsonPath("$.errors[0].code").value("LIMIT_EXCEEDED"));
        mvc.perform(get("/api/admin/recipes").param("page", "2147483647").param("size", "20").session(session))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"))
                .andExpect(jsonPath("$.errors[0].field").value("page"))
                .andExpect(jsonPath("$.errors[0].code").value("LIMIT_EXCEEDED"));
    }

    @Test
    void legacyImportedNonSlugIdRemainsReadableEditablePreviewableAndPublishable() throws Exception {
        MockHttpSession session = loginAsAdmin();
        Cookie csrf = fetchCsrfCookie();

        for (String legacyId : List.of("SYN-R01", "mo\u0301n-cu\u0303")) {
            jdbc.update(
                    """
                    INSERT INTO recipe (id, title, language, cuisine_id, servings, status, source_title, source_url, version, updated_at)
                    VALUES (?, 'Món mẫu import', 'vi', 'vietnamese', 2, 'draft', 'Mẫu', 'https://example.com/syn-r01', 0, TIMESTAMPTZ '2026-12-18T08:00:00Z')
                    """,
                    legacyId);
            jdbc.update(
                    """
                    INSERT INTO recipe_ingredient (recipe_id, position, ingredient_id, amount_text, unit_id, role, optional)
                    VALUES (?, 0, 'tomato', '2', 'piece', 'main', FALSE)
                    """,
                    legacyId);
            jdbc.update(
                    "INSERT INTO recipe_step (recipe_id, position, content) VALUES (?, 0, 'Bước mẫu.')",
                    legacyId);

            mvc.perform(get("/api/admin/recipes/{id}", legacyId).session(session))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.id").value(legacyId));

            mvc.perform(get("/api/admin/recipes/{id}/preview", legacyId).session(session))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.id").value(legacyId));

            mvc.perform(put("/api/admin/recipes/{id}", legacyId)
                            .session(session)
                            .cookie(csrf)
                            .header("X-XSRF-TOKEN", csrf.getValue())
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(addVersion(validCreateBody(legacyId, "Món mẫu đã sửa", List.of()), 0)))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.id").value(legacyId))
                    .andExpect(jsonPath("$.version").value(1));

            mvc.perform(post("/api/admin/recipes/{id}/status", legacyId)
                            .session(session)
                            .cookie(csrf)
                            .header("X-XSRF-TOKEN", csrf.getValue())
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"to\":\"pending_review\",\"version\":1}"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.status").value("pending_review"));

            mvc.perform(post("/api/admin/recipes/{id}/decision", legacyId)
                            .session(session)
                            .cookie(csrf)
                            .header("X-XSRF-TOKEN", csrf.getValue())
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"decision\":\"approve\",\"version\":2}"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.status").value("approved"));
        }
    }

    @Test
    void auditEndpointFiltersByActorActionTargetTypeDateRangeRedactsSecretsAndHasNoDelete() throws Exception {
        MockHttpSession session = loginAsAdmin();
        Cookie csrf = fetchCsrfCookie();

        jdbc.update(
                """
                INSERT INTO audit_log (actor, action, target_type, target_id, detail, created_at) VALUES
                    ('import', 'IMPORT_CREATE', 'recipe', 'r1', 'status=draft', TIMESTAMPTZ '2026-12-19T10:00:00Z'),
                    ('admin', 'RECIPE_REJECT', 'recipe', 'r2', '{"before":{"status":"pending_review","passwordHash":"leak","clientIp":"10.1.1.1"},"after":{"status":"rejected","kitchen":["egg"]},"reason":"Thiếu bước 2"}', TIMESTAMPTZ '2026-12-20T05:00:00Z'),
                    ('admin', 'RECIPE_APPROVE', 'recipe', 'r3', '{"before":{"status":"pending_review"},"after":{"status":"approved"}}', TIMESTAMPTZ '2026-12-20T12:00:00Z')
                """);

        // All items sorted created_at DESC, id DESC
        String allBody = mvc.perform(get("/api/admin/audit").session(session))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.total").value(3))
                .andExpect(jsonPath("$.items[0].targetId").value("r3"))
                .andExpect(jsonPath("$.items[1].targetId").value("r2"))
                .andExpect(jsonPath("$.items[1].reason").value("Thiếu bước 2"))
                .andExpect(jsonPath("$.items[1].before.status").value("pending_review"))
                .andExpect(jsonPath("$.items[1].after.status").value("rejected"))
                .andExpect(jsonPath("$.items[2].targetId").value("r1"))
                .andExpect(jsonPath("$.items[2].summary").value("status=draft"))
                .andReturn()
                .getResponse()
                .getContentAsString();
        assertThat(allBody).doesNotContain("passwordHash", "10.1.1.1", "kitchen");

        // Filter by actor + action + targetType + date range
        mvc.perform(get("/api/admin/audit")
                        .param("actor", "admin")
                        .param("action", "RECIPE_REJECT")
                        .param("targetType", "recipe")
                        .param("from", "2026-12-20")
                        .param("to", "2026-12-20")
                        .session(session))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.total").value(1))
                .andExpect(jsonPath("$.items[0].targetId").value("r2"));

        // Pagination
        mvc.perform(get("/api/admin/audit").param("page", "1").param("size", "2").session(session))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.total").value(3))
                .andExpect(jsonPath("$.items.length()").value(1))
                .andExpect(jsonPath("$.items[0].targetId").value("r1"));

        // Delete rejected
        mvc.perform(delete("/api/admin/audit")
                        .session(session)
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", csrf.getValue()))
                .andExpect(status().isMethodNotAllowed());
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM audit_log", Integer.class)).isEqualTo(3);
    }

    private static String addVersion(String jsonWithoutVersion, long version) {
        int lastBrace = jsonWithoutVersion.lastIndexOf('}');
        return jsonWithoutVersion.substring(0, lastBrace) + ", \"version\": " + version + "}";
    }

    private String buildPutFromAdminDto(JsonNode dto, long version) throws Exception {
        List<Map<String, Object>> cleanIngredients = new ArrayList<>();
        for (JsonNode ing : dto.get("ingredients")) {
            var map = new java.util.LinkedHashMap<String, Object>();
            map.put("ingredientId", ing.get("ingredient").get("id").asText());
            map.put("amountText", ing.get("amountText").asText());
            map.put("unitId", ing.get("unit").isNull() ? null : ing.get("unit").get("id").asText());
            map.put("role", ing.get("role").asText());
            map.put("optional", ing.get("optional").asBoolean());
            cleanIngredients.add(map);
        }
        List<String> steps = new ArrayList<>();
        for (JsonNode s : dto.get("steps")) {
            steps.add(s.get("content").asText());
        }
        List<String> notes = new ArrayList<>();
        for (JsonNode n : dto.get("reviewNotes")) {
            notes.add(n.asText());
        }
        var body = new java.util.LinkedHashMap<String, Object>();
        body.put("title", dto.get("title").asText());
        body.put("language", dto.get("language").asText());
        body.put("cuisineId", dto.get("cuisine").get("id").asText());
        body.put("servings", dto.get("servings").asInt());
        var src = new java.util.LinkedHashMap<String, Object>();
        src.put("title", dto.get("source").get("title").asText());
        src.put("url", dto.get("source").get("url").asText());
        src.put("accessedOn", dto.get("source").get("accessedOn").isNull() ? null : dto.get("source").get("accessedOn").asText());
        body.put("source", src);
        body.put("reviewNotes", notes);
        body.put("ingredients", cleanIngredients);
        body.put("steps", steps);
        body.put("version", version);
        return objectMapper.writeValueAsString(body);
    }
}
