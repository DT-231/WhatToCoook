package com.whattocook.policy;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.user;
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
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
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
@Import(PolicyAdminControllerIT.SqlHookConfig.class)
class PolicyAdminControllerIT extends AbstractPostgresIT {

    static final class SqlHook {
        private final AtomicReference<Consumer<String>> beforePrepare = new AtomicReference<>();

        void setBeforePrepare(Consumer<String> hook) {
            beforePrepare.set(hook);
        }

        void clearBeforePrepare() {
            beforePrepare.set(null);
        }

        void record(String sql) {
            if (sql != null) {
                Consumer<String> hook = beforePrepare.get();
                if (hook != null) {
                    hook.accept(sql.trim());
                }
            }
        }
    }

    @TestConfiguration
    static class SqlHookConfig {
        @Bean
        @Role(BeanDefinition.ROLE_INFRASTRUCTURE)
        static SqlHook policyAdminSqlHook() {
            return new SqlHook();
        }

        @Bean
        static BeanPostProcessor policyAdminDataSourcePostProcessor(SqlHook policyAdminSqlHook) {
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
                                    return wrapConnection(conn, policyAdminSqlHook);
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
        cleanPolicyTables();
    }

    @AfterEach
    void tearDown() {
        sqlHook.clearBeforePrepare();
        cleanPolicyTables();
    }

