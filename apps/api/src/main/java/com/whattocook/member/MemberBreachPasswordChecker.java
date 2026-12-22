package com.whattocook.member;

import com.whattocook.member.MemberExceptions.CompromisedPasswordException;
import com.whattocook.member.MemberExceptions.PasswordCheckUnavailableException;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.Objects;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.regex.Pattern;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpRequest;
import org.springframework.http.HttpStatusCode;
import org.springframework.http.client.ClientHttpRequestExecution;
import org.springframework.http.client.ClientHttpRequestInterceptor;
import org.springframework.http.client.ClientHttpResponse;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.security.authentication.password.CompromisedPasswordDecision;
import org.springframework.security.web.authentication.password.HaveIBeenPwnedRestApiPasswordChecker;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;

/**
 * Kiểm tra mật khẩu bị lộ bằng {@link HaveIBeenPwnedRestApiPasswordChecker} của Spring Security
 * với lớp xác thực vận chuyển từng lần gọi: lỗi mạng/timeout/non-2xx/rỗng/sai định dạng/quá cỡ
 * đều fail-closed 503 {@code PASSWORD_CHECK_UNAVAILABLE}, tuyệt đối không bỏ qua kiểm tra (MA-AC19, T27 §4.6).
 */
@Component
public class MemberBreachPasswordChecker {

    private static final Logger log = LoggerFactory.getLogger(MemberBreachPasswordChecker.class);
    private static final Pattern HIBP_LINE_PATTERN = Pattern.compile("^[0-9A-Fa-f]{35}:[0-9]+$");

    private final String baseUrl;
    private final Duration connectTimeout;
    private final Duration readTimeout;
    private final int maxResponseBytes;

    public MemberBreachPasswordChecker(
            @Value("${whattocook.member.password-check.base-url:https://api.pwnedpasswords.com/range/}")
                    String baseUrl,
            @Value("${whattocook.member.password-check.connect-timeout:3s}") Duration connectTimeout,
            @Value("${whattocook.member.password-check.read-timeout:3s}") Duration readTimeout,
            @Value("${whattocook.member.password-check.max-response-bytes:2097152}") int maxResponseBytes) {
        if (baseUrl == null || baseUrl.isBlank()) {
            throw new IllegalArgumentException("whattocook.member.password-check.base-url không được trống");
        }
        String normalized = baseUrl.trim();
        this.baseUrl = normalized.endsWith("/") ? normalized : normalized + "/";
        this.connectTimeout = Objects.requireNonNull(connectTimeout, "connectTimeout");
        this.readTimeout = Objects.requireNonNull(readTimeout, "readTimeout");
        if (maxResponseBytes < 64) {
            throw new IllegalArgumentException("maxResponseBytes phải >= 64");
        }
        this.maxResponseBytes = maxResponseBytes;
    }

    public void checkNotCompromised(String rawPassword) {
        Objects.requireNonNull(rawPassword, "rawPassword");
        AtomicBoolean transportVerified = new AtomicBoolean(false);

        SimpleClientHttpRequestFactory requestFactory = new SimpleClientHttpRequestFactory();
        requestFactory.setConnectTimeout((int) Math.min(Integer.MAX_VALUE, Math.max(1L, connectTimeout.toMillis())));
        requestFactory.setReadTimeout((int) Math.min(Integer.MAX_VALUE, Math.max(1L, readTimeout.toMillis())));

        RestClient restClient = RestClient.builder()
                .baseUrl(baseUrl)
                .requestFactory(requestFactory)
                .requestInterceptor(new StrictHibpTransportInterceptor(transportVerified, maxResponseBytes))
                .build();

        // Khởi tạo checker mới cho mỗi lần gọi vì HaveIBeenPwnedRestApiPasswordChecker giữ MessageDigest không thread-safe.
        HaveIBeenPwnedRestApiPasswordChecker checker = new HaveIBeenPwnedRestApiPasswordChecker();
        checker.setRestClient(restClient);

        CompromisedPasswordDecision decision;
        try {
            decision = checker.check(rawPassword);
        } catch (PasswordCheckUnavailableException ex) {
            throw ex;
        } catch (RuntimeException ex) {
            log.warn("Kiểm tra mật khẩu bị lộ gặp lỗi vận chuyển [{}]", ex.getClass().getSimpleName());
            throw new PasswordCheckUnavailableException();
        }

        if (!transportVerified.get() || decision == null) {
            log.warn("Kiểm tra mật khẩu bị lộ không xác nhận được phản hồi hợp lệ từ nguồn kiểm");
            throw new PasswordCheckUnavailableException();
        }
        if (decision.isCompromised()) {
            throw new CompromisedPasswordException();
        }
    }

