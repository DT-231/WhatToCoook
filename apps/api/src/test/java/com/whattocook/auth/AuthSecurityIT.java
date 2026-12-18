package com.whattocook.auth;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.user;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.whattocook.AbstractPostgresIT;
import jakarta.servlet.http.Cookie;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.context.annotation.Primary;
import org.springframework.core.env.Environment;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;

@AutoConfigureMockMvc
@Import(AuthSecurityIT.AdjustableClockConfig.class)
@TestPropertySource(properties = {"whattocook.security.trusted-proxies=10.10.0.1,172.20.0.0/16"})
class AuthSecurityIT extends AbstractPostgresIT {

    static final class AdjustableClock extends Clock {
        private final AtomicReference<Instant> current =
                new AtomicReference<>(Instant.parse("2026-12-18T12:00:00Z"));

        void set(Instant instant) {
            current.set(instant);
        }

        void advance(Duration delta) {
            current.updateAndGet(now -> now.plus(delta));
        }

        @Override
        public ZoneId getZone() {
            return ZoneOffset.UTC;
        }

        @Override
        public Clock withZone(ZoneId zone) {
            return this;
        }

        @Override
        public Instant instant() {
            return current.get();
        }
    }

    @TestConfiguration
    static class AdjustableClockConfig {
        @Bean
        @Primary
        AdjustableClock adjustableAuthClock() {
            return new AdjustableClock();
        }
    }

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper objectMapper;
    @Autowired AdjustableClock clock;
    @Autowired JdbcTemplate jdbc;
    @Autowired Environment environment;

    @BeforeEach
    void resetClockAndEnableAdmin() {
        // Tiến xa hơn cửa sổ 5m/8h giữa các test để làm sạch trạng thái rate-limit mà không cần sleep.
        clock.advance(Duration.ofHours(12));
        jdbc.update("UPDATE admin_user SET enabled = TRUE WHERE username = 'admin'");
    }

    @Test
    void enforcesAdminPingSecurityMatrixCsrfProblemDetailHeadersAndNoCors() throws Exception {
        // 1. Không session -> 401 ProblemDetail JSON + security headers + không CORS
        MvcResult unauthGet = mvc.perform(get("/api/admin/ping").header(HttpHeaders.ORIGIN, "https://evil.example"))
                .andExpect(status().isUnauthorized())
                .andExpect(header().string("X-Content-Type-Options", "nosniff"))
                .andExpect(header().string("X-Frame-Options", "DENY"))
                .andExpect(header().string("Referrer-Policy", "strict-origin-when-cross-origin"))
                .andExpect(header().doesNotExist(HttpHeaders.ACCESS_CONTROL_ALLOW_ORIGIN))
                .andExpect(header().doesNotExist(HttpHeaders.ACCESS_CONTROL_ALLOW_CREDENTIALS))
                .andExpect(jsonPath("$.status").value(401))
                .andExpect(jsonPath("$.code").value("UNAUTHORIZED"))
                .andReturn();
        assertSafeProblemDetailBody(unauthGet.getResponse().getContentAsString());

        // 2. Session không đủ quyền (ROLE_USER) -> 403 ProblemDetail JSON
        Cookie csrf = fetchCsrfCookie();
        MvcResult wrongRoleGet = mvc.perform(get("/api/admin/ping").with(user("member").roles("USER")))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.status").value(403))
                .andExpect(jsonPath("$.code").value("FORBIDDEN"))
                .andReturn();
        assertSafeProblemDetailBody(wrongRoleGet.getResponse().getContentAsString());

        MvcResult wrongRolePost = mvc.perform(post("/api/admin/ping")
                        .with(user("member").roles("USER"))
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", csrf.getValue()))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.status").value(403))
                .andExpect(jsonPath("$.code").value("FORBIDDEN"))
                .andReturn();
        assertSafeProblemDetailBody(wrongRolePost.getResponse().getContentAsString());

        // 3. POST login thiếu CSRF -> 403 ProblemDetail JSON
        MvcResult loginNoCsrf = mvc.perform(post("/api/auth/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(loginJson("admin", DEFAULT_IT_LOGIN_VALUE)))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.status").value(403))
                .andExpect(jsonPath("$.code").value("FORBIDDEN"))
                .andReturn();
        assertSafeProblemDetailBody(loginNoCsrf.getResponse().getContentAsString());