    private void cleanPolicyTables() {
        jdbc.execute("TRUNCATE TABLE policy_version, audit_log RESTART IDENTITY CASCADE");
        jdbc.update("UPDATE policy_page SET version = 0, updated_at = NOW()");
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

    private String policyRequestJson(long version, String title, String bodyMarkdown, String changeSummary)
            throws Exception {
        Map<String, Object> body = new java.util.LinkedHashMap<>();
        body.put("version", version);
        body.put("title", title);
        body.put("bodyMarkdown", bodyMarkdown);
        body.put("changeSummary", changeSummary);
        return objectMapper.writeValueAsString(body);
    }

    @Test
    void enforcesAuthCsrfAndNoThirdPolicyType() throws Exception {
        mvc.perform(get("/api/admin/policies"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("UNAUTHORIZED"));

        mvc.perform(put("/api/admin/policies/terms/draft")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(policyRequestJson(0L, "Điều khoản", "Nội dung", null)))
                .andExpect(status().isForbidden());

        mvc.perform(get("/api/admin/policies").with(user("reader").roles("USER")))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("FORBIDDEN"));

        MockHttpSession session = loginAsAdmin();
        Cookie csrf = fetchCsrfCookie();

        // Missing CSRF on mutating admin request -> 403
        mvc.perform(put("/api/admin/policies/terms/draft")
                        .session(session)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(policyRequestJson(0L, "Điều khoản", "Nội dung", null)))
                .andExpect(status().isForbidden());

        // Third policy type ("content") is rejected everywhere
        mvc.perform(get("/api/admin/policies/content").session(session))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("NOT_FOUND"));
        mvc.perform(put("/api/admin/policies/content/draft")
                        .session(session)
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(policyRequestJson(0L, "Nội dung", "Thử", null)))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("NOT_FOUND"));
        mvc.perform(get("/api/public/policies/content"))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("NOT_FOUND"));
    }

    @Test
    void draftPublishSupersedeAndHistoryLifecycleWithBoundaryValidation() throws Exception {
        MockHttpSession session = loginAsAdmin();
        Cookie csrf = fetchCsrfCookie();

        // Initially 2 policy types, nothing published
        mvc.perform(get("/api/admin/policies").session(session))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.items.length()").value(2))
                .andExpect(jsonPath("$.items[0].type").value("terms"))
                .andExpect(jsonPath("$.items[0].published").isEmpty())
                .andExpect(jsonPath("$.items[0].draft").isEmpty())
                .andExpect(jsonPath("$.items[1].type").value("privacy"));

        mvc.perform(get("/api/public/policies"))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.items").isEmpty());
        mvc.perform(get("/api/public/policies/terms")).andExpect(status().isNotFound());

        // 1. Save draft (pageVersion 0 -> 1); public STILL returns 404
        mvc.perform(put("/api/admin/policies/terms/draft")
                        .session(session)
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(policyRequestJson(
                                0L,
                                "Điều khoản kiểm thử v1",
                                "# Giới thiệu\n\nNội dung kiểm thử [liên kết](https://example.com/ok).",
                                "Tạo nháp đầu tiên")))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.pageVersion").value(1))
                .andExpect(jsonPath("$.published").isEmpty())
                .andExpect(jsonPath("$.draft.status").value("draft"))
                .andExpect(jsonPath("$.draft.title").value("Điều khoản kiểm thử v1"));

        mvc.perform(get("/api/public/policies/terms")).andExpect(status().isNotFound());

        // 2. Boundary XSS / dangerous URL check leaves draft & pageVersion untouched
        mvc.perform(put("/api/admin/policies/terms/draft")
                        .session(session)
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(policyRequestJson(
                                1L,
                                "Tiêu đề lỗi",
                                "Đoạn [x](javascript:alert(1)) <script>alert(1)</script>",
                                null)))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"));

        mvc.perform(get("/api/admin/policies/terms").session(session))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.pageVersion").value(1))
                .andExpect(jsonPath("$.draft.title").value("Điều khoản kiểm thử v1"));

        // 3. Update draft (pageVersion 1 -> 2) then publish (pageVersion 2 -> 3)
        mvc.perform(put("/api/admin/policies/terms/draft")
                        .session(session)
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(policyRequestJson(
                                1L,
                                "Điều khoản kiểm thử 1.0",
                                "# 1. Giới thiệu\n\n- Mục A\n- Mục B",
                                "Sửa nháp trước công bố")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.pageVersion").value(2));

        mvc.perform(post("/api/admin/policies/terms/publish")
                        .session(session)
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(policyRequestJson(
                                2L,
                                "Điều khoản kiểm thử 1.0",
                                "# 1. Giới thiệu\n\n- Mục A\n- Mục B",
                                "Công bố v1")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.pageVersion").value(3))
                .andExpect(jsonPath("$.draft").isEmpty())
                .andExpect(jsonPath("$.published.status").value("published"))
                .andExpect(jsonPath("$.published.versionNumber").value(1))
                .andExpect(jsonPath("$.published.publishedBy").value("admin"))
                .andExpect(jsonPath("$.published.effectiveFrom").isNotEmpty());

        // Public endpoints expose published v1
        mvc.perform(get("/api/public/policies"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(1))
                .andExpect(jsonPath("$.items[0].type").value("terms"))
                .andExpect(jsonPath("$.items[0].versionNumber").value(1));
        mvc.perform(get("/api/public/policies/terms"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.title").value("Điều khoản kiểm thử 1.0"))
                .andExpect(jsonPath("$.versionNumber").value(1));

        // 4. Editing a new draft does NOT change published v1 on public!
        mvc.perform(put("/api/admin/policies/terms/draft")
                        .session(session)
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(policyRequestJson(
                                3L,
                                "Điều khoản nháp v2 chưa công bố",
                                "# 1. Nháp mới\n\nChưa công bố.",
                                "Nháp nội bộ v2")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.pageVersion").value(4))
                .andExpect(jsonPath("$.published.versionNumber").value(1))
                .andExpect(jsonPath("$.draft.title").value("Điều khoản nháp v2 chưa công bố"));

        mvc.perform(get("/api/public/policies/terms"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.title").value("Điều khoản kiểm thử 1.0"))
                .andExpect(jsonPath("$.versionNumber").value(1));

        // 5. Publish v2 (pageVersion 4 -> 5): v1 becomes superseded, v2 is published
        mvc.perform(post("/api/admin/policies/terms/publish")
                        .session(session)
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(policyRequestJson(
                                4L,
                                "Điều khoản kiểm thử 2.0",
                                "# 1. Cập nhật\n\nPhiên bản 2.0.",
                                "Công bố v2")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.pageVersion").value(5))
                .andExpect(jsonPath("$.published.versionNumber").value(2));

        assertThat(jdbc.queryForObject(
                        "SELECT COUNT(*) FROM policy_version WHERE type = 'terms' AND status = 'published'",
                        Integer.class))
                .isEqualTo(1);
        assertThat(jdbc.queryForObject(
                        "SELECT COUNT(*) FROM policy_version WHERE type = 'terms' AND status = 'superseded'",
                        Integer.class))
                .isEqualTo(1);

        MvcResult historyRes = mvc.perform(get("/api/admin/policies/terms/versions?page=0&size=10").session(session))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.total").value(2))
                .andExpect(jsonPath("$.items[0].versionNumber").value(2))
                .andExpect(jsonPath("$.items[0].status").value("published"))
                .andExpect(jsonPath("$.items[1].versionNumber").value(1))
                .andExpect(jsonPath("$.items[1].status").value("superseded"))
                .andReturn();

        JsonNode historyJson = objectMapper.readTree(historyRes.getResponse().getContentAsString());
        long v1Id = historyJson.get("items").get(1).get("id").asLong();
        mvc.perform(get("/api/admin/policies/terms/versions/" + v1Id).session(session))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("superseded"))
                .andExpect(jsonPath("$.versionNumber").value(1));
    }

    @Test
    void publishRollsBackCompletelyWhenAuditOrDbWriteFails() throws Exception {
        MockHttpSession session = loginAsAdmin();
        Cookie csrf = fetchCsrfCookie();

        // Publish baseline v1
        mvc.perform(post("/api/admin/policies/privacy/publish")
                        .session(session)
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(policyRequestJson(
                                0L,
                                "Quyền riêng tư v1",
                                "# Quyền riêng tư\n\nBản đang hiệu lực.",
                                "Công bố ban đầu")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.pageVersion").value(1));

        int auditCountAfterV1 = jdbc.queryForObject("SELECT COUNT(*) FROM audit_log", Integer.class);

        // Case A: Audit insert fails during publish v2 -> full rollback, v1 remains published
        sqlHook.setBeforePrepare(sql -> {
            if (sql.toLowerCase(Locale.ROOT).startsWith("insert into audit_log")) {
                throw new IllegalStateException("Injected audit failure");
            }
        });
        mvc.perform(post("/api/admin/policies/privacy/publish")
                        .session(session)
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(policyRequestJson(
                                1L,
                                "Quyền riêng tư v2 lỗi audit",
                                "# Cập nhật\n\nKhông được lưu.",
                                "Thử lỗi audit")))
                .andExpect(status().isInternalServerError());
        sqlHook.clearBeforePrepare();

        assertThat(jdbc.queryForObject(
                        "SELECT title FROM policy_version WHERE type = 'privacy' AND status = 'published'",
                        String.class))
                .isEqualTo("Quyền riêng tư v1");
        assertThat(jdbc.queryForObject(
                        "SELECT COUNT(*) FROM policy_version WHERE type = 'privacy'", Integer.class))
                .isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT version FROM policy_page WHERE type = 'privacy'", Long.class))
                .isEqualTo(1L);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM audit_log", Integer.class))
                .isEqualTo(auditCountAfterV1);

        // Case B: policy_version insert fails after superseding v1 -> full rollback, v1 remains published
        sqlHook.setBeforePrepare(sql -> {
            if (sql.toLowerCase(Locale.ROOT).startsWith("insert into policy_version")) {
                throw new IllegalStateException("Injected DB write failure");
            }
        });
        mvc.perform(post("/api/admin/policies/privacy/publish")
                        .session(session)
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(policyRequestJson(
                                1L,
                                "Quyền riêng tư v2 lỗi DB",
                                "# Cập nhật\n\nKhông được lưu.",
                                "Thử lỗi DB")))
                .andExpect(status().isInternalServerError());
        sqlHook.clearBeforePrepare();

        assertThat(jdbc.queryForObject(
                        "SELECT title FROM policy_version WHERE type = 'privacy' AND status = 'published'",
                        String.class))
                .isEqualTo("Quyền riêng tư v1");
        assertThat(jdbc.queryForObject(
                        "SELECT COUNT(*) FROM policy_version WHERE type = 'privacy' AND status = 'superseded'",
                        Integer.class))
                .isEqualTo(0);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM audit_log", Integer.class))
                .isEqualTo(auditCountAfterV1);
    }

    @Test
    void concurrentSaveDraftAndConcurrentPublishNeverOverwriteOrCreateTwoPublished() throws Exception {
        MockHttpSession session = loginAsAdmin();
        Cookie csrf = fetchCsrfCookie();

        // 1. Concurrent first-draft creation at version=0
        runTwoConcurrentRequestsAndAssertOneWinsOne409(
                () -> mvc.perform(put("/api/admin/policies/terms/draft")
                                .session(session)
                                .cookie(csrf)
                                .header("X-XSRF-TOKEN", csrf.getValue())
                                .contentType(MediaType.APPLICATION_JSON)
                                .content(policyRequestJson(0L, "Nháp A", "Nội dung A", null)))
                        .andReturn()
                        .getResponse()
                        .getStatus(),
                () -> mvc.perform(put("/api/admin/policies/terms/draft")
                                .session(session)
                                .cookie(csrf)
                                .header("X-XSRF-TOKEN", csrf.getValue())
                                .contentType(MediaType.APPLICATION_JSON)
                                .content(policyRequestJson(0L, "Nháp B", "Nội dung B", null)))
                        .andReturn()
                        .getResponse()
                        .getStatus(),
                "update policy_page");

        assertThat(jdbc.queryForObject(
                        "SELECT COUNT(*) FROM policy_version WHERE type = 'terms' AND status = 'draft'",
                        Integer.class))
                .isEqualTo(1);
        long verAfterDraft = jdbc.queryForObject("SELECT version FROM policy_page WHERE type = 'terms'", Long.class);
        assertThat(verAfterDraft).isEqualTo(1L);

        // 2. Concurrent publish vs publish at version=1
        runTwoConcurrentRequestsAndAssertOneWinsOne409(
                () -> mvc.perform(post("/api/admin/policies/terms/publish")
                                .session(session)
                                .cookie(csrf)
                                .header("X-XSRF-TOKEN", csrf.getValue())
                                .contentType(MediaType.APPLICATION_JSON)
                                .content(policyRequestJson(1L, "Công bố A", "Nội dung A", null)))
                        .andReturn()
                        .getResponse()
                        .getStatus(),
                () -> mvc.perform(post("/api/admin/policies/terms/publish")
                                .session(session)
                                .cookie(csrf)
                                .header("X-XSRF-TOKEN", csrf.getValue())
                                .contentType(MediaType.APPLICATION_JSON)
                                .content(policyRequestJson(1L, "Công bố B", "Nội dung B", null)))
                        .andReturn()
                        .getResponse()
                        .getStatus(),
                "update policy_page");

        assertThat(jdbc.queryForObject(
                        "SELECT COUNT(*) FROM policy_version WHERE type = 'terms' AND status = 'published'",
                        Integer.class))
                .isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT version FROM policy_page WHERE type = 'terms'", Long.class))
                .isEqualTo(2L);

        // 3. Concurrent saveDraft vs publish at version=2
        runTwoConcurrentRequestsAndAssertOneWinsOne409(
                () -> mvc.perform(put("/api/admin/policies/terms/draft")
                                .session(session)
                                .cookie(csrf)
                                .header("X-XSRF-TOKEN", csrf.getValue())
                                .contentType(MediaType.APPLICATION_JSON)
                                .content(policyRequestJson(2L, "Nháp C", "Nội dung C", null)))
                        .andReturn()
                        .getResponse()
                        .getStatus(),
                () -> mvc.perform(post("/api/admin/policies/terms/publish")
                                .session(session)
                                .cookie(csrf)
                                .header("X-XSRF-TOKEN", csrf.getValue())
                                .contentType(MediaType.APPLICATION_JSON)
                                .content(policyRequestJson(2L, "Công bố C", "Nội dung C", null)))
                        .andReturn()
                        .getResponse()
                        .getStatus(),
                "update policy_page");

        assertThat(jdbc.queryForObject(
                        "SELECT COUNT(*) FROM policy_version WHERE type = 'terms' AND status = 'published'",
                        Integer.class))
                .isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT version FROM policy_page WHERE type = 'terms'", Long.class))
                .isEqualTo(3L);
    }

    @FunctionalInterface
    private interface StatusCallable {
        int call() throws Exception;
    }

    private void runTwoConcurrentRequestsAndAssertOneWinsOne409(
            StatusCallable req1, StatusCallable req2, String sqlPrefixBarrier) throws Exception {
        CountDownLatch twoThreadsAtBarrier = new CountDownLatch(2);
        CountDownLatch releaseBarrier = new CountDownLatch(1);
        AtomicInteger entered = new AtomicInteger(0);

        sqlHook.setBeforePrepare(sql -> {
            if (sql.toLowerCase(Locale.ROOT).startsWith(sqlPrefixBarrier) && entered.incrementAndGet() <= 2) {
                twoThreadsAtBarrier.countDown();
                try {
                    releaseBarrier.await(5, TimeUnit.SECONDS);
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                }
            }
        });

        ExecutorService pool = Executors.newFixedThreadPool(2);
        try {
            Future<Integer> f1 = pool.submit(req1::call);
            Future<Integer> f2 = pool.submit(req2::call);

            assertThat(twoThreadsAtBarrier.await(5, TimeUnit.SECONDS)).isTrue();
            releaseBarrier.countDown();

            List<Integer> statuses = List.of(f1.get(10, TimeUnit.SECONDS), f2.get(10, TimeUnit.SECONDS));
            assertThat(statuses).containsExactlyInAnyOrder(200, 409);
        } finally {
            sqlHook.clearBeforePrepare();
            pool.shutdownNow();
        }
    }
}