    private record StrictHibpTransportInterceptor(AtomicBoolean transportVerified, int maxResponseBytes)
            implements ClientHttpRequestInterceptor {

        @Override
        public ClientHttpResponse intercept(
                HttpRequest request, byte[] body, ClientHttpRequestExecution execution) throws IOException {
            ClientHttpResponse response = null;
            try {
                // Bắt lỗi I/O ngay tại interceptor để chuyển thành PasswordCheckUnavailableException (503)
                // trước khi RestClient bọc thành ResourceAccessException và thư viện Spring log URL /range/<prefix>.
                response = execution.execute(request, body);
                HttpStatusCode status = response.getStatusCode();
                if (status.value() != 200) {
                    throw new PasswordCheckUnavailableException();
                }

                byte[] payload = readBounded(response.getBody(), maxResponseBytes);
                String text = new String(payload, StandardCharsets.UTF_8);
                if (!isValidHibpRangeBody(text)) {
                    throw new PasswordCheckUnavailableException();
                }

                transportVerified.set(true);
                return new BufferedClientHttpResponse(status, response.getStatusText(), response.getHeaders(), payload);
            } catch (PasswordCheckUnavailableException ex) {
                if (response != null) {
                    response.close();
                }
                throw ex;
            } catch (IOException | RuntimeException ex) {
                if (response != null) {
                    response.close();
                }
                log.warn("Kiểm tra mật khẩu bị lộ gặp lỗi vận chuyển [{}]", ex.getClass().getSimpleName());
                throw new PasswordCheckUnavailableException();
            }
        }
    }

    static boolean isValidHibpRangeBody(String text) {
        if (text == null || text.isBlank()) {
            return false;
        }
        int validLines = 0;
        int start = 0;
        int len = text.length();
        while (start < len) {
            int nl = text.indexOf('\n', start);
            String line = (nl < 0 ? text.substring(start) : text.substring(start, nl));
            start = (nl < 0 ? len : nl + 1);
            if (line.endsWith("\r")) {
                line = line.substring(0, line.length() - 1);
            }
            if (line.isEmpty()) {
                continue;
            }
            if (!HIBP_LINE_PATTERN.matcher(line).matches()) {
                return false;
            }
            validLines++;
        }
        return validLines > 0;
    }

    private static byte[] readBounded(InputStream in, int maxBytes) throws IOException {
        if (in == null) {
            throw new PasswordCheckUnavailableException();
        }
        ByteArrayOutputStream out = new ByteArrayOutputStream(Math.min(maxBytes, 8192));
        byte[] buf = new byte[4096];
        int total = 0;
        int read;
        while ((read = in.read(buf)) != -1) {
            total += read;
            if (total > maxBytes) {
                throw new PasswordCheckUnavailableException();
            }
            out.write(buf, 0, read);
        }
        return out.toByteArray();
    }

    private static final class BufferedClientHttpResponse implements ClientHttpResponse {
        private final HttpStatusCode statusCode;
        private final String statusText;
        private final HttpHeaders headers;
        private final byte[] body;

        private BufferedClientHttpResponse(
                HttpStatusCode statusCode, String statusText, HttpHeaders headers, byte[] body) {
            this.statusCode = statusCode;
            this.statusText = statusText;
            this.headers = headers;
            this.body = body;
        }

        @Override
        public HttpStatusCode getStatusCode() {
            return statusCode;
        }

        @Override
        public String getStatusText() {
            return statusText;
        }

        @Override
        public void close() {}

        @Override
        public InputStream getBody() {
            return new ByteArrayInputStream(body);
        }

        @Override
        public HttpHeaders getHeaders() {
            return headers;
        }
    }
}
