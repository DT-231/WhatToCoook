package com.whattocook.auth;

import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ProblemDetail;

/** Ghi phản hồi lỗi bảo mật RFC 9457 ProblemDetail JSON không lộ stack trace hay đường dẫn nội bộ (SEC-07). */
public final class SecurityProblemDetailWriter {

    private final ObjectMapper objectMapper;

    public SecurityProblemDetailWriter(ObjectMapper objectMapper) {
        this.objectMapper = objectMapper;
    }

    public void write(
            HttpServletRequest request,
            HttpServletResponse response,
            HttpStatus status,
            String code,
            String detail)
            throws IOException {
        ProblemDetail pd = create(request, status, code, detail);
        response.setStatus(status.value());
        response.setContentType(MediaType.APPLICATION_PROBLEM_JSON_VALUE);
        response.setCharacterEncoding(StandardCharsets.UTF_8.name());
        response.setHeader(HttpHeaders.CACHE_CONTROL, "no-store");
        objectMapper.writeValue(response.getOutputStream(), pd);
    }

    public static ProblemDetail create(
            HttpServletRequest request, HttpStatus status, String code, String detail) {
        ProblemDetail pd = ProblemDetail.forStatusAndDetail(status, detail);
        pd.setInstance(safeRequestUri(request));
        pd.setProperty("code", code);
        return pd;
    }

    private static URI safeRequestUri(HttpServletRequest request) {
        if (request == null) {
            return URI.create("/");
        }
        String uri = request.getRequestURI();
        if (uri == null || uri.isBlank()) {
            return URI.create("/");
        }
        StringBuilder sb = new StringBuilder(uri.length());
        for (int i = 0; i < uri.length(); i++) {
            char c = uri.charAt(i);
            if (c >= 0x20 && c < 0x7F && c != '\\' && c != ' ') {
                sb.append(c);
            }
        }
        String cleaned = sb.toString();
        if (!cleaned.startsWith("/") || cleaned.startsWith("//")) {
            return URI.create("/");
        }
        try {
            String rawPath = URI.create(cleaned).getRawPath();
            if (rawPath == null || !rawPath.startsWith("/") || rawPath.startsWith("//")) {
                return URI.create("/");
            }
            return URI.create(rawPath);
        } catch (IllegalArgumentException ex) {
            return URI.create("/");
        }
    }
}
