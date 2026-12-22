package com.whattocook.auth;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import ch.qos.logback.classic.Level;
import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.whattocook.WhatToCookApplication;
import com.whattocook.audit.AuditLog;
import com.whattocook.audit.AuditLogRepository;
import com.whattocook.audit.AuditService;
import com.whattocook.auth.AdminAccountService.AdminStartupPolicyException;
import jakarta.persistence.EntityManager;
import java.net.HttpCookie;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.slf4j.LoggerFactory;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.context.event.ApplicationPreparedEvent;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.web.context.WebServerApplicationContext;
import org.springframework.context.ApplicationListener;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Primary;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.testcontainers.containers.PostgreSQLContainer;

/**
 * Kiểm chứng toàn bộ vòng đời bootstrap một lần, chính sách mật khẩu prod/local, khôi phục mật khẩu PO qua cờ env,
 * rollback nguyên tử khi audit lỗi, cảnh báo mỗi startup khi cờ còn bật, hủy ít nhất 2 phiên thật qua restart Tomcat
 * và bước restart cuối đã xóa ADMIN_PASSWORD khỏi env theo OPERATIONS.md.
 */
class AdminBootstrapAndResetIT {

    static final PostgreSQLContainer<?> ISOLATED_DB = new PostgreSQLContainer<>("postgres:16-alpine");

    static {
        ISOLATED_DB.start();
    }

    @TestConfiguration
    static class FailingAuditTestConfig {
        @Bean
        @Primary
        AuditService failingAuditService(EntityManager entityManager) {
            return new AuditService(entityManager) {
                @Override
                public void record(String actor, String action, String targetType, String targetId, String detail) {
                    throw new IllegalStateException("SIMULATED_AUDIT_DB_FAILURE");
                }
            };
        }
    }

    private final ObjectMapper objectMapper = new ObjectMapper();
    private JdbcTemplate jdbc;
    private ListAppender<ILoggingEvent> logAppender;
    private Logger runnerLogger;

    @BeforeEach
    void setUp() {
        DriverManagerDataSource ds = new DriverManagerDataSource(
                ISOLATED_DB.getJdbcUrl(), ISOLATED_DB.getUsername(), ISOLATED_DB.getPassword());
        jdbc = new JdbcTemplate(ds);
        if (tableExists("admin_user")) {
            jdbc.execute("TRUNCATE TABLE audit_log, admin_user RESTART IDENTITY CASCADE");
        }

        runnerLogger = (Logger) LoggerFactory.getLogger(AdminAccountStartupRunner.class);
        logAppender = new ListAppender<>();
        logAppender.start();
        runnerLogger.addAppender(logAppender);
    }

    @AfterEach
    void tearDown() {
        if (runnerLogger != null && logAppender != null) {
            runnerLogger.detachAppender(logAppender);
            logAppender.stop();
        }
    }

