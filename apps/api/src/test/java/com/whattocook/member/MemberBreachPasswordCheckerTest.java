package com.whattocook.member;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import ch.qos.logback.classic.Level;
import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import com.sun.net.httpserver.HttpServer;
import com.whattocook.member.MemberExceptions.CompromisedPasswordException;
import com.whattocook.member.MemberExceptions.PasswordCheckUnavailableException;
import java.io.IOException;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Duration;
import java.util.HexFormat;
import java.util.Locale;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.slf4j.LoggerFactory;
import org.springframework.security.web.authentication.password.HaveIBeenPwnedRestApiPasswordChecker;

class MemberBreachPasswordCheckerTest {

    private HttpServer server;
    private final AtomicReference<ResponsePlan> plan = new AtomicReference<>();

    private record ResponsePlan(int status, String body, long delayMillis) {}

    @BeforeEach
    void startServer() throws IOException {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/range/", exchange -> {
            ResponsePlan current = plan.get();
            if (current.delayMillis() > 0) {
                try {
                    Thread.sleep(current.delayMillis());
                } catch (InterruptedException ignored) {
                    Thread.currentThread().interrupt();
                }
            }
            byte[] bytes = current.body().getBytes(StandardCharsets.UTF_8);
            exchange.sendResponseHeaders(current.status(), bytes.length);
            try (OutputStream out = exchange.getResponseBody()) {
                out.write(bytes);
            }
        });
        server.start();
    }

    @AfterEach
    void stopServer() {
        if (server != null) {
            server.stop(0);
        }
    }

    private MemberBreachPasswordChecker checker(Duration readTimeout, int maxBytes) {
        String baseUrl = "http://127.0.0.1:" + server.getAddress().getPort() + "/range/";
        return new MemberBreachPasswordChecker(baseUrl, Duration.ofSeconds(1), readTimeout, maxBytes);
    }

    @Test
    void detectsCompromisedAndSafePasswordsWithStrictTransportValidation() throws Exception {
        String compromised = "correct-horse-battery-staple-12345";
        String sha1 = HexFormat.of()
                .formatHex(MessageDigest.getInstance("SHA-1").digest(compromised.getBytes(StandardCharsets.UTF_8)))
                .toUpperCase(Locale.ROOT);
        String suffix = sha1.substring(5);

        plan.set(new ResponsePlan(200, "00000000000000000000000000000000001:2\r\n" + suffix + ":42\r\n", 0));
        assertThatThrownBy(() -> checker(Duration.ofSeconds(2), 1024 * 1024).checkNotCompromised(compromised))
                .isInstanceOf(CompromisedPasswordException.class);

        plan.set(new ResponsePlan(200, "00000000000000000000000000000000001:2\r\n", 0));
        assertThatCode(() -> checker(Duration.ofSeconds(2), 1024 * 1024).checkNotCompromised(compromised))
                .doesNotThrowAnyException();
    }

    @Test
    void failsClosed503OnNon2xxEmptyMalformedOversizedTimeoutAndConnectionRefusedWithoutLeakingRangeUrlInLogs()
            throws Exception {
        String password = "unique-safe-passphrase-for-test";
        String sha1 = HexFormat.of()
                .formatHex(MessageDigest.getInstance("SHA-1").digest(password.getBytes(StandardCharsets.UTF_8)))
                .toUpperCase(Locale.ROOT);
        String prefix = sha1.substring(0, 5);
        MemberBreachPasswordChecker c = checker(Duration.ofMillis(200), 128);

        Logger rootLogger = (Logger) LoggerFactory.getLogger(org.slf4j.Logger.ROOT_LOGGER_NAME);
        ListAppender<ILoggingEvent> appender = new ListAppender<>();
        appender.start();
        rootLogger.addAppender(appender);
        try {
            // Non-2xx
            plan.set(new ResponsePlan(500, "error", 0));
            assertThatThrownBy(() -> c.checkNotCompromised(password))
                    .isInstanceOf(PasswordCheckUnavailableException.class);

            // Empty body (Spring mặc định sẽ trả an toàn, lớp bảo vệ phải chặn 503)
            plan.set(new ResponsePlan(200, "", 0));
            assertThatThrownBy(() -> c.checkNotCompromised(password))
                    .isInstanceOf(PasswordCheckUnavailableException.class);

            // Malformed body
            plan.set(new ResponsePlan(200, "not-a-valid-hibp-line", 0));
            assertThatThrownBy(() -> c.checkNotCompromised(password))
                    .isInstanceOf(PasswordCheckUnavailableException.class);

            // Oversized body (> 128 bytes)
            String bigLine = "00000000000000000000000000000000001:2\n".repeat(10);
            plan.set(new ResponsePlan(200, bigLine, 0));
            assertThatThrownBy(() -> c.checkNotCompromised(password))
                    .isInstanceOf(PasswordCheckUnavailableException.class);

            // Timeout
            plan.set(new ResponsePlan(200, "00000000000000000000000000000000001:2\n", 600));
            assertThatThrownBy(() -> c.checkNotCompromised(password))
                    .isInstanceOf(PasswordCheckUnavailableException.class);

            // Connection refused
            server.stop(0);
            assertThatThrownBy(() -> c.checkNotCompromised(password))
                    .isInstanceOf(PasswordCheckUnavailableException.class);

            assertThat(appender.list)
                    .noneSatisfy(event -> {
                        assertThat(event.getLoggerName())
                                .isEqualTo(HaveIBeenPwnedRestApiPasswordChecker.class.getName());
                        assertThat(event.getLevel()).isEqualTo(Level.ERROR);
                    });
            for (ILoggingEvent event : appender.list) {
                assertThat(event.getLoggerName())
                        .isNotEqualTo(HaveIBeenPwnedRestApiPasswordChecker.class.getName());
                assertThat(event.getFormattedMessage())
                        .doesNotContain("/range/")
                        .doesNotContain(prefix)
                        .doesNotContain(sha1)
                        .doesNotContain("127.0.0.1")
                        .doesNotContain("ResourceAccessException")
                        .doesNotContain(password);
                assertThat(event.getThrowableProxy()).isNull();
            }
        } finally {
            rootLogger.detachAppender(appender);
            appender.stop();
        }
    }
}
