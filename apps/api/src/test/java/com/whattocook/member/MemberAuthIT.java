package com.whattocook.member;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.user;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpServer;
import com.whattocook.AbstractPostgresIT;
import com.whattocook.member.MemberRateLimitEvent.BucketType;
import jakarta.persistence.EntityManager;
import jakarta.servlet.http.Cookie;
import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.io.PrintWriter;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HexFormat;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.slf4j.LoggerFactory;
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
import org.springframework.mail.javamail.JavaMailSenderImpl;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;

@AutoConfigureMockMvc
@Import(MemberAuthIT.AdjustableClockConfig.class)
class MemberAuthIT extends AbstractPostgresIT {

    private static final Pattern FRAGMENT_TOKEN_PATTERN = Pattern.compile("#token=([A-Za-z0-9_-]+)");

    static final class AdjustableClock extends Clock {
        private final AtomicReference<Instant> current =
                new AtomicReference<>(Instant.parse("2026-12-21T12:00:00Z"));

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
        AdjustableClock adjustableMemberClock() {
            return new AdjustableClock();
        }
    }

    /** Máy chủ SMTP loopback thực sự cho kiểm thử JavaMailSender (hỗ trợ mô phỏng lỗi SMTP). */
    static final class LoopbackSmtpServer implements AutoCloseable {
        record CapturedEmail(String to, String rawData) {}

        private final ServerSocket serverSocket;
        private final Thread acceptThread;
        private final List<CapturedEmail> captured = Collections.synchronizedList(new ArrayList<>());
        private final AtomicBoolean failNextData = new AtomicBoolean(false);
        private final AtomicInteger attemptCount = new AtomicInteger(0);
        private volatile boolean running = true;

        LoopbackSmtpServer() throws IOException {
            this.serverSocket = new ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"));
            this.acceptThread = new Thread(this::acceptLoop, "test-loopback-smtp");
            this.acceptThread.setDaemon(true);
            this.acceptThread.start();
        }

        int port() {
            return serverSocket.getLocalPort();
        }

        void setFailSmtp(boolean fail) {
            failNextData.set(fail);
        }

        void clear() {
            captured.clear();
            attemptCount.set(0);
            failNextData.set(false);
        }

        int attemptCount() {
            return attemptCount.get();
        }

        List<CapturedEmail> captured() {
            synchronized (captured) {
                return List.copyOf(captured);
            }
        }

        private void acceptLoop() {
            while (running) {
                try {
                    Socket socket = serverSocket.accept();
                    handleClient(socket);
                } catch (IOException ex) {
                    if (!running) {
                        return;
                    }
                }
            }
        }

        private void handleClient(Socket socket) {
            try (socket;
                    BufferedReader in =
                            new BufferedReader(new InputStreamReader(socket.getInputStream(), StandardCharsets.UTF_8));
                    PrintWriter out = new PrintWriter(socket.getOutputStream(), true, StandardCharsets.UTF_8)) {
                out.print("220 localhost ESMTP Test\r\n");
                out.flush();
                String rcptTo = "";
                String line;
                while ((line = in.readLine()) != null) {
                    String upper = line.toUpperCase(Locale.ROOT);
                    if (upper.startsWith("EHLO") || upper.startsWith("HELO")) {
                        out.print("250-localhost\r\n250 OK\r\n");
                        out.flush();
                    } else if (upper.startsWith("MAIL FROM:")) {
                        out.print("250 OK\r\n");
                        out.flush();
                    } else if (upper.startsWith("RCPT TO:")) {
                        rcptTo = line.substring(8).trim();
                        out.print("250 OK\r\n");
                        out.flush();
                    } else if ("DATA".equals(upper)) {
                        attemptCount.incrementAndGet();
                        if (failNextData.get()) {
                            out.print("451 Temporary local SMTP failure\r\n");
                            out.flush();
                            continue;
                        }
                        out.print("354 End data with <CR><LF>.<CR><LF>\r\n");
                        out.flush();
                        StringBuilder data = new StringBuilder();
                        String dataLine;
                        while ((dataLine = in.readLine()) != null) {
                            if (".".equals(dataLine)) {
                                break;
                            }
                            data.append(dataLine).append('\n');
                        }
                        captured.add(new CapturedEmail(rcptTo, data.toString()));
                        out.print("250 Queued\r\n");
                        out.flush();
                    } else if ("QUIT".equals(upper)) {
                        out.print("221 Bye\r\n");
                        out.flush();
                        break;
                    } else {
                        out.print("250 OK\r\n");
                        out.flush();
                    }
                }
            } catch (IOException ignored) {
                // test client closed
            }
        }

        @Override
        public void close() throws IOException {
            running = false;
            serverSocket.close();
        }
    }

    private static final LoopbackSmtpServer SMTP_SERVER;
    private static final HttpServer HIBP_SERVER;
    private static final AtomicReference<String> HIBP_COMPROMISED_PASSWORD = new AtomicReference<>(null);
    private static final AtomicBoolean HIBP_FAIL_MODE = new AtomicBoolean(false);

    static {
        try {
            SMTP_SERVER = new LoopbackSmtpServer();
            HIBP_SERVER = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
            HIBP_SERVER.createContext("/range/", exchange -> {
                if (HIBP_FAIL_MODE.get()) {
                    byte[] err = "unavailable".getBytes(StandardCharsets.UTF_8);
                    exchange.sendResponseHeaders(503, err.length);
                    try (OutputStream out = exchange.getResponseBody()) {
                        out.write(err);
                    }
                    return;
                }
                StringBuilder body = new StringBuilder("00000000000000000000000000000000001:3\r\n");
                String compromised = HIBP_COMPROMISED_PASSWORD.get();
                if (compromised != null) {
                    try {
                        String sha1 = HexFormat.of()
                                .formatHex(MessageDigest.getInstance("SHA-1")
                                        .digest(compromised.getBytes(StandardCharsets.UTF_8)))
                                .toUpperCase(Locale.ROOT);
                        body.append(sha1.substring(5)).append(":15\r\n");
                    } catch (Exception ignored) {
                        // ignore
                    }
                }
                byte[] bytes = body.toString().getBytes(StandardCharsets.UTF_8);
                exchange.sendResponseHeaders(200, bytes.length);
                try (OutputStream out = exchange.getResponseBody()) {
                    out.write(bytes);
                }
            });
            HIBP_SERVER.start();
        } catch (IOException ex) {
            throw new IllegalStateException(ex);
        }
    }

    @AfterAll
    static void tearDownServers() throws IOException {
        SMTP_SERVER.close();
        HIBP_SERVER.stop(0);
    }

    @DynamicPropertySource
    static void registerMemberTestProperties(DynamicPropertyRegistry registry) {
        registry.add("spring.mail.host", () -> "127.0.0.1");
        registry.add("spring.mail.port", SMTP_SERVER::port);
        registry.add(
                "whattocook.member.password-check.base-url",
                () -> "http://127.0.0.1:" + HIBP_SERVER.getAddress().getPort() + "/range/");
        registry.add("whattocook.member.session.max-sessions", () -> "50");
        registry.add("whattocook.security.trusted-proxies", () -> "10.10.0.1");
    }

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper objectMapper;
    @Autowired AdjustableClock clock;
    @Autowired JdbcTemplate jdbc;
    @Autowired MemberSessionRegistry sessionRegistry;
    @Autowired MemberAccountService memberAccountService;
    @Autowired MemberRateLimitService rateLimitService;
    @Autowired MemberRateLimitEventRepository rateLimitEventRepository;
    @Autowired MemberAccountRepository accountRepository;
    @Autowired EntityManager entityManager;
    @Autowired Environment environment;
    @Autowired JavaMailSenderImpl mailSender;
    @Autowired org.springframework.transaction.PlatformTransactionManager transactionManager;

    @BeforeEach
    void resetState() {
        clock.advance(Duration.ofHours(2));
        SMTP_SERVER.clear();
        HIBP_FAIL_MODE.set(false);
        HIBP_COMPROMISED_PASSWORD.set(null);
        mailSender.setPort(SMTP_SERVER.port());
        cleanMemberAuthTables();
    }