    @Test
    void enforcesProdBootstrapPolicyAndBootstrapsOnceWithoutRequiringPasswordOnSubsequentStartups() {
        String initialPass = "b".repeat(16);
        String differentEnvPass = "c".repeat(18);

        // 0. Profile CLI non-web (import) không cần ADMIN_PASSWORD và không bootstrap/chặn khi chưa có PO
        SpringApplication importCliApp = new SpringApplication(WhatToCookApplication.class);
        importCliApp.setAdditionalProfiles("import", "prod");
        try (ConfigurableApplicationContext cliCtx = importCliApp.run(toCliArgs(Map.of("whattocook.admin.password", "")))) {
            assertThat(cliCtx.getBeansOfType(AdminAccountStartupRunner.class)).isEmpty();
            assertThat(countTable("admin_user")).isZero();
        }

        // 1. Ở prod: mật khẩu mặc định (change-me), rỗng hoặc dưới ngưỡng 15 ký tự -> fail-fast, không tạo user, không lộ secret trong log
        for (String rejected : List.of("", "change-me", "s".repeat(14))) {
            logAppender.list.clear();
            assertThatThrownBy(() -> startContext(Map.of("whattocook.admin.password", rejected), true))
                    .isInstanceOf(AdminStartupPolicyException.class);
            assertThat(countTable("admin_user")).isZero();
            if (!rejected.isEmpty()) {
                assertLogsDoNotContain(List.of(rejected));
            }
        }

        // 2. Bootstrap lần đầu hợp lệ (có khoảng trắng, >= 15 ký tự) -> tạo đúng 1 PO, không sinh audit reset
        String passphraseWithSpaces = "cum tu po dai 18kt";
        try (ConfigurableApplicationContext ctx1 = startContext(
                Map.of(
                        "whattocook.admin.username", "po-owner",
                        "whattocook.admin.password", passphraseWithSpaces),
                true)) {
            AdminUserRepository repo = ctx1.getBean(AdminUserRepository.class);
            List<AdminUser> all = repo.findAll();
            assertThat(all).hasSize(1);
            assertThat(all.get(0).getUsername()).isEqualTo("po-owner");
            assertThat(all.get(0).isEnabled()).isTrue();
            assertThat(countTable("audit_log")).isZero();
        }
        String originalHash = querySinglePasswordHash();

        // 3. Cờ reset mặc định tắt (false), kể cả truyền mật khẩu khác và username khác trong env -> không đổi hash, không tạo user thứ 2, không có audit
        try (ConfigurableApplicationContext ctx2 = startContext(
                Map.of(
                        "whattocook.admin.username", "another-admin",
                        "whattocook.admin.password", differentEnvPass),
                false)) {
            assertThat(ctx2.getBean(AdminUserRepository.class).count()).isEqualTo(1L);
            assertThat(querySinglePasswordHash()).isEqualTo(originalHash);
            assertThat(countTable("audit_log")).isZero();
        }

        // 4. PO đã tồn tại + cờ reset tắt + KHÔNG có ADMIN_PASSWORD trong env -> khởi động thành công, hash giữ nguyên
        try (ConfigurableApplicationContext ctx3 = startContext(Map.of("whattocook.admin.password", ""), true)) {
            assertThat(ctx3.getBean(AdminUserRepository.class).count()).isEqualTo(1L);
            assertThat(querySinglePasswordHash()).isEqualTo(originalHash);
            assertThat(countTable("audit_log")).isZero();
        }

        assertLogsDoNotContain(List.of(initialPass, differentEnvPass, passphraseWithSpaces, originalHash));
    }

