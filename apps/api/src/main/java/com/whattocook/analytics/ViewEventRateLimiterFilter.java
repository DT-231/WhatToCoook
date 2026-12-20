package com.whattocook.analytics;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.whattocook.analytics.ViewEventRateLimiter.RateLimitDecision;
import com.whattocook.auth.SecurityProblemDetailWriter;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ReadListener;
import jakarta.servlet.ServletException;
import jakarta.servlet.ServletInputStream;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletRequestWrapper;
import jakarta.servlet.http.HttpServletResponse;
import java.io.BufferedReader;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStreamReader;
import java.nio.charset.Charset;
import java.nio.charset.StandardCharsets;
import java.util.Objects;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.security.web.servlet.util.matcher.PathPatternRequestMatcher;
import org.springframework.web.filter.OncePerRequestFilter;

/**
 * Áp limiter cho đúng POST /api/public/events/view trước CsrfFilter để request thiếu/sai CSRF
 * hoặc payload lỗi vẫn tính đúng 1 lần vào trần tổng thay vì lách qua 403.
 */
public final class ViewEventRateLimiterFilter extends OncePerRequestFilter {

    public static final String RATE_LIMIT_APPLIED_ATTR =
            ViewEventRateLimiterFilter.class.getName() + ".APPLIED";

    private static final PathPatternRequestMatcher VIEW_EVENT_MATCHER =
            PathPatternRequestMatcher.withDefaults().matcher(HttpMethod.POST, "/api/public/events/view");

    private final ViewEventRateLimiter rateLimiter;
    private final ObjectMapper objectMapper;
    private final SecurityProblemDetailWriter problemWriter;

    public ViewEventRateLimiterFilter(
            ViewEventRateLimiter rateLimiter,
            ObjectMapper objectMapper,
            SecurityProblemDetailWriter problemWriter) {
        this.rateLimiter = Objects.requireNonNull(rateLimiter, "rateLimiter");
        this.objectMapper = Objects.requireNonNull(objectMapper, "objectMapper");
        this.problemWriter = Objects.requireNonNull(problemWriter, "problemWriter");
    }

    @Override
    protected boolean shouldNotFilter(HttpServletRequest request) {
        return !VIEW_EVENT_MATCHER.matches(request);
    }

    @Override
    protected void doFilterInternal(
            HttpServletRequest request, HttpServletResponse response, FilterChain filterChain)
            throws ServletException, IOException {
        byte[] rawBody = ViewEventController.readBoundedBody(request);
        JsonNode root = (rawBody != null && rawBody.length <= ViewEventController.MAX_BODY_BYTES)
                ? ViewEventController.parseJsonObject(objectMapper, rawBody)
                : null;
        String validSessionId = ViewEventController.extractValidSessionId(root);

        request.setAttribute(RATE_LIMIT_APPLIED_ATTR, Boolean.TRUE);
        RateLimitDecision limit = rateLimiter.tryAcquire(validSessionId);
        if (!limit.allowed()) {
            response.setHeader(HttpHeaders.RETRY_AFTER, Long.toString(limit.retryAfterSeconds()));
            problemWriter.write(
                    request,
                    response,
                    HttpStatus.TOO_MANY_REQUESTS,
                    "TOO_MANY_REQUESTS",
                    ViewEventController.TOO_MANY_REQUESTS_DETAIL);
            return;
        }

        filterChain.doFilter(new CachedBodyHttpServletRequest(request, rawBody), response);
    }

    private static final class CachedBodyHttpServletRequest extends HttpServletRequestWrapper {
        private final byte[] body;

        private CachedBodyHttpServletRequest(HttpServletRequest request, byte[] body) {
            super(request);
            this.body = body;
        }

        @Override
        public ServletInputStream getInputStream() throws IOException {
            if (body == null) {
                throw new IOException("Không đọc được nội dung yêu cầu");
            }
            ByteArrayInputStream bais = new ByteArrayInputStream(body);
            return new ServletInputStream() {
                @Override
                public boolean isFinished() {
                    return bais.available() == 0;
                }

                @Override
                public boolean isReady() {
                    return true;
                }

                @Override
                public void setReadListener(ReadListener readListener) {
                    throw new UnsupportedOperationException("Async read is not supported");
                }

                @Override
                public int read() {
                    return bais.read();
                }

                @Override
                public int read(byte[] b, int off, int len) {
                    return bais.read(b, off, len);
                }
            };
        }

        @Override
        public BufferedReader getReader() throws IOException {
            String encoding = getCharacterEncoding();
            Charset charset = encoding != null ? Charset.forName(encoding) : StandardCharsets.UTF_8;
            return new BufferedReader(new InputStreamReader(getInputStream(), charset));
        }
    }
}
