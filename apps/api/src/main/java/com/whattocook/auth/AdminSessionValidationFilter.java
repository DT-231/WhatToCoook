package com.whattocook.auth;

import com.whattocook.auth.AdminAccountService.ActiveSessionCheck;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.servlet.http.HttpSession;
import java.io.IOException;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Optional;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.filter.OncePerRequestFilter;

/**
 * Kiểm timeout tuyệt đối kể từ lúc đăng nhập (SEC-12) và kiểm thu hồi quyền / đổi mật khẩu (SEC-22)
 * cho các phiên đang đăng nhập trước khi cho phép truy cập endpoint cần xác thực.
 */
public final class AdminSessionValidationFilter extends OncePerRequestFilter {

    public static final String LOGIN_AT_EPOCH_MILLIS_ATTR = "WTC_LOGIN_AT_EPOCH_MILLIS";
    public static final String LAST_ACTIVE_EPOCH_MILLIS_ATTR = "WTC_LAST_ACTIVE_EPOCH_MILLIS";

    private final AdminAccountService adminAccountService;
    private final SecurityProblemDetailWriter problemWriter;
    private final Duration idleTimeout;
    private final Duration absoluteTimeout;
    private final Clock clock;

    public AdminSessionValidationFilter(
            AdminAccountService adminAccountService,
            SecurityProblemDetailWriter problemWriter,
            Duration idleTimeout,
            Duration absoluteTimeout,
            Clock clock) {
        if (idleTimeout == null || idleTimeout.isZero() || idleTimeout.isNegative()) {
            throw new IllegalArgumentException("server.servlet.session.timeout phải > 0");
        }
        if (absoluteTimeout == null || absoluteTimeout.isZero() || absoluteTimeout.isNegative()) {
            throw new IllegalArgumentException("whattocook.auth.session-absolute-timeout phải > 0");
        }
        this.adminAccountService = adminAccountService;
        this.problemWriter = problemWriter;
        this.idleTimeout = idleTimeout;
        this.absoluteTimeout = absoluteTimeout;
        this.clock = clock;
    }

    @Override
    protected boolean shouldNotFilter(HttpServletRequest request) {
        String uri = request.getRequestURI();
        if (uri == null) {
            return true;
        }
        return uri.startsWith("/api/public/")
                || uri.startsWith("/actuator/")
                || "/api/auth/csrf".equals(uri)
                || "/api/auth/login".equals(uri);
    }

    @Override
    protected void doFilterInternal(
            HttpServletRequest request, HttpServletResponse response, FilterChain filterChain)
            throws ServletException, IOException {
        Authentication auth = SecurityContextHolder.getContext().getAuthentication();
        if (auth == null || !auth.isAuthenticated()) {
            filterChain.doFilter(request, response);
            return;
        }

        HttpSession session = request.getSession(false);
        Instant now = clock.instant();
        String failureDetail = validateActiveSessionFailureReason(
                auth, session, adminAccountService, idleTimeout, absoluteTimeout, now);
        if (failureDetail != null) {
            invalidateAndWriteUnauthorized(request, response, session, failureDetail);
            return;
        }
        if (auth.getPrincipal() instanceof AdminPrincipal && session != null) {
            session.setAttribute(LAST_ACTIVE_EPOCH_MILLIS_ATTR, now.toEpochMilli());
        }

        filterChain.doFilter(request, response);
    }

    /** Kiểm tra phiên admin còn hiệu lực (idle/absolute/enabled/tokenVersion) mà không làm mới idle timestamp. */
    public static String validateActiveSessionFailureReason(
            Authentication auth,
            HttpSession session,
            AdminAccountService adminAccountService,
            Duration idleTimeout,
            Duration absoluteTimeout,
            Instant now) {
        if (session != null) {
            Object rawLoginAt = session.getAttribute(LOGIN_AT_EPOCH_MILLIS_ATTR);
            if (rawLoginAt instanceof Long loginAtMillis) {
                Instant loginAt = Instant.ofEpochMilli(loginAtMillis);
                if (Duration.between(loginAt, now).compareTo(absoluteTimeout) >= 0) {
                    return "Phiên đăng nhập đã hết hạn.";
                }
                Object rawLastActive = session.getAttribute(LAST_ACTIVE_EPOCH_MILLIS_ATTR);
                if (rawLastActive instanceof Long lastActiveMillis) {
                    Instant lastActive = Instant.ofEpochMilli(lastActiveMillis);
                    if (Duration.between(lastActive, now).compareTo(idleTimeout) >= 0) {
                        return "Phiên đăng nhập đã hết hạn.";
                    }
                }
            } else if (auth.getPrincipal() instanceof AdminPrincipal) {
                return "Phiên đăng nhập không hợp lệ.";
            }
        }

        if (auth.getPrincipal() instanceof AdminPrincipal principal) {
            Optional<ActiveSessionCheck> active = adminAccountService.findActiveSessionCheck(principal.getId());
            if (active.isEmpty()
                    || !active.get().enabled()
                    || active.get().tokenVersion() != principal.getTokenVersion()) {
                return "Phiên đăng nhập không còn hiệu lực.";
            }
        }
        return null;
    }

    private void invalidateAndWriteUnauthorized(
            HttpServletRequest request, HttpServletResponse response, HttpSession session, String detail)
            throws IOException {
        if (session != null) {
            try {
                session.invalidate();
            } catch (IllegalStateException ignored) {
                // session already invalidated
            }
        }
        SecurityContextHolder.clearContext();
        problemWriter.write(request, response, HttpStatus.UNAUTHORIZED, "UNAUTHORIZED", detail);
    }
}