    @Test
    void rejectsInvalidResetsRollsBackOnAuditFailureWarnsEveryResetStartupAndInvalidatesTwoLiveSessionsAcrossRestart()
            throws Exception {
        String oldPass = "m".repeat(16);
        String newPass = "n".repeat(17);
        String secondNewPass = "q".repeat(17);

        // Ca biên: bật cờ reset khi DB chưa có PO -> fail-fast, cảnh báo tắt cờ, KHÔNG biến thành bootstrap
        logAppender.list.clear();
        assertThatThrownBy(() -> startContext(
                        Map.of(
                                "whattocook.auth.password-reset-enabled", "true",
                                "whattocook.admin.password", newPass),
                        false))
                .isInstanceOf(AdminStartupPolicyException.class);
        assertThat(countTable("admin_user")).isZero();
        assertThat(countTable("audit_log")).isZero();
        assertThat(countWarnLogsAboutResetFlag()).isEqualTo(1);
        assertLogsDoNotContain(List.of(newPass));

        // Bước 0: Khởi động Tomcat thật lần 1 (bootstrap PO), tạo 2 phiên đăng nhập độc lập từ 2 HTTP client khác nhau
        String sessionCookie1;
        String sessionCookie2;
        String preResetHash;
        HttpClient client = HttpClient.newHttpClient();

        try (ConfigurableApplicationContext server1 = startContext(
                Map.of(
                        "whattocook.admin.username", "po-live",
                        "whattocook.admin.password", oldPass),
                false)) {
            int port1 = localPort(server1);
            preResetHash = querySinglePasswordHash();

            sessionCookie1 = loginOverHttpAndExtractSessionCookie(client, port1, "po-live", oldPass);
            sessionCookie2 = loginOverHttpAndExtractSessionCookie(client, port1, "po-live", oldPass);
            assertThat(sessionCookie1).isNotBlank().isNotEqualTo(sessionCookie2);

            assertThat(getStatusWithSession(client, port1, "/api/auth/me", sessionCookie1)).isEqualTo(200);
            assertThat(getStatusWithSession(client, port1, "/api/admin/ping", sessionCookie1)).isEqualTo(200);
            assertThat(getStatusWithSession(client, port1, "/api/auth/me", sessionCookie2)).isEqualTo(200);
            assertThat(getStatusWithSession(client, port1, "/api/admin/ping", sessionCookie2)).isEqualTo(200);
        }

        // Bước 1: Các lần reset không đạt (thiếu mật khẩu, ngắn <15, mặc định change-me ở prod) -> fail-fast, giữ nguyên hash cũ, 0 audit, luôn cảnh báo
        int expectedWarnCount = 0;
        logAppender.list.clear();
        for (String badPass : List.of("", "k".repeat(14), "change-me")) {
            expectedWarnCount++;
            assertThatThrownBy(() -> startContext(
                            Map.of(
                                    "whattocook.auth.password-reset-enabled", "true",
                                    "whattocook.admin.password", badPass),
                            true))
                    .isInstanceOf(AdminStartupPolicyException.class);
            assertThat(querySinglePasswordHash()).isEqualTo(preResetHash);
            assertThat(countTable("audit_log")).isZero();
            assertThat(countWarnLogsAboutResetFlag()).isEqualTo(expectedWarnCount);
            if (!badPass.isEmpty()) {
                assertLogsDoNotContain(List.of(badPass, preResetHash));
            }
        }

        // Bước 2: Ép AuditService ném lỗi giữa giao dịch reset -> cả đổi hash và audit đều rollback nguyên tử!
        logAppender.list.clear();
        assertThatThrownBy(() -> startContext(
                        Map.of(
                                "whattocook.auth.password-reset-enabled", "true",
                                "whattocook.admin.password", newPass),
                        false,
                        FailingAuditTestConfig.class))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("SIMULATED_AUDIT_DB_FAILURE");
        assertThat(querySinglePasswordHash()).isEqualTo(preResetHash);
        assertThat(
                        jdbc.queryForObject(
                                "SELECT token_version FROM admin_user WHERE username = 'po-live'", Long.class))
                .isZero();
        assertThat(countTable("audit_log")).isZero();
        assertThat(countWarnLogsAboutResetFlag()).isEqualTo(1);
        assertLogsDoNotContain(List.of(oldPass, newPass, preResetHash));

        // Bước 3: Restart Tomcat thật lần 2 với ADMIN_PASSWORD_RESET_ENABLED=true + mật khẩu mới hợp lệ -> reset thành công!
        logAppender.list.clear();
        String postResetHash;
        String sessionDuringResetServer;
        try (ConfigurableApplicationContext server2 = startContext(
                Map.of(
                        "whattocook.auth.password-reset-enabled", "true",
                        "whattocook.admin.username", "ignored-other-name",
                        "whattocook.admin.password", newPass),
                true)) {
            int port2 = localPort(server2);
            postResetHash = querySinglePasswordHash();
            assertThat(postResetHash).isNotEqualTo(preResetHash);

            // Vẫn đúng 1 PO, giữ nguyên username/enabled
            AdminUserRepository repo = server2.getBean(AdminUserRepository.class);
            List<AdminUser> users = repo.findAll();
            assertThat(users).hasSize(1);
            assertThat(users.get(0).getUsername()).isEqualTo("po-live");
            assertThat(users.get(0).isEnabled()).isTrue();
            assertThat(users.get(0).getTokenVersion()).isEqualTo(1L);

            // Kiểm audit_log "đã reset mật khẩu": đủ PO đích, thời điểm UTC, nguồn startup; KHÔNG có mật khẩu/hash/cookie/session ID
            List<AuditLog> audits = server2.getBean(AuditLogRepository.class).findAll();
            assertThat(audits).hasSize(1);
            AuditLog audit = audits.get(0);
            assertThat(audit.getActor()).isEqualTo("startup");
            assertThat(audit.getAction()).isEqualTo("PASSWORD_RESET");
            assertThat(audit.getTargetType()).isEqualTo("admin_user");
            assertThat(audit.getTargetId()).isEqualTo("po-live");
            assertThat(audit.getCreatedAt()).isNotNull();
            JsonNode detailNode = objectMapper.readTree(audit.getDetail());
            assertThat(detailNode.path("event").asText()).isEqualTo("đã reset mật khẩu");
            assertThat(detailNode.path("targetUsername").asText()).isEqualTo("po-live");
            assertThat(detailNode.path("resetAtUtc").asText()).endsWith("Z");
            assertThat(detailNode.path("source").asText()).contains("startup");
            assertThat(audit.getDetail())
                    .doesNotContain(oldPass, newPass, preResetHash, postResetHash, sessionCookie1, sessionCookie2);

            // Cả 2 mã phiên cũ trước reset đều bị từ chối 401 tại /api/auth/me và /api/admin/ping
            assertThat(getStatusWithSession(client, port2, "/api/auth/me", sessionCookie1)).isEqualTo(401);
            assertThat(getStatusWithSession(client, port2, "/api/admin/ping", sessionCookie1)).isEqualTo(401);
            assertThat(getStatusWithSession(client, port2, "/api/auth/me", sessionCookie2)).isEqualTo(401);
            assertThat(getStatusWithSession(client, port2, "/api/admin/ping", sessionCookie2)).isEqualTo(401);

            // Mật khẩu cũ không đăng nhập được (401); mật khẩu mới đăng nhập thành công (200)
            assertThat(attemptLoginStatus(client, port2, "po-live", oldPass)).isEqualTo(401);
            sessionDuringResetServer = loginOverHttpAndExtractSessionCookie(client, port2, "po-live", newPass);
            assertThat(getStatusWithSession(client, port2, "/api/admin/ping", sessionDuringResetServer))
                    .isEqualTo(200);
        }
        assertThat(countWarnLogsAboutResetFlag()).isEqualTo(1);

        // Bước 3b: Startup liên tiếp lần 2 khi quên tắt cờ (cờ vẫn true) -> vẫn phát cảnh báo rõ trên mỗi lần khởi động!
        // Đồng thời kiểm tài khoản đang enabled=false khi reset cũng KHÔNG bị tự động bật lại.
        jdbc.update("UPDATE admin_user SET enabled = FALSE WHERE username = 'po-live'");
        try (ConfigurableApplicationContext server2b = startContext(
                Map.of(
                        "whattocook.auth.password-reset-enabled", "true",
                        "whattocook.admin.password", secondNewPass),
                false)) {
            AdminUser poAfterSecondReset =
                    server2b.getBean(AdminUserRepository.class).findAll().get(0);
            assertThat(poAfterSecondReset.isEnabled()).isFalse();
            assertThat(countTable("audit_log")).isEqualTo(2);
        }
        assertThat(countWarnLogsAboutResetFlag()).isEqualTo(2);
        jdbc.update("UPDATE admin_user SET enabled = TRUE WHERE username = 'po-live'");
        String finalExpectedHash = querySinglePasswordHash();

        // Bước 4–6 OPERATIONS.md: Tắt cờ (false) + xóa ADMIN_PASSWORD khỏi env + restart cuối -> khởi động thành công,
        // không đổi hash, không ghi thêm audit, phiên RAM của bước 3 cũng mất (401), đăng nhập lại bằng mật khẩu mới thành công!
        try (ConfigurableApplicationContext server3 = startContext(
                Map.of(
                        "whattocook.auth.password-reset-enabled", "false",
                        "whattocook.admin.password", ""),
                true)) {
            int port3 = localPort(server3);
            assertThat(querySinglePasswordHash()).isEqualTo(finalExpectedHash);
            assertThat(countTable("audit_log")).isEqualTo(2);
            assertThat(getStatusWithSession(client, port3, "/api/auth/me", sessionDuringResetServer))
                    .isEqualTo(401);

            String postRecoverySession = loginOverHttpAndExtractSessionCookie(client, port3, "po-live", secondNewPass);
            assertThat(getStatusWithSession(client, port3, "/api/auth/me", postRecoverySession))
                    .isEqualTo(200);
            assertThat(getStatusWithSession(client, port3, "/api/admin/ping", postRecoverySession))
                    .isEqualTo(200);
        }

        assertLogsDoNotContain(List.of(oldPass, newPass, secondNewPass, preResetHash, postResetHash, finalExpectedHash));
    }