        // 4. Đăng nhập thành công tạo phiên ROLE_ADMIN, nhưng POST /api/admin/ping thiếu/sai CSRF -> 403 ProblemDetail
        MockHttpSession adminSession = loginSession("admin", DEFAULT_IT_LOGIN_VALUE, "203.0.113.10");
        MvcResult adminPostNoCsrf = mvc.perform(post("/api/admin/ping").session(adminSession))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.status").value(403))
                .andExpect(jsonPath("$.code").value("FORBIDDEN"))
                .andReturn();
        assertSafeProblemDetailBody(adminPostNoCsrf.getResponse().getContentAsString());

        MvcResult adminPostWrongCsrf = mvc.perform(post("/api/admin/ping")
                        .session(adminSession)
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", "wrong-token"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("FORBIDDEN"))
                .andReturn();
        assertSafeProblemDetailBody(adminPostWrongCsrf.getResponse().getContentAsString());

        // 5. Đủ session ROLE_ADMIN + CSRF -> 200 OK
        mvc.perform(get("/api/admin/ping").session(adminSession))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.ok").value(true));

        mvc.perform(post("/api/admin/ping")
                        .session(adminSession)
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", csrf.getValue()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.ok").value(true));

        // 6. Ngoại lệ đọc POST /api/public/recipes/match vẫn hoạt động không cần CSRF (T07)
        mvc.perform(post("/api/public/recipes/match")
                        .header(HttpHeaders.ORIGIN, "https://evil.example")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"available\":[]}"))
                .andExpect(status().isOk())
                .andExpect(header().doesNotExist(HttpHeaders.ACCESS_CONTROL_ALLOW_ORIGIN));

        // 7. Đường dẫn có ký tự mã hóa (%20, %25) vẫn giữ đúng ProblemDetail 401/403 và instance gốc, không rơi vào /error
        for (String encodedPath : List.of("/api/admin/a%20b", "/api/admin/a%25b")) {
            MvcResult encoded401 = mvc.perform(get(java.net.URI.create(encodedPath)))
                    .andExpect(status().isUnauthorized())
                    .andExpect(jsonPath("$.status").value(401))
                    .andExpect(jsonPath("$.code").value("UNAUTHORIZED"))
                    .andExpect(jsonPath("$.instance").value(encodedPath))
                    .andReturn();
            assertSafeProblemDetailBody(encoded401.getResponse().getContentAsString());

            MvcResult encoded403 = mvc.perform(post(java.net.URI.create(encodedPath)))
                    .andExpect(status().isForbidden())
                    .andExpect(jsonPath("$.status").value(403))
                    .andExpect(jsonPath("$.code").value("FORBIDDEN"))
                    .andExpect(jsonPath("$.instance").value(encodedPath))
                    .andReturn();
            assertSafeProblemDetailBody(encoded403.getResponse().getContentAsString());
        }

        // Đường dẫn bị StrictHttpFirewall chặn (%2f) trả 400 ProblemDetail JSON, không rơi vào /error
        MvcResult rejected400 = mvc.perform(get(java.net.URI.create("/api/admin/a%2fb")))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.status").value(400))
                .andExpect(jsonPath("$.code").value("BAD_REQUEST"))
                .andReturn();
        assertSafeProblemDetailBody(rejected400.getResponse().getContentAsString());
    }

    @Test
    void returnsIdentical401ForUnknownUserWrongPasswordAndDisabledAccount() throws Exception {
        Cookie csrf = fetchCsrfCookie();

        String wrongUserBody = mvc.perform(post("/api/auth/login")
                        .with(req -> {
                            req.setRemoteAddr("198.51.100.11");
                            return req;
                        })
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(loginJson("khong-ton-tai", "w".repeat(16))))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("UNAUTHORIZED"))
                .andReturn()
                .getResponse()
                .getContentAsString();

        String wrongPassBody = mvc.perform(post("/api/auth/login")
                        .with(req -> {
                            req.setRemoteAddr("198.51.100.12");
                            return req;
                        })
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(loginJson("admin", "w".repeat(16))))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("UNAUTHORIZED"))
                .andReturn()
                .getResponse()
                .getContentAsString();

        assertThat(wrongUserBody).isEqualTo(wrongPassBody);
        assertSafeProblemDetailBody(wrongPassBody);

        jdbc.update("UPDATE admin_user SET enabled = FALSE WHERE username = 'admin'");
        String disabledBody = mvc.perform(post("/api/auth/login")
                        .with(req -> {
                            req.setRemoteAddr("198.51.100.13");
                            return req;
                        })
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(loginJson("admin", DEFAULT_IT_LOGIN_VALUE)))
                .andExpect(status().isUnauthorized())
                .andReturn()
                .getResponse()
                .getContentAsString();
        assertThat(disabledBody).isEqualTo(wrongPassBody);
    }

    @Test
    void rotatesSessionIdOnLoginAndInvalidatesSessionOnLogout() throws Exception {
        Cookie csrf = fetchCsrfCookie();
        MockHttpSession preLoginSession = new MockHttpSession();
        String preLoginSessionId = preLoginSession.getId();

        MvcResult loginRes = mvc.perform(post("/api/auth/login")
                        .session(preLoginSession)
                        .with(req -> {
                            req.setRemoteAddr("198.51.100.20");
                            return req;
                        })
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(loginJson("admin", DEFAULT_IT_LOGIN_VALUE)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.username").value("admin"))
                .andExpect(jsonPath("$.roles[0]").value("ROLE_ADMIN"))
                .andReturn();

        MockHttpSession postLoginSession = (MockHttpSession) loginRes.getRequest().getSession(false);
        assertThat(postLoginSession).isNotNull();
        assertThat(postLoginSession.getId()).isNotEqualTo(preLoginSessionId);

        mvc.perform(get("/api/auth/me").session(postLoginSession))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.username").value("admin"))
                .andExpect(jsonPath("$.roles[0]").value("ROLE_ADMIN"));

        // POST logout thiếu hoặc sai CSRF -> 403 ProblemDetail, không hủy phiên đang có
        MvcResult logoutNoCsrf = mvc.perform(post("/api/auth/logout").session(postLoginSession))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.status").value(403))
                .andExpect(jsonPath("$.code").value("FORBIDDEN"))
                .andReturn();
        assertSafeProblemDetailBody(logoutNoCsrf.getResponse().getContentAsString());
        assertThat(postLoginSession.isInvalid()).isFalse();

        mvc.perform(post("/api/auth/logout")
                        .session(postLoginSession)
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", csrf.getValue()))
                .andExpect(status().isNoContent())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"));

        assertThat(postLoginSession.isInvalid()).isTrue();

        mvc.perform(get("/api/auth/me").session(postLoginSession)).andExpect(status().isUnauthorized());
        mvc.perform(get("/api/admin/ping").session(postLoginSession)).andExpect(status().isUnauthorized());
    }

    @Test
    void enforcesUsernameAndIpRateLimitsAndDefeatsXForwardedForSpoofing() throws Exception {
        Cookie csrf = fetchCsrfCookie();

        // 1. 5 lần sai/5 phút cùng username từ các IP khác nhau -> lần thứ 6 trả 429 ProblemDetail + Retry-After
        for (int i = 0; i < 5; i++) {
            int idx = i;
            mvc.perform(post("/api/auth/login")
                            .with(req -> {
                                req.setRemoteAddr("198.51.100." + (30 + idx));
                                return req;
                            })
                            .cookie(csrf)
                            .header("X-XSRF-TOKEN", csrf.getValue())
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(loginJson("admin", "w".repeat(16))))
                    .andExpect(status().isUnauthorized());
        }

        MvcResult userLimited = mvc.perform(post("/api/auth/login")
                        .with(req -> {
                            req.setRemoteAddr("198.51.100.90");
                            return req;
                        })
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(loginJson("admin", DEFAULT_IT_LOGIN_VALUE)))
                .andExpect(status().isTooManyRequests())
                .andExpect(header().exists(HttpHeaders.RETRY_AFTER))
                .andExpect(jsonPath("$.status").value(429))
                .andExpect(jsonPath("$.code").value("TOO_MANY_REQUESTS"))
                .andReturn();
        assertThat(Long.parseLong(userLimited.getResponse().getHeader(HttpHeaders.RETRY_AFTER)))
                .isBetween(1L, 300L);
        assertSafeProblemDetailBody(userLimited.getResponse().getContentAsString());

        // Hết cửa sổ 5 phút -> đăng nhập lại thành công (không khóa vĩnh viễn, lần thành công không tăng đếm lỗi)
        clock.advance(Duration.ofMinutes(5));
        mvc.perform(post("/api/auth/login")
                        .with(req -> {
                            req.setRemoteAddr("198.51.100.90");
                            return req;
                        })
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(loginJson("admin", DEFAULT_IT_LOGIN_VALUE)))
                .andExpect(status().isOk());

        // 2. SEC-55 ca (1): remoteAddr KHÔNG thuộc proxy tin cậy (203.0.113.77) đổi X-Forwarded-For ngẫu nhiên mỗi request
        // với 20 username khác nhau -> vẫn gộp theo remoteAddr và chạm 429 ở lần 21.
        for (int i = 0; i < 20; i++) {
            int idx = i;
            mvc.perform(post("/api/auth/login")
                            .with(req -> {
                                req.setRemoteAddr("203.0.113.77");
                                return req;
                            })
                            .header("X-Forwarded-For", "192.0.2." + (idx + 1))
                            .cookie(csrf)
                            .header("X-XSRF-TOKEN", csrf.getValue())
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(loginJson("probe-untrusted-" + idx, "w".repeat(16))))
                    .andExpect(status().isUnauthorized());
        }
        mvc.perform(post("/api/auth/login")
                        .with(req -> {
                            req.setRemoteAddr("203.0.113.77");
                            return req;
                        })
                        .header("X-Forwarded-For", "192.0.2.250")
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(loginJson("probe-untrusted-20", "w".repeat(16))))
                .andExpect(status().isTooManyRequests())
                .andExpect(header().exists(HttpHeaders.RETRY_AFTER))
                .andExpect(jsonPath("$.code").value("TOO_MANY_REQUESTS"));

        // 3. SEC-55 ca (2): kết nối từ proxy tin cậy (10.10.0.1) nhưng client chèn IP giả ngẫu nhiên ở đầu X-Forwarded-For
        // (X-Forwarded-For: 1.2.3.<rand>, 198.51.100.200) -> vẫn tính theo 198.51.100.200 và chạm 429 ở lần 21.
        for (int i = 0; i < 20; i++) {
            int idx = i;
            mvc.perform(post("/api/auth/login")
                            .with(req -> {
                                req.setRemoteAddr("10.10.0.1");
                                return req;
                            })
                            .header("X-Forwarded-For", "1.2.3." + (idx + 1) + ", 198.51.100.200")
                            .cookie(csrf)
                            .header("X-XSRF-TOKEN", csrf.getValue())
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(loginJson("probe-trusted-" + idx, "w".repeat(16))))
                    .andExpect(status().isUnauthorized());
        }
        mvc.perform(post("/api/auth/login")
                        .with(req -> {
                            req.setRemoteAddr("10.10.0.1");
                            return req;
                        })
                        .header("X-Forwarded-For", "1.2.3.254, 198.51.100.200")
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(loginJson("probe-trusted-20", "w".repeat(16))))
                .andExpect(status().isTooManyRequests())
                .andExpect(header().exists(HttpHeaders.RETRY_AFTER))
                .andExpect(jsonPath("$.code").value("TOO_MANY_REQUESTS"));

        // IP thật khác qua cùng proxy tin cậy vẫn không bị ảnh hưởng
        mvc.perform(post("/api/auth/login")
                        .with(req -> {
                            req.setRemoteAddr("10.10.0.1");
                            return req;
                        })
                        .header("X-Forwarded-For", "198.51.100.201")
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(loginJson("admin", DEFAULT_IT_LOGIN_VALUE)))
                .andExpect(status().isOk());
    }

    @Test
    void enforcesConfiguredAbsoluteSessionTimeoutEvenWhenActiveAndRevokesDisabledAdminImmediately()
            throws Exception {
        assertThat(environment.getProperty("server.servlet.session.timeout")).isEqualTo("30m");
        assertThat(environment.getProperty("whattocook.auth.session-absolute-timeout"))
                .isEqualTo("8h");

        MockHttpSession session = loginSession("admin", DEFAULT_IT_LOGIN_VALUE, "203.0.113.50");

        // Gọi định kỳ mỗi 20 phút (< idle 30m) suốt 7 giờ 40 phút + mốc 7 giờ 59 phút -> vẫn 200 OK
        for (int step = 0; step < 23; step++) {
            clock.advance(Duration.ofMinutes(20));
            mvc.perform(get("/api/admin/ping").session(session)).andExpect(status().isOk());
        }
        clock.advance(Duration.ofMinutes(19));
        mvc.perform(get("/api/auth/me").session(session)).andExpect(status().isOk());

        // Chạm đúng mốc tuyệt đối 8 giờ kể từ lúc login -> hủy session và trả 401 ProblemDetail
        clock.advance(Duration.ofMinutes(1));
        MvcResult expiredRes = mvc.perform(get("/api/admin/ping").session(session))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.status").value(401))
                .andExpect(jsonPath("$.code").value("UNAUTHORIZED"))
                .andReturn();
        assertThat(session.isInvalid()).isTrue();
        assertSafeProblemDetailBody(expiredRes.getResponse().getContentAsString());

        // SEC-12 (idle timeout): phiên không hoạt động quá 30 phút bị hủy ngay ở request kế tiếp (không cần sleep thật)
        MockHttpSession idleSession = loginSession("admin", DEFAULT_IT_LOGIN_VALUE, "203.0.113.52");
        clock.advance(Duration.ofMinutes(29).plusSeconds(59));
        mvc.perform(get("/api/auth/me").session(idleSession)).andExpect(status().isOk());
        clock.advance(Duration.ofMinutes(29).plusSeconds(59));
        mvc.perform(get("/api/admin/ping").session(idleSession)).andExpect(status().isOk());
        clock.advance(Duration.ofMinutes(30));
        MvcResult idleExpiredRes = mvc.perform(get("/api/admin/ping").session(idleSession))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.status").value(401))
                .andExpect(jsonPath("$.code").value("UNAUTHORIZED"))
                .andReturn();
        assertThat(idleSession.isInvalid()).isTrue();
        assertSafeProblemDetailBody(idleExpiredRes.getResponse().getContentAsString());

        // SEC-22: phiên mới đang hoạt động nhưng tài khoản bị đặt enabled=false trong DB -> request kế tiếp bị chặn ngay
        MockHttpSession activeSession = loginSession("admin", DEFAULT_IT_LOGIN_VALUE, "203.0.113.51");
        mvc.perform(get("/api/admin/ping").session(activeSession)).andExpect(status().isOk());

        jdbc.update("UPDATE admin_user SET enabled = FALSE WHERE username = 'admin'");
        mvc.perform(get("/api/admin/ping").session(activeSession))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("UNAUTHORIZED"));
        assertThat(activeSession.isInvalid()).isTrue();
    }

    private Cookie fetchCsrfCookie() throws Exception {
        MvcResult csrfRes = mvc.perform(get("/api/auth/csrf"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.headerName").value("X-XSRF-TOKEN"))
                .andExpect(jsonPath("$.token").isNotEmpty())
                .andReturn();
        Cookie cookie = csrfRes.getResponse().getCookie("XSRF-TOKEN");
        assertThat(cookie).isNotNull();
        assertThat(cookie.getValue()).isNotBlank();
        return cookie;
    }

    private MockHttpSession loginSession(String username, String rawPass, String remoteAddr) throws Exception {
        Cookie csrf = fetchCsrfCookie();
        MvcResult res = mvc.perform(post("/api/auth/login")
                        .with(req -> {
                            req.setRemoteAddr(remoteAddr);
                            return req;
                        })
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(loginJson(username, rawPass)))
                .andExpect(status().isOk())
                .andReturn();
        MockHttpSession session = (MockHttpSession) res.getRequest().getSession(false);
        assertThat(session).isNotNull();
        return session;
    }

    private String loginJson(String username, String password) throws Exception {
        return objectMapper.writeValueAsString(Map.of("username", username, "password", password));
    }

    private void assertSafeProblemDetailBody(String rawBody) throws Exception {
        assertThat(rawBody)
                .doesNotContain(
                        "com.whattocook",
                        "org.springframework",
                        "jakarta.servlet",
                        "Exception",
                        "StackTrace",
                        "/Users/",
                        DEFAULT_IT_LOGIN_VALUE);
        JsonNode tree = objectMapper.readTree(rawBody);
        assertThat(tree.has("trace")).isFalse();
        assertThat(tree.has("exception")).isFalse();
        assertThat(tree.path("code").asText()).isNotBlank();
        for (String field : List.of("type", "title", "status", "detail", "instance", "code")) {
            assertThat(tree.has(field)).as("ProblemDetail field %s", field).isTrue();
        }
    }
}
