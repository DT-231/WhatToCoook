package com.whattocook.member;

import com.whattocook.auth.SecurityProblemDetailWriter;
import com.whattocook.member.MemberAccountService.ActiveMemberSessionState;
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
import org.springframework.dao.DataAccessException;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.filter.OncePerRequestFilter;

/**
 * Kiểm tra phiên thành viên trên mỗi request cần quyền member (T27 §4.2):
 * - Idle timeout (30m) và absolute timeout (8h) theo Clock.
 * - Đối chiếu DB: thành viên còn tồn tại, đã xác minh và {@code credentialVersion} khớp phiên.
 * - Nếu DB lỗi -> từ chối truy cập 503, không tin cache phiên cũ.
 */
public final class MemberSessionValidationFilter extends OncePerRequestFilter {

    private final MemberAccountService memberAccountService;
    private final MemberSessionRegistry sessionRegistry;
    private final SecurityProblemDetailWriter problemWriter;
    private final Clock clock;

    public MemberSessionValidationFilter(
            MemberAccountService memberAccountService,
            MemberSessionRegistry sessionRegistry,
            SecurityProblemDetailWriter problemWriter,
            Clock clock) {
        this.memberAccountService = memberAccountService;
        this.sessionRegistry = sessionRegistry;
        this.problemWriter = problemWriter;
        this.clock = clock;
    }

    @Override
    protected boolean shouldNotFilter(HttpServletRequest request) {
        String uri = request.getRequestURI();
        if (uri == null || !uri.startsWith("/api/member/")) {
            return true;
        }
        return "/api/member/csrf".equals(uri)
                || "/api/member/register".equals(uri)
                || "/api/member/verification/resend".equals(uri)
                || "/api/member/verification/confirm".equals(uri)
                || "/api/member/login".equals(uri)
                || "/api/member/password/forgot".equals(uri)
                || "/api/member/password/reset".equals(uri);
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

        if (!(auth.getPrincipal() instanceof MemberPrincipal principal)) {
            // Principal khác (vd. MockMvc ROLE_ADMIN dùng chéo) để AuthorizationFilter trả 403 FORBIDDEN.
            filterChain.doFilter(request, response);
            return;
        }

        HttpSession session = request.getSession(false);
        Instant now = clock.instant();
        if (session != null) {
            Object rawLoginAt = session.getAttribute(MemberSessionRegistry.LOGIN_AT_EPOCH_MILLIS_ATTR);
            Object rawLastActive = session.getAttribute(MemberSessionRegistry.LAST_ACTIVE_EPOCH_MILLIS_ATTR);
            if (!(rawLoginAt instanceof Long loginAtMillis) || !(rawLastActive instanceof Long lastActiveMillis)) {
                invalidateAndWriteUnauthorized(request, response, session, principal.getMemberId(),
                        "Phiên đăng nhập không hợp lệ.");
                return;
            }
            if (Duration.between(Instant.ofEpochMilli(loginAtMillis), now).compareTo(sessionRegistry.absoluteTimeout()) >= 0
                    || Duration.between(Instant.ofEpochMilli(lastActiveMillis), now).compareTo(sessionRegistry.idleTimeout()) >= 0) {
                invalidateAndWriteUnauthorized(request, response, session, principal.getMemberId(),
                        "Phiên đăng nhập đã hết hạn.");
                return;
            }
        }

        Optional<ActiveMemberSessionState> state;
        try {
            state = memberAccountService.findActiveSessionState(principal.getMemberId());
        } catch (DataAccessException ex) {
            problemWriter.write(
                    request,
                    response,
                    HttpStatus.SERVICE_UNAVAILABLE,
                    "SERVICE_UNAVAILABLE",
                    "Hệ thống tạm thời không xác thực được phiên.");
            return;
        }

        if (state.isEmpty()
                || !state.get().verified()
                || state.get().credentialVersion() != principal.getCredentialVersion()) {
            invalidateAndWriteUnauthorized(request, response, session, principal.getMemberId(),
                    "Phiên đăng nhập không còn hiệu lực.");
            return;
        }

        if (session != null) {
            session.setAttribute(MemberSessionRegistry.LAST_ACTIVE_EPOCH_MILLIS_ATTR, now.toEpochMilli());
        }
        filterChain.doFilter(request, response);
    }

    private void invalidateAndWriteUnauthorized(
            HttpServletRequest request,
            HttpServletResponse response,
            HttpSession session,
            long memberId,
            String detail)
            throws IOException {
        if (session != null) {
            sessionRegistry.unregisterSession(memberId, session.getId());
            try {
                session.invalidate();
            } catch (IllegalStateException ignored) {
                // Đã hết hạn sẵn
            }
        }
        SecurityContextHolder.clearContext();
        problemWriter.write(request, response, HttpStatus.UNAUTHORIZED, "UNAUTHORIZED", detail);
    }
}