    private ConfigurableApplicationContext startContext(
            Map<String, String> overrides, boolean prodProfile, Class<?>... extraSources) {
        List<Class<?>> sources = new ArrayList<>();
        sources.add(WhatToCookApplication.class);
        sources.addAll(List.of(extraSources));

        SpringApplication app = new SpringApplication(sources.toArray(Class<?>[]::new));
        app.addListeners((ApplicationListener<ApplicationPreparedEvent>) event -> {
            if (!logAppender.isStarted()) {
                logAppender.start();
            }
            if (!runnerLogger.isAttached(logAppender)) {
                runnerLogger.addAppender(logAppender);
            }
        });
        if (prodProfile) {
            app.setAdditionalProfiles("prod");
        }
        return app.run(toCliArgs(overrides));
    }

    private static String[] toCliArgs(Map<String, String> overrides) {
        Map<String, String> props = new LinkedHashMap<>();
        props.put("spring.datasource.url", ISOLATED_DB.getJdbcUrl());
        props.put("spring.datasource.username", ISOLATED_DB.getUsername());
        props.put("spring.datasource.password", ISOLATED_DB.getPassword());
        props.put("whattocook.env-file", "/dev/null");
        props.put("whattocook.member.rate-limit.hmac-secret", "test-prod-member-hmac-secret-32chars");
        props.put("server.address", "127.0.0.1");
        props.put("server.port", "0");
        props.putAll(overrides);
        return props.entrySet().stream()
                .map(e -> "--" + e.getKey() + "=" + e.getValue())
                .toArray(String[]::new);
    }