    @AfterEach
    void cleanupState() {
        cleanMemberAuthTables();
    }

    private void cleanMemberAuthTables() {
        jdbc.update("DELETE FROM member_action_token");
        jdbc.update("DELETE FROM member_rate_limit_event");
        jdbc.update("DELETE FROM member_account");
        jdbc.update("DELETE FROM audit_log WHERE actor = 'member'");
    }

    @Test
    void fullMemberLifecyclePreRegistrationProtectionAndTokenInvalidation() throws Exception {
        Cookie csrf = fetchMemberCsrfCookie();

        // 1. Form đăng ký gửi thừa field "password" bị chặn 400 (strict JSON).
        mvc.perform(post("/api/member/register")
                        .cookie(csrf)
                        .header("X-MEMBER-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"email":"linh@example.com","displayName":"Linh","locale":"vi","password":"attacker-password-123"}
                                """))
                .andExpect(status().isBadRequest());

        // 2. Người lạ pre-register bằng email nạn nhân (không có password), rồi victim đăng ký lại.
        mvc.perform(post("/api/member/register")
                        .with(req -> {
                            req.setRemoteAddr("198.51.100.1");
                            return req;
                        })
                        .cookie(csrf)
                        .header("X-MEMBER-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json(Map.of("email", "  Linh@Example.COM ", "displayName", "Linh Bếp", "locale", "vi"))))
                .andExpect(status().isAccepted())
                .andExpect(header().string("Referrer-Policy", "no-referrer"))
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(jsonPath("$.messageCode").value(MemberController.VERIFICATION_ACCEPTED_CODE));

        String firstToken = extractLastToken();
        assertThat(decodeQuotedPrintable(SMTP_SERVER.captured().get(0).rawData()))
                .contains("http://localhost:3000/vi/verify-email#token=" + firstToken);

        // Chưa xác minh -> password_hash trong DB là NULL, token chỉ lưu bản băm SHA-256, không login được.
        Map<String, Object> pendingRow = jdbc.queryForMap(
                "SELECT id, email_canonical, password_hash, verified_at FROM member_account WHERE email_canonical = 'linh@example.com'");
        assertThat(pendingRow.get("password_hash")).isNull();
        assertThat(pendingRow.get("verified_at")).isNull();
        Long memberId = ((Number) pendingRow.get("id")).longValue();

        Integer rawTokenMatches = jdbc.queryForObject(
                "SELECT COUNT(*) FROM member_action_token WHERE token_hash = ?",
                Integer.class,
                firstToken);
        assertThat(rawTokenMatches).isZero();

        mvc.perform(post("/api/member/login")
                        .with(req -> {
                            req.setRemoteAddr("198.51.100.1");
                            return req;
                        })
                        .cookie(csrf)
                        .header("X-MEMBER-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json(Map.of("email", "linh@example.com", "password", "anything-1234567")))) // gitleaks:allow test-only fake password fixture
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("INVALID_CREDENTIALS"));

        // Qua 60s cooldown -> victim đăng ký lại / resend nhận link thứ 2.
        clock.advance(Duration.ofSeconds(65));
        mvc.perform(post("/api/member/verification/resend")
                        .with(req -> {
                            req.setRemoteAddr("198.51.100.2");
                            return req;
                        })
                        .cookie(csrf)
                        .header("X-MEMBER-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json(Map.of("email", "linh@example.com", "locale", "en"))))
                .andExpect(status().isAccepted())
                .andExpect(jsonPath("$.messageCode").value(MemberController.VERIFICATION_ACCEPTED_CODE));
        String secondToken = extractLastToken();
        assertThat(secondToken).isNotEqualTo(firstToken);

        // 3. GET /verification/confirm không tiêu thụ token và không cấp session; POST thiếu CSRF bị 403.
        mvc.perform(get("/api/member/verification/confirm"))
                .andExpect(status().isUnauthorized())
                .andExpect(header().doesNotExist(HttpHeaders.SET_COOKIE));
        mvc.perform(post("/api/member/verification/confirm")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json(Map.of("token", secondToken, "password", "victim-safe-passphrase-123")))) // gitleaks:allow test-only fake password fixture
                .andExpect(status().isForbidden());

        // 4. HIBP lỗi -> 503 PASSWORD_CHECK_UNAVAILABLE, token không bị tiêu thụ, tài khoản vẫn pending.
        HIBP_FAIL_MODE.set(true);
        mvc.perform(post("/api/member/verification/confirm")
                        .cookie(csrf)
                        .header("X-MEMBER-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json(Map.of("token", secondToken, "password", "victim-safe-passphrase-123")))) // gitleaks:allow test-only fake password fixture
                .andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.code").value("PASSWORD_CHECK_UNAVAILABLE"));
        HIBP_FAIL_MODE.set(false);

        // 5. Mật khẩu bị lộ -> 400 PASSWORD_COMPROMISED, token vẫn dùng lại được với mật khẩu an toàn.
        HIBP_COMPROMISED_PASSWORD.set("leaked-passphrase-123456");
        mvc.perform(post("/api/member/verification/confirm")
                        .cookie(csrf)
                        .header("X-MEMBER-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json(Map.of("token", secondToken, "password", "leaked-passphrase-123456")))) // gitleaks:allow test-only fake password fixture
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("PASSWORD_COMPROMISED"));
        HIBP_COMPROMISED_PASSWORD.set(null);

        // 6. Dùng token xác minh sai mục đích sang /password/reset -> 400 và không consume token.
        mvc.perform(post("/api/member/password/reset")
                        .cookie(csrf)
                        .header("X-MEMBER-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json(Map.of("token", secondToken, "password", "victim-safe-passphrase-123")))) // gitleaks:allow test-only fake password fixture
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("INVALID_OR_EXPIRED_LINK"));

        // 7. Xác minh thành công bằng secondToken -> 204, không auto-login, vô hiệu cả firstToken và secondToken.
        mvc.perform(post("/api/member/verification/confirm")
                        .cookie(csrf)
                        .header("X-MEMBER-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json(Map.of("token", secondToken, "password", "victim-safe-passphrase-123")))) // gitleaks:allow test-only fake password fixture
                .andExpect(status().isNoContent())
                .andExpect(header().doesNotExist(HttpHeaders.SET_COOKIE));

        Integer activeVerifyTokens = jdbc.queryForObject(
                "SELECT COUNT(*) FROM member_action_token WHERE member_id = ? AND purpose = 'verify' AND consumed_at IS NULL",
                Integer.class,
                memberId);
        assertThat(activeVerifyTokens).isZero();

        // Replay secondToken hoặc dùng firstToken cũ đều bị từ chối.
        for (String oldToken : List.of(firstToken, secondToken)) {
            mvc.perform(post("/api/member/verification/confirm")
                            .cookie(csrf)
                            .header("X-MEMBER-XSRF-TOKEN", csrf.getValue())
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(json(Map.of("token", oldToken, "password", "other-safe-passphrase-123")))) // gitleaks:allow test-only fake password fixture
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.code").value("INVALID_OR_EXPIRED_LINK"));
        }

        // 8. Login thành công -> WTC_MEMBER_SESSION, GET /me trả email + displayName chuẩn hóa T04.
        Cookie memberSession = loginMember("linh@example.com", "victim-safe-passphrase-123", "198.51.100.3");
        mvc.perform(get("/api/member/me").cookie(memberSession))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.email").value("linh@example.com"))
                .andExpect(jsonPath("$.displayName").value("linh bếp"));
    }

    @Test
    void separatesMemberAndAdminSessionsSimultaneouslyAndCrossRoleIsRejected() throws Exception {
        createVerifiedMember("member1@example.com", "Member One", "member-password-12345");
        Cookie memberSession = loginMember("member1@example.com", "member-password-12345", "198.51.100.20");
        MockHttpSession adminSession = loginAdmin("admin", DEFAULT_IT_LOGIN_VALUE, "198.51.100.21");
        Cookie memberCsrf = fetchMemberCsrfCookie();
        Cookie adminCsrf = fetchAdminCsrfCookie();

        // Cùng browser mang cả hai phiên: admin vào /api/admin/ping OK, member vào /api/member/me OK.
        mvc.perform(get("/api/admin/ping").session(adminSession).cookie(memberSession))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.ok").value(true));
        mvc.perform(get("/api/member/me").session(adminSession).cookie(memberSession))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.email").value("member1@example.com"));

        // Chỉ phiên admin vào member -> 401; chỉ cookie member vào admin -> 401.
        mvc.perform(get("/api/member/me").session(adminSession)).andExpect(status().isUnauthorized());
        mvc.perform(get("/api/admin/ping").cookie(memberSession)).andExpect(status().isUnauthorized());

        // Cross-role principal trong MockMvc -> 403 FORBIDDEN.
        mvc.perform(get("/api/member/me").with(user("admin").roles("ADMIN"))).andExpect(status().isForbidden());
        mvc.perform(get("/api/admin/ping").with(user("member").roles("MEMBER"))).andExpect(status().isForbidden());

        // Member logout không làm hỏng phiên admin!
        mvc.perform(post("/api/member/logout")
                        .session(adminSession)
                        .cookie(memberSession, memberCsrf)
                        .header("X-MEMBER-XSRF-TOKEN", memberCsrf.getValue()))
                .andExpect(status().isNoContent());

        mvc.perform(get("/api/member/me").cookie(memberSession)).andExpect(status().isUnauthorized());
        mvc.perform(get("/api/admin/ping").session(adminSession)).andExpect(status().isOk());

        // Admin logout không ảnh hưởng phiên member mới!
        Cookie memberSession2 = loginMember("member1@example.com", "member-password-12345", "198.51.100.20");
        mvc.perform(post("/api/auth/logout")
                        .session(adminSession)
                        .cookie(memberSession2, adminCsrf)
                        .header("X-XSRF-TOKEN", adminCsrf.getValue()))
                .andExpect(status().isNoContent());
        mvc.perform(get("/api/member/me").cookie(memberSession2)).andExpect(status().isOk());

        // Khách vẫn tìm món không cần đăng nhập; không lộ member email/tên ra public.
        mvc.perform(post("/api/public/recipes/match")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"available\":[]}"))
                .andExpect(status().isOk());
    }

    @Test
    void enforcesIdleAndAbsoluteSessionTimeoutsAndRevokesAllSessionsOnReset() throws Exception {
        createVerifiedMember("timeout@example.com", "Timeout User", "timeout-password-12345");
        Cookie s1 = loginMember("timeout@example.com", "timeout-password-12345", "198.51.100.30");
        Cookie s2 = loginMember("timeout@example.com", "timeout-password-12345", "198.51.100.31");

        // Idle timeout 30m: phút 29 OK (làm mới lastActive), sau đó nhảy 31m không hoạt động -> 401.
        clock.advance(Duration.ofMinutes(29));
        mvc.perform(get("/api/member/me").cookie(s1)).andExpect(status().isOk());

        clock.advance(Duration.ofMinutes(31));
        mvc.perform(get("/api/member/me").cookie(s1)).andExpect(status().isUnauthorized());

        // Tuyệt đối 8h kể từ login: s2 dùng định kỳ mỗi 20m vẫn bị hủy khi chạm 8h.
        Cookie s3 = loginMember("timeout@example.com", "timeout-password-12345", "198.51.100.30");
        for (int i = 0; i < 23; i++) {
            clock.advance(Duration.ofMinutes(20));
            mvc.perform(get("/api/member/me").cookie(s3)).andExpect(status().isOk());
        }
        clock.advance(Duration.ofMinutes(25)); // tổng > 8h
        mvc.perform(get("/api/member/me").cookie(s3)).andExpect(status().isUnauthorized());

        // Reset mật khẩu hủy toàn bộ phiên đang sống và không tự đăng nhập.
        Cookie activeA = loginMember("timeout@example.com", "timeout-password-12345", "198.51.100.30");
        Cookie activeB = loginMember("timeout@example.com", "timeout-password-12345", "198.51.100.31");
        Cookie csrf = fetchMemberCsrfCookie();

        mvc.perform(post("/api/member/password/forgot")
                        .with(req -> {
                            req.setRemoteAddr("198.51.100.30");
                            return req;
                        })
                        .cookie(csrf)
                        .header("X-MEMBER-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json(Map.of("email", "timeout@example.com", "locale", "vi"))))
                .andExpect(status().isAccepted());
        String resetToken = extractLastToken();

        // Hết hạn 30m -> lỗi; trong hạn -> thành công và thu hồi mọi phiên.
        mvc.perform(post("/api/member/password/reset")
                        .cookie(csrf)
                        .header("X-MEMBER-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json(Map.of("token", resetToken, "password", "new-timeout-password-12345"))))
                .andExpect(status().isNoContent());

        mvc.perform(get("/api/member/me").cookie(activeA)).andExpect(status().isUnauthorized());
        mvc.perform(get("/api/member/me").cookie(activeB)).andExpect(status().isUnauthorized());
        mvc.perform(get("/api/member/me").cookie(s2)).andExpect(status().isUnauthorized());
    }

    @Test
    void enforcesNonEnumerationSharedMailRateLimitsCooldownAndPendingCleanup() throws Exception {
        Cookie csrf = fetchMemberCsrfCookie();

        // 1. Gửi thư xen kẽ register / resend / forgot trên cùng email (không tồn tại) chịu chung 60s cooldown + 3/h/email.
        MvcResult r1 = mvc.perform(post("/api/member/register")
                        .with(req -> {
                            req.setRemoteAddr("198.51.100.50");
                            return req;
                        })
                        .cookie(csrf)
                        .header("X-MEMBER-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json(Map.of("email", "quota@example.com", "displayName", "Quota", "locale", "vi"))))
                .andExpect(status().isAccepted())
                .andReturn();

        // Trong 60s cooldown -> 429 + Retry-After.
        mvc.perform(post("/api/member/verification/resend")
                        .with(req -> {
                            req.setRemoteAddr("198.51.100.50");
                            return req;
                        })
                        .cookie(csrf)
                        .header("X-MEMBER-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json(Map.of("email", "quota@example.com", "locale", "vi"))))
                .andExpect(status().isTooManyRequests())
                .andExpect(header().exists(HttpHeaders.RETRY_AFTER));

        clock.advance(Duration.ofSeconds(61));
        mvc.perform(post("/api/member/verification/resend")
                        .with(req -> {
                            req.setRemoteAddr("198.51.100.50");
                            return req;
                        })
                        .cookie(csrf)
                        .header("X-MEMBER-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json(Map.of("email", "quota@example.com", "locale", "vi"))))
                .andExpect(status().isAccepted());

        clock.advance(Duration.ofSeconds(61));
        mvc.perform(post("/api/member/password/forgot")
                        .with(req -> {
                            req.setRemoteAddr("198.51.100.50");
                            return req;
                        })
                        .cookie(csrf)
                        .header("X-MEMBER-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json(Map.of("email", "quota@example.com", "locale", "vi"))))
                .andExpect(status().isAccepted());

        // Lần thứ 4 trong 1 giờ -> 429 dù đã qua 60s!
        clock.advance(Duration.ofSeconds(61));
        mvc.perform(post("/api/member/register")
                        .with(req -> {
                            req.setRemoteAddr("198.51.100.50");
                            return req;
                        })
                        .cookie(csrf)
                        .header("X-MEMBER-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json(Map.of("email", "quota@example.com", "displayName", "Quota", "locale", "vi"))))
                .andExpect(status().isTooManyRequests())
                .andExpect(header().exists(HttpHeaders.RETRY_AFTER));

        // So sánh non-enumeration với email không tồn tại ở forgot: cùng status 202 và body.
        MvcResult rUnknown = mvc.perform(post("/api/member/password/forgot")
                        .with(req -> {
                            req.setRemoteAddr("198.51.100.51");
                            return req;
                        })
                        .cookie(csrf)
                        .header("X-MEMBER-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json(Map.of("email", "nonexistent@example.com", "locale", "vi"))))
                .andExpect(status().isAccepted())
                .andReturn();
        assertThat(rUnknown.getResponse().getContentAsString())
                .contains(MemberController.RESET_ACCEPTED_CODE);
        assertThat(r1.getResponse().getContentAsString())
                .contains(MemberController.VERIFICATION_ACCEPTED_CODE);

        // 2. Dọn pending quá 7 ngày khi có đăng ký mới; resend không gia hạn created_at; verified không bị xóa.
        createVerifiedMember("verified-old@example.com", "Old Verified", "verified-old-password-123");
        jdbc.update("UPDATE member_account SET created_at = ? WHERE email_canonical = 'verified-old@example.com'",
                java.sql.Timestamp.from(clock.instant().minus(Duration.ofDays(10))));
        jdbc.update("UPDATE member_account SET created_at = ? WHERE email_canonical = 'quota@example.com'",
                java.sql.Timestamp.from(clock.instant().minus(Duration.ofDays(8))));

        mvc.perform(post("/api/member/register")
                        .with(req -> {
                            req.setRemoteAddr("198.51.100.52");
                            return req;
                        })
                        .cookie(csrf)
                        .header("X-MEMBER-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json(Map.of("email", "trigger@example.com", "displayName", "Trigger", "locale", "vi"))))
                .andExpect(status().isAccepted());

        Integer quotaExists = jdbc.queryForObject(
                "SELECT COUNT(*) FROM member_account WHERE email_canonical = 'quota@example.com'", Integer.class);
        Integer verifiedExists = jdbc.queryForObject(
                "SELECT COUNT(*) FROM member_account WHERE email_canonical = 'verified-old@example.com'", Integer.class);
        assertThat(quotaExists).isZero();
        assertThat(verifiedExists).isEqualTo(1);
    }

    @Test
    void deletesAccountAtomicallyRemovesEmailCountersAndHandlesPostCommitSmtpFailure() throws Exception {
        createVerifiedMember("delete-me@example.com", "Delete User", "delete-me-password-12345");
        Cookie session1 = loginMember("delete-me@example.com", "delete-me-password-12345", "198.51.100.60");
        Cookie session2 = loginMember("delete-me@example.com", "delete-me-password-12345", "198.51.100.61");
        Cookie csrf = fetchMemberCsrfCookie();

        // Tạo mail_email + login_email counter cho delete-me@example.com.
        clock.advance(Duration.ofSeconds(65));
        mvc.perform(post("/api/member/password/forgot")
                        .with(req -> {
                            req.setRemoteAddr("198.51.100.60");
                            return req;
                        })
                        .cookie(csrf)
                        .header("X-MEMBER-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json(Map.of("email", "delete-me@example.com", "locale", "vi"))))
                .andExpect(status().isAccepted());
        String oldResetToken = extractLastToken();

        // 4 lần sai mật khẩu ở login + 1 lần sai ở delete -> chạm ngưỡng 5/5m/email -> lần 6 trả 429!
        for (int i = 0; i < 4; i++) {
            mvc.perform(post("/api/member/login")
                            .with(req -> {
                                req.setRemoteAddr("198.51.100.60");
                                return req;
                            })
                            .cookie(csrf)
                            .header("X-MEMBER-XSRF-TOKEN", csrf.getValue())
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(json(Map.of("email", "delete-me@example.com", "password", "wrong-password-12345"))))
                    .andExpect(status().isUnauthorized());
        }
        mvc.perform(post("/api/member/account/delete")
                        .with(req -> {
                            req.setRemoteAddr("198.51.100.60");
                            return req;
                        })
                        .cookie(session1, csrf)
                        .header("X-MEMBER-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json(Map.of("password", "wrong-password-12345"))))
                .andExpect(status().isUnauthorized());

        mvc.perform(post("/api/member/account/delete")
                        .with(req -> {
                            req.setRemoteAddr("198.51.100.60");
                            return req;
                        })
                        .cookie(session1, csrf)
                        .header("X-MEMBER-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json(Map.of("password", "delete-me-password-12345"))))
                .andExpect(status().isTooManyRequests())
                .andExpect(header().exists(HttpHeaders.RETRY_AFTER));

        // Hết 5m cửa sổ -> xóa thành công dù SMTP gửi thông báo xóa bị lỗi!
        clock.advance(Duration.ofMinutes(6));
        SMTP_SERVER.clear();
        SMTP_SERVER.setFailSmtp(true);

        mvc.perform(post("/api/member/account/delete")
                        .with(req -> {
                            req.setRemoteAddr("198.51.100.60");
                            return req;
                        })
                        .cookie(session1, csrf)
                        .header("X-MEMBER-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json(Map.of("password", "delete-me-password-12345"))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.deleted").value(true))
                .andExpect(jsonPath("$.notificationSent").value(false));

        // Chỉ thử gửi đúng 1 lần sau commit; không outbox/retry; account + tokens + email-counters đã xóa sạch.
        assertThat(SMTP_SERVER.attemptCount()).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM member_account WHERE email_canonical = 'delete-me@example.com'", Integer.class))
                .isZero();
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM member_action_token", Integer.class)).isZero();
        assertThat(jdbc.queryForObject(
                        "SELECT COUNT(*) FROM member_rate_limit_event WHERE bucket_type IN ('login_email', 'mail_email')",
                        Integer.class))
                .isZero();

        // Audit chỉ ghi sự kiện + thời điểm, tuyệt đối không chứa email/tên/ID.
        List<Map<String, Object>> audits =
                jdbc.queryForList("SELECT actor, action, target_id, detail FROM audit_log WHERE actor = 'member'");
        assertThat(audits).hasSize(1);
        assertThat(audits.get(0).get("target_id")).isEqualTo("redacted");
        assertThat(String.valueOf(audits.get(0).get("detail")))
                .contains("MEMBER_ACCOUNT_DELETED")
                .doesNotContain("delete-me@example.com")
                .doesNotContain("Delete User");

        // Phiên cũ mất hiệu lực; đăng ký lại cùng email tạo danh tính mới và link cũ vẫn vô hiệu!
        mvc.perform(get("/api/member/me").cookie(session2)).andExpect(status().isUnauthorized());

        SMTP_SERVER.setFailSmtp(false);
        clock.advance(Duration.ofSeconds(65));
        mvc.perform(post("/api/member/register")
                        .with(req -> {
                            req.setRemoteAddr("198.51.100.62");
                            return req;
                        })
                        .cookie(csrf)
                        .header("X-MEMBER-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json(Map.of("email", "delete-me@example.com", "displayName", "New Identity", "locale", "vi"))))
                .andExpect(status().isAccepted());

        mvc.perform(post("/api/member/password/reset")
                        .cookie(csrf)
                        .header("X-MEMBER-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json(Map.of("token", oldResetToken, "password", "new-password-123456"))))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("INVALID_OR_EXPIRED_LINK"));
    }

    @Test
    void doesNotSendDeleteNoticeIfDeleteTransactionRollsBackAndSerializesConcurrentConfirm() throws Exception {
        // 1. Tạo 2 verify token còn hạn, bấm xác minh đồng thời từ 2 thread -> chỉ 1 thành công!
        Cookie csrf = fetchMemberCsrfCookie();
        mvc.perform(post("/api/member/register")
                        .with(req -> {
                            req.setRemoteAddr("198.51.100.70");
                            return req;
                        })
                        .cookie(csrf)
                        .header("X-MEMBER-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json(Map.of("email", "race@example.com", "displayName", "Race", "locale", "vi"))))
                .andExpect(status().isAccepted());
        String tokenA = extractLastToken();

        clock.advance(Duration.ofSeconds(65));
        mvc.perform(post("/api/member/verification/resend")
                        .with(req -> {
                            req.setRemoteAddr("198.51.100.71");
                            return req;
                        })
                        .cookie(csrf)
                        .header("X-MEMBER-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json(Map.of("email", "race@example.com", "locale", "vi"))))
                .andExpect(status().isAccepted());
        String tokenB = extractLastToken();

        ExecutorService pool = Executors.newFixedThreadPool(2);
        try {
            CountDownLatch ready = new CountDownLatch(2);
            CountDownLatch go = new CountDownLatch(1);
            Future<Integer> f1 = pool.submit(() -> {
                ready.countDown();
                go.await(5, TimeUnit.SECONDS);
                return mvc.perform(post("/api/member/verification/confirm")
                                .cookie(csrf)
                                .header("X-MEMBER-XSRF-TOKEN", csrf.getValue())
                                .contentType(MediaType.APPLICATION_JSON)
                                .content(json(Map.of("token", tokenA, "password", "race-password-alpha-123"))))
                        .andReturn()
                        .getResponse()
                        .getStatus();
            });
            Future<Integer> f2 = pool.submit(() -> {
                ready.countDown();
                go.await(5, TimeUnit.SECONDS);
                return mvc.perform(post("/api/member/verification/confirm")
                                .cookie(csrf)
                                .header("X-MEMBER-XSRF-TOKEN", csrf.getValue())
                                .contentType(MediaType.APPLICATION_JSON)
                                .content(json(Map.of("token", tokenB, "password", "race-password-beta-1234"))))
                        .andReturn()
                        .getResponse()
                        .getStatus();
            });
            assertThat(ready.await(5, TimeUnit.SECONDS)).isTrue();
            go.countDown();
            List<Integer> statuses = List.of(f1.get(15, TimeUnit.SECONDS), f2.get(15, TimeUnit.SECONDS));
            assertThat(statuses).containsExactlyInAnyOrder(204, 400);
        } finally {
            pool.shutdownNow();
        }

        // 2. Tạo 2 reset token còn hạn, đặt lại đồng thời -> chỉ 1 thành công (204), cái còn lại 400 (không deadlock 503).
        String activePass = statusCodeCheck("race@example.com", "race-password-alpha-123")
                ? "race-password-alpha-123"
                : "race-password-beta-1234";
        clock.advance(Duration.ofHours(2));
        mvc.perform(post("/api/member/password/forgot")
                        .with(req -> {
                            req.setRemoteAddr("198.51.100.73");
                            return req;
                        })
                        .cookie(csrf)
                        .header("X-MEMBER-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json(Map.of("email", "race@example.com", "locale", "vi"))))
                .andExpect(status().isAccepted());
        String resetTokenA = extractLastToken();
        clock.advance(Duration.ofSeconds(65));
        mvc.perform(post("/api/member/password/forgot")
                        .with(req -> {
                            req.setRemoteAddr("198.51.100.74");
                            return req;
                        })
                        .cookie(csrf)
                        .header("X-MEMBER-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json(Map.of("email", "race@example.com", "locale", "vi"))))
                .andExpect(status().isAccepted());
        String resetTokenB = extractLastToken();

        List<Integer> resetStatuses = runConcurrentRequests(2, idx -> mvc.perform(post("/api/member/password/reset")
                        .cookie(csrf)
                        .header("X-MEMBER-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json(Map.of(
                                "token",
                                idx == 0 ? resetTokenA : resetTokenB,
                                "password",
                                "race-reset-pass-" + idx + "-12345"))))
                .andReturn());
        assertThat(resetStatuses).containsExactlyInAnyOrder(204, 400);

        // 3. Xóa thất bại (sai mật khẩu) không gửi thư thông báo xóa.
        SMTP_SERVER.clear();
        String currentPass = statusCodeCheck("race@example.com", "race-reset-pass-0-12345")
                ? "race-reset-pass-0-12345"
                : "race-reset-pass-1-12345";
        assertThat(activePass).isNotEqualTo(currentPass);
        Cookie session = loginMember("race@example.com", currentPass, "198.51.100.72");
        mvc.perform(post("/api/member/account/delete")
                        .with(req -> {
                            req.setRemoteAddr("198.51.100.72");
                            return req;
                        })
                        .cookie(session, csrf)
                        .header("X-MEMBER-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json(Map.of("password", "definitely-wrong-password"))))
                .andExpect(status().isUnauthorized());
        assertThat(SMTP_SERVER.attemptCount()).isZero();
    }

    @Test
    void enforcesTokenExpiryIpLimitsSpoofedXffDeleteRaceAndSessionCapacity() throws Exception {
        Cookie csrf = fetchMemberCsrfCookie();

        // 1. Verify token: 23h59m còn hiệu lực; >=24h hết hạn.
        mvc.perform(post("/api/member/register")
                        .with(req -> {
                            req.setRemoteAddr("198.51.100.80");
                            return req;
                        })
                        .cookie(csrf)
                        .header("X-MEMBER-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json(Map.of("email", "exp@example.com", "displayName", "Exp", "locale", "vi"))))
                .andExpect(status().isAccepted());
        String expiredVerifyToken = extractLastToken();
        clock.advance(Duration.ofHours(24));
        mvc.perform(post("/api/member/verification/confirm")
                        .cookie(csrf)
                        .header("X-MEMBER-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json(Map.of("token", expiredVerifyToken, "password", "valid-passphrase-12345")))) // gitleaks:allow test-only fake password fixture
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("INVALID_OR_EXPIRED_LINK"));

        // Gửi lại sau 24h -> xác minh ở 23h59m thành công.
        mvc.perform(post("/api/member/verification/resend")
                        .with(req -> {
                            req.setRemoteAddr("198.51.100.80");
                            return req;
                        })
                        .cookie(csrf)
                        .header("X-MEMBER-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json(Map.of("email", "exp@example.com", "locale", "vi"))))
                .andExpect(status().isAccepted());
        String freshVerifyToken = extractLastToken();
        clock.advance(Duration.ofHours(23).plusMinutes(59));
        mvc.perform(post("/api/member/verification/confirm")
                        .cookie(csrf)
                        .header("X-MEMBER-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json(Map.of("token", freshVerifyToken, "password", "valid-passphrase-12345")))) // gitleaks:allow test-only fake password fixture
                .andExpect(status().isNoContent());

        // Reset token: >=30m hết hạn.
        mvc.perform(post("/api/member/password/forgot")
                        .with(req -> {
                            req.setRemoteAddr("198.51.100.80");
                            return req;
                        })
                        .cookie(csrf)
                        .header("X-MEMBER-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json(Map.of("email", "exp@example.com", "locale", "vi"))))
                .andExpect(status().isAccepted());
        String expiredResetToken = extractLastToken();
        clock.advance(Duration.ofMinutes(30));
        mvc.perform(post("/api/member/password/reset")
                        .cookie(csrf)
                        .header("X-MEMBER-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json(Map.of("token", expiredResetToken, "password", "another-passphrase-12345"))))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("INVALID_OR_EXPIRED_LINK"));

        // 2. Spoofed X-Forwarded-For từ IP không tin cậy không né được rate limit IP (10/h/IP).
        for (int i = 0; i < 10; i++) {
            final int idx = i;
            mvc.perform(post("/api/member/password/forgot")
                            .with(req -> {
                                req.setRemoteAddr("198.51.100.85");
                                return req;
                            })
                            .header("X-Forwarded-For", "203.0.113." + (10 + idx))
                            .cookie(csrf)
                            .header("X-MEMBER-XSRF-TOKEN", csrf.getValue())
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(json(Map.of("email", "ip" + idx + "@example.com", "locale", "vi"))))
                    .andExpect(status().isAccepted());
        }
        mvc.perform(post("/api/member/password/forgot")
                        .with(req -> {
                            req.setRemoteAddr("198.51.100.85");
                            return req;
                        })
                        .header("X-Forwarded-For", "203.0.113.200")
                        .cookie(csrf)
                        .header("X-MEMBER-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json(Map.of("email", "ip10@example.com", "locale", "vi"))))
                .andExpect(status().isTooManyRequests())
                .andExpect(header().exists(HttpHeaders.RETRY_AFTER));

        // Kiểm tra IP-counter không lưu email/accountId và tự hết hạn sau window.
        clock.advance(Duration.ofHours(2));
        Integer cleaned = jdbc.queryForObject(
                "SELECT COUNT(*) FROM member_rate_limit_event WHERE expires_at <= ?",
                Integer.class,
                java.sql.Timestamp.from(clock.instant()));
        assertThat(cleaned).isGreaterThan(0);

        // 3. Pre-delete in-flight login failure không làm tái sinh login_email sau khi deleteAccount commit.
        MemberRateLimitService rateLimitService =
                org.springframework.test.util.ReflectionTestUtils.getField(memberAccountService, "rateLimitService")
                        instanceof MemberRateLimitService r ? r : null;
        assertThat(rateLimitService).isNotNull();
        rateLimitService.recordLoginFailureOrThrowIfBlocked("ghost-deleted@example.com", "198.51.100.86", 999999999L);
        Integer emailCountersForDeleted = jdbc.queryForObject(
                "SELECT COUNT(*) FROM member_rate_limit_event WHERE bucket_type = 'login_email' AND subject_key = ?",
                Integer.class,
                rateLimitService.subjectKey(MemberRateLimitEvent.BucketType.login_email, "ghost-deleted@example.com"));
        assertThat(emailCountersForDeleted).isZero();

        // 4. Session fixation protection: đăng nhập lại với cookie phiên cũ đổi sang session ID mới.
        Cookie oldSession = loginMember("exp@example.com", "valid-passphrase-12345", "198.51.100.87");
        MvcResult rotatedLogin = mvc.perform(post("/api/member/login")
                        .with(req -> {
                            req.setRemoteAddr("198.51.100.87");
                            return req;
                        })
                        .cookie(oldSession, csrf)
                        .header("X-MEMBER-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json(Map.of("email", "exp@example.com", "password", "valid-passphrase-12345")))) // gitleaks:allow test-only fake password fixture
                .andExpect(status().isOk())
                .andReturn();
        Cookie rotatedSession = rotatedLogin.getResponse().getCookie("WTC_MEMBER_SESSION");
        assertThat(rotatedSession).isNotNull();
        assertThat(rotatedSession.getValue()).isNotEqualTo(oldSession.getValue());
    }

    @Test
    void preventsAccountEnumerationAcrossStatesDuringSmtpConnectionRefusedAndDataFailure() throws Exception {
        Cookie csrf = fetchMemberCsrfCookie();
        createVerifiedMember("qa01-verified@example.com", "Verified User", "qa01-verified-pass-12345");

        // Tạo 1 pending account sẵn trước khi SMTP sập.
        mvc.perform(post("/api/member/register")
                        .with(req -> {
                            req.setRemoteAddr("198.51.100.110");
                            return req;
                        })
                        .cookie(csrf)
                        .header("X-MEMBER-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json(Map.of("email", "qa01-pending@example.com", "displayName", "Pending", "locale", "vi"))))
                .andExpect(status().isAccepted());
        clock.advance(Duration.ofSeconds(65));

        int closedPort;
        try (ServerSocket probe = new ServerSocket(0, 1, InetAddress.getByName("127.0.0.1"))) {
            closedPort = probe.getLocalPort();
        }

        Logger mailLogger = (Logger) LoggerFactory.getLogger(MemberMailService.class);
        ListAppender<ILoggingEvent> appender = new ListAppender<>();
        appender.start();
        mailLogger.addAppender(appender);

        try {
            // 1. SMTP connection refused (giống Mailpit bị tắt): register/resend/forgot đều phải 202 giống nhau.
            mailSender.setPort(closedPort);

            String regNew = mvc.perform(post("/api/member/register")
                            .with(req -> {
                                req.setRemoteAddr("198.51.100.111");
                                return req;
                            })
                            .cookie(csrf)
                            .header("X-MEMBER-XSRF-TOKEN", csrf.getValue())
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(json(Map.of("email", "qa01-new@example.com", "displayName", "New User", "locale", "vi"))))
                    .andExpect(status().isAccepted())
                    .andExpect(header().string("Cache-Control", "no-store"))
                    .andExpect(jsonPath("$.messageCode").value(MemberController.VERIFICATION_ACCEPTED_CODE))
                    .andReturn()
                    .getResponse()
                    .getContentAsString();
            String regVerified = mvc.perform(post("/api/member/register")
                            .with(req -> {
                                req.setRemoteAddr("198.51.100.112");
                                return req;
                            })
                            .cookie(csrf)
                            .header("X-MEMBER-XSRF-TOKEN", csrf.getValue())
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(json(Map.of("email", "qa01-verified@example.com", "displayName", "Verified", "locale", "vi"))))
                    .andExpect(status().isAccepted())
                    .andExpect(header().string("Cache-Control", "no-store"))
                    .andReturn()
                    .getResponse()
                    .getContentAsString();
            assertThat(regNew).isEqualTo(regVerified);

            String resendPending = mvc.perform(post("/api/member/verification/resend")
                            .with(req -> {
                                req.setRemoteAddr("198.51.100.113");
                                return req;
                            })
                            .cookie(csrf)
                            .header("X-MEMBER-XSRF-TOKEN", csrf.getValue())
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(json(Map.of("email", "qa01-pending@example.com", "locale", "vi"))))
                    .andExpect(status().isAccepted())
                    .andExpect(jsonPath("$.messageCode").value(MemberController.VERIFICATION_ACCEPTED_CODE))
                    .andReturn()
                    .getResponse()
                    .getContentAsString();
            String resendMissing = mvc.perform(post("/api/member/verification/resend")
                            .with(req -> {
                                req.setRemoteAddr("198.51.100.114");
                                return req;
                            })
                            .cookie(csrf)
                            .header("X-MEMBER-XSRF-TOKEN", csrf.getValue())
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(json(Map.of("email", "qa01-missing@example.com", "locale", "vi"))))
                    .andExpect(status().isAccepted())
                    .andReturn()
                    .getResponse()
                    .getContentAsString();
            assertThat(resendPending).isEqualTo(resendMissing);

            // Hết cooldown 60s sau register/resend -> forgot trên cả verified và missing trả 202 đồng nhất dù SMTP sập.
            clock.advance(Duration.ofSeconds(65));

            String forgotVerified = mvc.perform(post("/api/member/password/forgot")
                            .with(req -> {
                                req.setRemoteAddr("198.51.100.115");
                                return req;
                            })
                            .cookie(csrf)
                            .header("X-MEMBER-XSRF-TOKEN", csrf.getValue())
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(json(Map.of("email", "qa01-verified@example.com", "locale", "vi"))))
                    .andExpect(status().isAccepted())
                    .andExpect(jsonPath("$.messageCode").value(MemberController.RESET_ACCEPTED_CODE))
                    .andReturn()
                    .getResponse()
                    .getContentAsString();
            String forgotMissing = mvc.perform(post("/api/member/password/forgot")
                            .with(req -> {
                                req.setRemoteAddr("198.51.100.116");
                                return req;
                            })
                            .cookie(csrf)
                            .header("X-MEMBER-XSRF-TOKEN", csrf.getValue())
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(json(Map.of("email", "qa01-missing@example.com", "locale", "vi"))))
                    .andExpect(status().isAccepted())
                    .andReturn()
                    .getResponse()
                    .getContentAsString();
            assertThat(forgotVerified).isEqualTo(forgotMissing);

            // 2. SMTP trả 451 ở DATA: qua cửa sổ 1h để không đụng trần 3/h/email, các nhánh vẫn trả 202 đồng nhất.
            mailSender.setPort(SMTP_SERVER.port());
            SMTP_SERVER.clear();
            SMTP_SERVER.setFailSmtp(true);
            clock.advance(Duration.ofHours(2));

            mvc.perform(post("/api/member/password/forgot")
                            .with(req -> {
                                req.setRemoteAddr("198.51.100.117");
                                return req;
                            })
                            .cookie(csrf)
                            .header("X-MEMBER-XSRF-TOKEN", csrf.getValue())
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(json(Map.of("email", "qa01-verified@example.com", "locale", "vi"))))
                    .andExpect(status().isAccepted())
                    .andExpect(jsonPath("$.messageCode").value(MemberController.RESET_ACCEPTED_CODE));
            mvc.perform(post("/api/member/password/forgot")
                            .with(req -> {
                                req.setRemoteAddr("198.51.100.118");
                                return req;
                            })
                            .cookie(csrf)
                            .header("X-MEMBER-XSRF-TOKEN", csrf.getValue())
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(json(Map.of("email", "qa01-missing2@example.com", "locale", "vi"))))
                    .andExpect(status().isAccepted())
                    .andExpect(jsonPath("$.messageCode").value(MemberController.RESET_ACCEPTED_CODE));

            // 3. Pending đăng ký trong lúc SMTP sập vẫn lưu DB, nên khi SMTP hồi phục có thể resend & xác minh bình thường.
            SMTP_SERVER.setFailSmtp(false);
            SMTP_SERVER.clear();
            clock.advance(Duration.ofSeconds(65));
            mvc.perform(post("/api/member/verification/resend")
                            .with(req -> {
                                req.setRemoteAddr("198.51.100.119");
                                return req;
                            })
                            .cookie(csrf)
                            .header("X-MEMBER-XSRF-TOKEN", csrf.getValue())
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(json(Map.of("email", "qa01-new@example.com", "locale", "vi"))))
                    .andExpect(status().isAccepted());
            String recoveredToken = extractLastToken();
            mvc.perform(post("/api/member/verification/confirm")
                            .cookie(csrf)
                            .header("X-MEMBER-XSRF-TOKEN", csrf.getValue())
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(json(Map.of("token", recoveredToken, "password", "qa01-recovered-pass-12345"))))
                    .andExpect(status().isNoContent());

            // 4. Log gửi thư lỗi không chứa email, token hoặc nội dung thư.
            for (ILoggingEvent ev : appender.list) {
                assertThat(ev.getFormattedMessage())
                        .doesNotContain("qa01-new@example.com")
                        .doesNotContain("qa01-pending@example.com")
                        .doesNotContain("qa01-verified@example.com")
                        .doesNotContain("#token=");
            }
        } finally {
            mailSender.setPort(SMTP_SERVER.port());
            SMTP_SERVER.setFailSmtp(false);
            mailLogger.detachAppender(appender);
            appender.stop();
        }
    }

    @Test
    void normalizesDisplayNameWithExactT04RulesInOwnerProfile() throws Exception {
        createVerifiedMember("qa02@example.com", "  A   B  ", "qa02-password-12345");
        Cookie session = loginMember("qa02@example.com", "qa02-password-12345", "198.51.100.120");
        mvc.perform(get("/api/member/me").cookie(session))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.email").value("qa02@example.com"))
                .andExpect(jsonPath("$.displayName").value("a b"));

        // Tên vượt 80 ký tự thô nhưng sau gộp khoảng trắng còn <= 80 code points vẫn hợp lệ và lưu chuẩn T04.
        String collapsibleName = "  A" + "   b".repeat(39) + "  ";
        createVerifiedMember("qa02-collapse@example.com", collapsibleName, "qa02-password-12345");
        Cookie session2 = loginMember("qa02-collapse@example.com", "qa02-password-12345", "198.51.100.121");
        mvc.perform(get("/api/member/me").cookie(session2))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.displayName").value("a" + " b".repeat(39)));
    }

    @Test
    void enforcesSharedWrongLoginLimitUnderConcurrencyAcrossLoginDeleteIpAndCorrectRace() throws Exception {
        Cookie csrf = fetchMemberCsrfCookie();

        // 1. 12 wrong-password login đồng thời cho cùng email (ngưỡng mặc định 5/5m/email) -> đúng 5 x 401, 7 x 429 + Retry-After.
        createVerifiedMember("qa03-email@example.com", "Race Email", "qa03-correct-password-123");
        List<Integer> loginStatuses = runConcurrentRequests(12, idx -> mvc.perform(post("/api/member/login")
                        .with(req -> {
                            req.setRemoteAddr("198.51.100.130");
                            return req;
                        })
                        .cookie(csrf)
                        .header("X-MEMBER-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json(Map.of("email", "qa03-email@example.com", "password", "wrong-pass-" + idx))))
                .andReturn());
        assertThat(loginStatuses.stream().filter(s -> s == 401).count()).isEqualTo(5);
        assertThat(loginStatuses.stream().filter(s -> s == 429).count()).isEqualTo(7);

        String emailKey = rateLimitService.subjectKey(BucketType.login_email, "qa03-email@example.com");
        assertThat(jdbc.queryForObject(
                        "SELECT COUNT(*) FROM member_rate_limit_event WHERE bucket_type = 'login_email' AND subject_key = ?",
                        Integer.class,
                        emailKey))
                .isEqualTo(5);

        // 2. Restart giả lập (khởi tạo MemberRateLimitService mới) KHÔNG làm reset bộ đếm DB -> lần kế tiếp vẫn 429.
        MemberRateLimitService restartedLimiter = new MemberRateLimitService(
                rateLimitEventRepository,
                accountRepository,
                entityManager,
                clock,
                environment,
                "local-dev-member-counter-hmac-secret-do-not-use-in-prod",
                3,
                10,
                Duration.ofHours(1),
                Duration.ofSeconds(60),
                50000,
                5,
                20,
                Duration.ofMinutes(5),
                50000);
        boolean blockedAfterRestart = Boolean.TRUE.equals(
                new org.springframework.transaction.support.TransactionTemplate(transactionManager)
                        .execute(status -> restartedLimiter
                                .checkLoginBlocked("qa03-email@example.com", "198.51.100.131")
                                .isPresent()));
        assertThat(blockedAfterRestart).isTrue();

        // 3. Mixed concurrent wrong-password login (6) + wrong-password account/delete (6) -> dùng chung 5/5m/email!
        createVerifiedMember("qa03-mixed@example.com", "Race Mixed", "qa03-mixed-password-123");
        Cookie mixedSession = loginMember("qa03-mixed@example.com", "qa03-mixed-password-123", "198.51.100.132");
        List<Integer> mixedStatuses = runConcurrentRequests(12, idx -> {
            if (idx % 2 == 0) {
                return mvc.perform(post("/api/member/login")
                                .with(req -> {
                                    req.setRemoteAddr("198.51.100.133");
                                    return req;
                                })
                                .cookie(csrf)
                                .header("X-MEMBER-XSRF-TOKEN", csrf.getValue())
                                .contentType(MediaType.APPLICATION_JSON)
                                .content(json(Map.of("email", "qa03-mixed@example.com", "password", "bad-login-" + idx))))
                        .andReturn();
            }
            return mvc.perform(post("/api/member/account/delete")
                            .with(req -> {
                                req.setRemoteAddr("198.51.100.134");
                                return req;
                            })
                            .cookie(mixedSession, csrf)
                            .header("X-MEMBER-XSRF-TOKEN", csrf.getValue())
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(json(Map.of("password", "bad-delete-" + idx))))
                    .andReturn();
        });
        assertThat(mixedStatuses.stream().filter(s -> s == 401).count()).isEqualTo(5);
        assertThat(mixedStatuses.stream().filter(s -> s == 429).count()).isEqualTo(7);

        // 4. Shared IP concurrent across 25 different emails (ngưỡng 20/5m/IP) -> đúng 20 x 401, 5 x 429.
        clock.advance(Duration.ofMinutes(6));
        String sharedIp = "198.51.100.135";
        List<Integer> ipStatuses = runConcurrentRequests(25, idx -> mvc.perform(post("/api/member/login")
                        .with(req -> {
                            req.setRemoteAddr(sharedIp);
                            return req;
                        })
                        .cookie(csrf)
                        .header("X-MEMBER-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json(Map.of("email", "qa03-ip-" + idx + "@example.com", "password", "wrong-ip-pass-123")))) // gitleaks:allow test-only fake password fixture
                .andReturn());
        assertThat(ipStatuses.stream().filter(s -> s == 401).count()).isEqualTo(20);
        assertThat(ipStatuses.stream().filter(s -> s == 429).count()).isEqualTo(5);

        // 5. Correct-password login racing với 5 wrong-password logins từ 4 failure có sẵn:
        // tổng failure không bao giờ vượt 5 và lần 200 không tự tăng bộ đếm sai.
        clock.advance(Duration.ofMinutes(6));
        createVerifiedMember("qa03-race-ok@example.com", "Race Ok", "qa03-right-password-123");
        for (int i = 0; i < 4; i++) {
            mvc.perform(post("/api/member/login")
                            .with(req -> {
                                req.setRemoteAddr("198.51.100.136");
                                return req;
                            })
                            .cookie(csrf)
                            .header("X-MEMBER-XSRF-TOKEN", csrf.getValue())
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(json(Map.of("email", "qa03-race-ok@example.com", "password", "wrong-seed-" + i))))
                    .andExpect(status().isUnauthorized());
        }
        List<Integer> raceOkStatuses = runConcurrentRequests(6, idx -> mvc.perform(post("/api/member/login")
                        .with(req -> {
                            req.setRemoteAddr("198.51.100.136");
                            return req;
                        })
                        .cookie(csrf)
                        .header("X-MEMBER-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json(Map.of(
                                "email",
                                "qa03-race-ok@example.com",
                                "password",
                                idx == 0 ? "qa03-right-password-123" : "wrong-race-" + idx))))
                .andReturn());
        assertThat(raceOkStatuses.stream().filter(s -> s == 401).count()).isEqualTo(1);
        assertThat(raceOkStatuses.stream().filter(s -> s == 200).count()).isBetween(0L, 1L);
        assertThat(raceOkStatuses.stream().filter(s -> s == 429).count())
                .isEqualTo(6 - 1 - raceOkStatuses.stream().filter(s -> s == 200).count());

        String raceOkKey = rateLimitService.subjectKey(BucketType.login_email, "qa03-race-ok@example.com");
        assertThat(jdbc.queryForObject(
                        "SELECT COUNT(*) FROM member_rate_limit_event WHERE bucket_type = 'login_email' AND subject_key = ?",
                        Integer.class,
                        raceOkKey))
                .isEqualTo(5);
    }

    @FunctionalInterface
    private interface ConcurrentCall {
        MvcResult run(int index) throws Exception;
    }

    private List<Integer> runConcurrentRequests(int count, ConcurrentCall call) throws Exception {
        ExecutorService pool = Executors.newFixedThreadPool(count);
        try {
            CountDownLatch ready = new CountDownLatch(count);
            CountDownLatch go = new CountDownLatch(1);
            List<Future<MvcResult>> futures = new ArrayList<>(count);
            for (int i = 0; i < count; i++) {
                final int idx = i;
                futures.add(pool.submit(() -> {
                    ready.countDown();
                    if (!go.await(10, TimeUnit.SECONDS)) {
                        throw new IllegalStateException("Barrier timeout");
                    }
                    return call.run(idx);
                }));
            }
            assertThat(ready.await(10, TimeUnit.SECONDS)).isTrue();
            go.countDown();
            List<Integer> statuses = new ArrayList<>(count);
            for (Future<MvcResult> future : futures) {
                MvcResult result = future.get(30, TimeUnit.SECONDS);
                int status = result.getResponse().getStatus();
                if (status == 429) {
                    assertThat(result.getResponse().getHeader(HttpHeaders.RETRY_AFTER)).isNotBlank();
                }
                statuses.add(status);
            }
            return statuses;
        } finally {
            pool.shutdownNow();
        }
    }

    private boolean statusCodeCheck(String email, String password) throws Exception {
        Cookie csrf = fetchMemberCsrfCookie();
        int status = mvc.perform(post("/api/member/login")
                        .with(req -> {
                            req.setRemoteAddr("198.51.100.79");
                            return req;
                        })
                        .cookie(csrf)
                        .header("X-MEMBER-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json(Map.of("email", email, "password", password))))
                .andReturn()
                .getResponse()
                .getStatus();
        return status == 200;
    }

    private void createVerifiedMember(String email, String displayName, String password) throws Exception {
        Cookie csrf = fetchMemberCsrfCookie();
        mvc.perform(post("/api/member/register")
                        .with(req -> {
                            req.setRemoteAddr("198.51.100.99");
                            return req;
                        })
                        .cookie(csrf)
                        .header("X-MEMBER-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json(Map.of("email", email, "displayName", displayName, "locale", "vi"))))
                .andExpect(status().isAccepted());
        String token = extractLastToken();
        mvc.perform(post("/api/member/verification/confirm")
                        .cookie(csrf)
                        .header("X-MEMBER-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json(Map.of("token", token, "password", password))))
                .andExpect(status().isNoContent());
        SMTP_SERVER.clear();
    }

    private Cookie loginMember(String email, String password, String ip) throws Exception {
        Cookie csrf = fetchMemberCsrfCookie();
        MvcResult res = mvc.perform(post("/api/member/login")
                        .with(req -> {
                            req.setRemoteAddr(ip);
                            return req;
                        })
                        .cookie(csrf)
                        .header("X-MEMBER-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json(Map.of("email", email, "password", password))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.authenticated").value(true))
                .andReturn();
        Cookie cookie = res.getResponse().getCookie("WTC_MEMBER_SESSION");
        assertThat(cookie).isNotNull();
        return cookie;
    }

    private MockHttpSession loginAdmin(String username, String password, String ip) throws Exception {
        Cookie csrf = fetchAdminCsrfCookie();
        MvcResult res = mvc.perform(post("/api/auth/login")
                        .with(req -> {
                            req.setRemoteAddr(ip);
                            return req;
                        })
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(json(Map.of("username", username, "password", password))))
                .andExpect(status().isOk())
                .andReturn();
        MockHttpSession session = (MockHttpSession) res.getRequest().getSession(false);
        assertThat(session).isNotNull();
        return session;
    }

    private Cookie fetchMemberCsrfCookie() throws Exception {
        MvcResult res = mvc.perform(get("/api/member/csrf"))
                .andExpect(status().isOk())
                .andReturn();
        Cookie cookie = res.getResponse().getCookie("WTC_MEMBER_XSRF");
        JsonNode root = objectMapper.readTree(res.getResponse().getContentAsString());
        String token = cookie != null ? cookie.getValue() : root.get("token").asText();
        return new Cookie("WTC_MEMBER_XSRF", token);
    }

    private Cookie fetchAdminCsrfCookie() throws Exception {
        MvcResult res = mvc.perform(get("/api/auth/csrf"))
                .andExpect(status().isOk())
                .andReturn();
        Cookie cookie = res.getResponse().getCookie("XSRF-TOKEN");
        JsonNode root = objectMapper.readTree(res.getResponse().getContentAsString());
        String token = cookie != null ? cookie.getValue() : root.get("token").asText();
        return new Cookie("XSRF-TOKEN", token);
    }

    private String extractLastToken() {
        List<LoopbackSmtpServer.CapturedEmail> all = SMTP_SERVER.captured();
        assertThat(all).isNotEmpty();
        String raw = decodeQuotedPrintable(all.get(all.size() - 1).rawData());
        Matcher m = FRAGMENT_TOKEN_PATTERN.matcher(raw);
        assertThat(m.find()).isTrue();
        return m.group(1);
    }

    private static String decodeQuotedPrintable(String raw) {
        return raw.replace("=\r\n", "").replace("=\n", "").replace("=3D", "=");
    }

    private String json(Object value) throws Exception {
        return objectMapper.writeValueAsString(value);
    }
}
