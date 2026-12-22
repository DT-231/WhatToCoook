package com.whattocook.member;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.annotation.JsonDeserialize;
import com.whattocook.auth.ClientIpResolver;
import com.whattocook.common.validation.StrictJson;
import com.whattocook.member.MemberAccountService.DeletedMemberNotice;
import com.whattocook.member.MemberAccountService.MemberProfile;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.servlet.http.HttpSession;
import java.time.Clock;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContext;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.core.context.SecurityContextHolderStrategy;
import org.springframework.security.web.authentication.logout.LogoutHandler;
import org.springframework.security.web.authentication.session.SessionAuthenticationStrategy;
import org.springframework.security.web.context.SecurityContextRepository;
import org.springframework.security.web.csrf.CsrfToken;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * 10 endpoint tài khoản thành viên dưới {@code /api/member/**} (T27 §4.3).
 * Tách biệt hoàn toàn khỏi {@code /api/auth/**} và {@code /api/admin/**}.
 */
@RestController
@RequestMapping("/api/member")
@ConditionalOnWebApplication(type = ConditionalOnWebApplication.Type.SERVLET)
public class MemberController {

    public static final String VERIFICATION_ACCEPTED_CODE = "MEMBER_VERIFICATION_REQUEST_ACCEPTED";
    public static final String RESET_ACCEPTED_CODE = "MEMBER_RESET_REQUEST_ACCEPTED";

    public record CsrfResponse(String headerName, String token) {}

    public record AcceptedResponse(String messageCode) {}

    public record LoginResponse(boolean authenticated) {}

    public record MeResponse(String email, String displayName) {}

    public record DeleteAccountResponse(boolean deleted, boolean notificationSent) {}

    @JsonIgnoreProperties(ignoreUnknown = false)
    public record RegisterRequest(
            @JsonDeserialize(using = StrictJson.StrictString.class) String email,
            @JsonDeserialize(using = StrictJson.StrictString.class) String displayName,
            @JsonDeserialize(using = StrictJson.StrictString.class) String locale) {}

    @JsonIgnoreProperties(ignoreUnknown = false)
    public record EmailActionRequest(
            @JsonDeserialize(using = StrictJson.StrictString.class) String email,
            @JsonDeserialize(using = StrictJson.StrictString.class) String locale) {}

    @JsonIgnoreProperties(ignoreUnknown = false)
    public record TokenPasswordRequest(
            @JsonDeserialize(using = StrictJson.StrictString.class) String token,
            @JsonDeserialize(using = StrictJson.StrictString.class) String password) {}

    @JsonIgnoreProperties(ignoreUnknown = false)
    public record MemberLoginRequest(
            @JsonDeserialize(using = StrictJson.StrictString.class) String email,
            @JsonDeserialize(using = StrictJson.StrictString.class) String password) {}

    @JsonIgnoreProperties(ignoreUnknown = false)
    public record DeleteAccountRequest(
            @JsonDeserialize(using = StrictJson.StrictString.class) String password) {}

    private final SecurityContextHolderStrategy securityContextHolderStrategy =
            SecurityContextHolder.getContextHolderStrategy();
    private final MemberAccountService memberAccountService;
    private final MemberMailService memberMailService;
    private final MemberSessionRegistry memberSessionRegistry;
    private final ClientIpResolver clientIpResolver;
    private final SecurityContextRepository memberSecurityContextRepository;
    private final SessionAuthenticationStrategy sessionAuthenticationStrategy;
    private final LogoutHandler memberLogoutHandler;
    private final ObjectMapper strictObjectMapper;
    private final Clock clock;

    public MemberController(
            MemberAccountService memberAccountService,
            MemberMailService memberMailService,
            MemberSessionRegistry memberSessionRegistry,
            ClientIpResolver clientIpResolver,
            @Qualifier("memberSecurityContextRepository") SecurityContextRepository memberSecurityContextRepository,
            SessionAuthenticationStrategy sessionAuthenticationStrategy,
            @Qualifier("memberLogoutHandler") LogoutHandler memberLogoutHandler,
            ObjectMapper objectMapper,
            Clock clock) {
        this.memberAccountService = memberAccountService;
        this.memberMailService = memberMailService;
        this.memberSessionRegistry = memberSessionRegistry;
        this.clientIpResolver = clientIpResolver;
        this.memberSecurityContextRepository = memberSecurityContextRepository;
        this.sessionAuthenticationStrategy = sessionAuthenticationStrategy;
        this.memberLogoutHandler = memberLogoutHandler;
        this.strictObjectMapper = objectMapper.copy().enable(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES);
        this.clock = clock;
    }

    @GetMapping("/csrf")
    public ResponseEntity<CsrfResponse> csrf(CsrfToken csrfToken) {
        String token = csrfToken.getToken();
        return ResponseEntity.ok()
                .header(HttpHeaders.CACHE_CONTROL, "no-store")
                .body(new CsrfResponse(csrfToken.getHeaderName(), token));
    }

    @PostMapping("/register")
    public ResponseEntity<AcceptedResponse> register(
            @RequestBody String rawBody, HttpServletRequest request) {
        RegisterRequest body = parseStrictJson(rawBody, RegisterRequest.class);
        memberAccountService.register(
                body.email(), body.displayName(), body.locale(), clientIpResolver.resolve(request));
        return ResponseEntity.status(HttpStatus.ACCEPTED)
                .header(HttpHeaders.CACHE_CONTROL, "no-store")
                .body(new AcceptedResponse(VERIFICATION_ACCEPTED_CODE));
    }

    @PostMapping("/verification/resend")
    public ResponseEntity<AcceptedResponse> resendVerification(
            @RequestBody String rawBody, HttpServletRequest request) {
        EmailActionRequest body = parseStrictJson(rawBody, EmailActionRequest.class);
        memberAccountService.resendVerification(body.email(), body.locale(), clientIpResolver.resolve(request));
        return ResponseEntity.status(HttpStatus.ACCEPTED)
                .header(HttpHeaders.CACHE_CONTROL, "no-store")
                .body(new AcceptedResponse(VERIFICATION_ACCEPTED_CODE));
    }

    @PostMapping("/verification/confirm")
    public ResponseEntity<Void> confirmVerification(@RequestBody String rawBody) {
        TokenPasswordRequest body = parseStrictJson(rawBody, TokenPasswordRequest.class);
        memberAccountService.confirmVerification(body.token(), body.password());
        return ResponseEntity.noContent()
                .header(HttpHeaders.CACHE_CONTROL, "no-store")
                .build();
    }

    @PostMapping("/login")
    public ResponseEntity<LoginResponse> login(
            @RequestBody String rawBody,
            HttpServletRequest request,
            HttpServletResponse response) {
        MemberLoginRequest body = parseStrictJson(rawBody, MemberLoginRequest.class);
        MemberPrincipal principal = memberAccountService.authenticate(
                body.email(), body.password(), clientIpResolver.resolve(request));

        HttpSession preSession = request.getSession(false);
        memberSessionRegistry.ensureCapacityForNewSession(preSession != null);

        Authentication authenticated = UsernamePasswordAuthenticationToken.authenticated(
                principal, null, principal.getAuthorities());
        if (preSession != null) {
            memberSessionRegistry.unregisterSession(principal.getMemberId(), preSession.getId());
            sessionAuthenticationStrategy.onAuthentication(authenticated, request, response);
        }

        HttpSession session = request.getSession(true);
        long nowMillis = clock.instant().toEpochMilli();
        session.setAttribute(MemberSessionRegistry.MEMBER_ID_ATTR, principal.getMemberId());
        session.setAttribute(MemberSessionRegistry.LOGIN_AT_EPOCH_MILLIS_ATTR, nowMillis);
        session.setAttribute(MemberSessionRegistry.LAST_ACTIVE_EPOCH_MILLIS_ATTR, nowMillis);

        SecurityContext context = securityContextHolderStrategy.createEmptyContext();
        context.setAuthentication(authenticated);
        securityContextHolderStrategy.setContext(context);
        memberSecurityContextRepository.saveContext(context, request, response);
        memberSessionRegistry.registerSession(principal.getMemberId(), session.getId());

        return ResponseEntity.ok()
                .header(HttpHeaders.CACHE_CONTROL, "no-store")
                .body(new LoginResponse(true));
    }

    @GetMapping("/me")
    public ResponseEntity<MeResponse> me(Authentication authentication) {
        MemberPrincipal principal = (MemberPrincipal) authentication.getPrincipal();
        MemberProfile profile = memberAccountService.getMemberProfile(principal.getMemberId());
        return ResponseEntity.ok()
                .header(HttpHeaders.CACHE_CONTROL, "no-store")
                .body(new MeResponse(profile.email(), profile.displayName()));
    }

    @PostMapping("/logout")
    public ResponseEntity<Void> logout(
            Authentication authentication, HttpServletRequest request, HttpServletResponse response) {
        HttpSession session = request.getSession(false);
        if (session != null && authentication != null && authentication.getPrincipal() instanceof MemberPrincipal p) {
            memberSessionRegistry.unregisterSession(p.getMemberId(), session.getId());
        }
        memberLogoutHandler.logout(request, response, authentication);
        return ResponseEntity.noContent()
                .header(HttpHeaders.CACHE_CONTROL, "no-store")
                .build();
    }

    @PostMapping("/password/forgot")
    public ResponseEntity<AcceptedResponse> forgotPassword(
            @RequestBody String rawBody, HttpServletRequest request) {
        EmailActionRequest body = parseStrictJson(rawBody, EmailActionRequest.class);
        memberAccountService.forgotPassword(body.email(), body.locale(), clientIpResolver.resolve(request));
        return ResponseEntity.status(HttpStatus.ACCEPTED)
                .header(HttpHeaders.CACHE_CONTROL, "no-store")
                .body(new AcceptedResponse(RESET_ACCEPTED_CODE));
    }

    @PostMapping("/password/reset")
    public ResponseEntity<Void> resetPassword(@RequestBody String rawBody) {
        TokenPasswordRequest body = parseStrictJson(rawBody, TokenPasswordRequest.class);
        long memberId = memberAccountService.resetPassword(body.token(), body.password());
        memberSessionRegistry.revokeAllSessionsForMember(memberId);
        return ResponseEntity.noContent()
                .header(HttpHeaders.CACHE_CONTROL, "no-store")
                .build();
    }

    @PostMapping("/account/delete")
    public ResponseEntity<DeleteAccountResponse> deleteAccount(
            @RequestBody String rawBody,
            Authentication authentication,
            HttpServletRequest request,
            HttpServletResponse response) {
        DeleteAccountRequest body = parseStrictJson(rawBody, DeleteAccountRequest.class);
        MemberPrincipal principal = (MemberPrincipal) authentication.getPrincipal();
        DeletedMemberNotice notice = memberAccountService.deleteAccount(
                principal.getMemberId(),
                principal.getCredentialVersion(),
                body.password(),
                clientIpResolver.resolve(request));

        // Chỉ sau khi commit xóa thành công mới hủy phiên/cookie và thử gửi thư thông báo đúng một lần (MA-BR16).
        memberLogoutHandler.logout(request, response, authentication);
        memberSessionRegistry.revokeAllSessionsForMember(notice.memberId());
        boolean notificationSent =
                memberMailService.sendDeleteNoticeSync(notice.emailCanonical(), notice.locale());

        return ResponseEntity.ok()
                .header(HttpHeaders.CACHE_CONTROL, "no-store")
                .body(new DeleteAccountResponse(true, notificationSent));
    }

    private <T> T parseStrictJson(String rawBody, Class<T> targetClass) {
        try {
            T parsed = strictObjectMapper.readValue(rawBody, targetClass);
            if (parsed == null) {
                throw new MemberExceptions.MemberValidationException(
                        "BAD_REQUEST", "Dữ liệu JSON không hợp lệ.", java.util.List.of());
            }
            return parsed;
        } catch (JsonProcessingException ex) {
            throw new MemberExceptions.MemberValidationException(
                    "BAD_REQUEST", "Dữ liệu JSON không hợp lệ.", java.util.List.of());
        }
    }
}