    private static int localPort(ConfigurableApplicationContext context) {
        return ((WebServerApplicationContext) context).getWebServer().getPort();
    }

    private String loginOverHttpAndExtractSessionCookie(
            HttpClient client, int port, String username, String password) throws Exception {
        HttpResponse<String> loginRes = sendLoginOverHttp(client, port, username, password);
        assertThat(loginRes.statusCode()).isEqualTo(200);
        return extractCookieValue(loginRes, "JSESSIONID");
    }

    private int attemptLoginStatus(HttpClient client, int port, String username, String password) throws Exception {
        return sendLoginOverHttp(client, port, username, password).statusCode();
    }

    private HttpResponse<String> sendLoginOverHttp(
            HttpClient client, int port, String username, String password) throws Exception {
        URI baseUri = URI.create("http://127.0.0.1:" + port);
        HttpRequest csrfReq = HttpRequest.newBuilder(baseUri.resolve("/api/auth/csrf"))
                .GET()
                .build();
        HttpResponse<String> csrfRes = client.send(csrfReq, HttpResponse.BodyHandlers.ofString());
        assertThat(csrfRes.statusCode()).isEqualTo(200);
        String xsrf = extractCookieValue(csrfRes, "XSRF-TOKEN");

        String json = objectMapper.writeValueAsString(Map.of("username", username, "password", password));
        HttpRequest loginReq = HttpRequest.newBuilder(baseUri.resolve("/api/auth/login"))
                .header(HttpHeaders.CONTENT_TYPE, MediaType.APPLICATION_JSON_VALUE)
                .header(HttpHeaders.COOKIE, "XSRF-TOKEN=" + xsrf)
                .header("X-XSRF-TOKEN", xsrf)
                .POST(HttpRequest.BodyPublishers.ofString(json))
                .build();
        return client.send(loginReq, HttpResponse.BodyHandlers.ofString());
    }

    private static int getStatusWithSession(HttpClient client, int port, String path, String jsessionId)
            throws Exception {
        URI uri = URI.create("http://127.0.0.1:" + port + path);
        HttpRequest req = HttpRequest.newBuilder(uri)
                .header(HttpHeaders.COOKIE, "JSESSIONID=" + jsessionId)
                .GET()
                .build();
        return client.send(req, HttpResponse.BodyHandlers.ofString()).statusCode();
    }

    private static String extractCookieValue(HttpResponse<?> response, String cookieName) {
        for (String header : response.headers().allValues(HttpHeaders.SET_COOKIE)) {
            for (HttpCookie cookie : HttpCookie.parse(header)) {
                if (cookieName.equals(cookie.getName()) && !cookie.getValue().isEmpty()) {
                    return cookie.getValue();
                }
            }
        }
        throw new AssertionError("Missing Set-Cookie " + cookieName + " in " + response.headers().map());
    }

    private boolean tableExists(String tableName) {
        Integer count = jdbc.queryForObject(
                "SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_name = ?",
                Integer.class,
                tableName);
        return count != null && count > 0;
    }

    private int countTable(String table) {
        Integer count = jdbc.queryForObject("SELECT count(*) FROM " + table, Integer.class);
        return count == null ? 0 : count;
    }

    private String querySinglePasswordHash() {
        return jdbc.queryForObject("SELECT password_hash FROM admin_user", String.class);
    }

    private long countWarnLogsAboutResetFlag() {
        return logAppender.list.stream()
                .filter(e -> e.getLevel() == Level.WARN
                        && e.getFormattedMessage().contains("ADMIN_PASSWORD_RESET_ENABLED")
                        && e.getFormattedMessage().contains("ADMIN_PASSWORD"))
                .count();
    }

    private void assertLogsDoNotContain(List<String> secrets) {
        for (ILoggingEvent event : logAppender.list) {
            String msg = event.getFormattedMessage();
            for (String secret : secrets) {
                if (secret != null && !secret.isEmpty()) {
                    assertThat(msg).doesNotContain(secret);
                }
            }
        }
    }
}
