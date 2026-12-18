package com.whattocook.auth;

import com.fasterxml.jackson.databind.annotation.JsonDeserialize;
import com.whattocook.common.validation.StrictJson;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.servlet.http.HttpSession;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.Size;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.util.List;
import java.util.OptionalLong;
import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ProblemDetail;
import org.springframework.http.ResponseEntity;
import org.springframework.security.authentication.AuthenticationManager;
import org.springframework.security.authentication.DisabledException;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.AuthenticationException;
import org.springframework.security.core.GrantedAuthority;
import org.springframework.security.core.context.SecurityContext;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.core.context.SecurityContextHolderStrategy;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.web.authentication.logout.LogoutHandler;
import org.springframework.security.web.authentication.session.SessionAuthenticationStrategy;
import org.springframework.security.web.context.SecurityContextRepository;
import org.springframework.security.web.csrf.CsrfToken;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/auth")
@ConditionalOnWebApplication(type = ConditionalOnWebApplication.Type.SERVLET)
public class AuthController {

    private static final String GENERIC_LOGIN_ERROR = "Thông tin đăng nhập không hợp lệ.";

    public record CsrfResponse(String headerName, String token) {}

    public record LoginRequest(
            @JsonDeserialize(using = StrictJson.StrictString.class)
            @NotBlank(message = "Tài khoản không được để trống")
            @Size(max = 256, message = "Tài khoản quá dài")
            String username,
            @JsonDeserialize(using = StrictJson.StrictString.class)
            @NotEmpty(message = "Mật khẩu không được để trống")
            @Size(max = 256, message = "Mật khẩu quá dài")
            String password) {}

    public record AuthUserResponse(String username, List<String> roles) {}

    private final SecurityContextHolderStrategy securityContextHolderStrategy =
            SecurityContextHolder.getContextHolderStrategy();
    private final AuthenticationManager authenticationManager;
    private final SecurityContextRepository securityContextRepository;
    private final SessionAuthenticationStrategy sessionAuthenticationStrategy;
    private final LogoutHandler logoutHandler;
    private final LoginRateLimiter loginRateLimiter;
    private final ClientIpResolver clientIpResolver;
    private final PasswordEncoder passwordEncoder;
    private final String dummyTimingHash;
    private final Clock clock;

    public AuthController(
            AuthenticationManager authenticationManager,
            SecurityContextRepository securityContextRepository,
            SessionAuthenticationStrategy sessionAuthenticationStrategy,
            LogoutHandler logoutHandler,
            LoginRateLimiter loginRateLimiter,
            ClientIpResolver clientIpResolver,
            PasswordEncoder passwordEncoder,
            Clock clock) {
        this.authenticationManager = authenticationManager;
        this.securityContextRepository = securityContextRepository;
        this.sessionAuthenticationStrategy = sessionAuthenticationStrategy;
        this.logoutHandler = logoutHandler;
        this.loginRateLimiter = loginRateLimiter;
        this.clientIpResolver = clientIpResolver;
        this.passwordEncoder = passwordEncoder;
        this.dummyTimingHash = passwordEncoder.encode("wtc-timing-mitigation-placeholder");
        this.clock = clock;
    }

    @GetMapping("/csrf")
    public ResponseEntity<CsrfResponse> csrf(CsrfToken csrfToken) {
        // Gọi getToken() để buộc DeferredCsrfToken ghi cookie XSRF-TOKEN vào response.
        String token = csrfToken.getToken();
        return ResponseEntity.ok()
                .header(HttpHeaders.CACHE_CONTROL, "no-store")
                .body(new CsrfResponse(csrfToken.getHeaderName(), token));
    }

    @PostMapping("/login")
    public ResponseEntity<?> login(
            @Valid @RequestBody LoginRequest body,
            HttpServletRequest request,
            HttpServletResponse response) {
        String clientIp = clientIpResolver.resolve(request);
        OptionalLong retryAfter = loginRateLimiter.checkRetryAfterSeconds(body.username(), clientIp);
        if (retryAfter.isPresent()) {
            ProblemDetail pd = SecurityProblemDetailWriter.create(
                    request,
                    HttpStatus.TOO_MANY_REQUESTS,
                    "TOO_MANY_REQUESTS",
                    "Quá nhiều lần đăng nhập thất bại. Vui lòng thử lại sau.");
            return ResponseEntity.status(HttpStatus.TOO_MANY_REQUESTS)
                    .contentType(MediaType.APPLICATION_PROBLEM_JSON)
                    .header(HttpHeaders.CACHE_CONTROL, "no-store")
                    .header(HttpHeaders.RETRY_AFTER, Long.toString(retryAfter.getAsLong()))
                    .body(pd);
        }

        if (body.password().getBytes(StandardCharsets.UTF_8).length
                > PasswordPolicyValidator.MAX_BCRYPT_UTF8_BYTES) {
            passwordEncoder.matches("wtc-overlong-password-probe", dummyTimingHash);
            loginRateLimiter.recordFailure(body.username(), clientIp);
            return unauthorizedLogin(request);
        }

        Authentication authenticated;
        try {
            authenticated = authenticationManager.authenticate(
                    UsernamePasswordAuthenticationToken.unauthenticated(body.username(), body.password()));
        } catch (DisabledException ex) {
            // Chạy matches với hash giả để thời gian phản hồi không lộ tài khoản bị vô hiệu (SEC-13).
            passwordEncoder.matches(body.password(), dummyTimingHash);
            loginRateLimiter.recordFailure(body.username(), clientIp);
            return unauthorizedLogin(request);
        } catch (AuthenticationException ex) {
            loginRateLimiter.recordFailure(body.username(), clientIp);
            return unauthorizedLogin(request);
        }

        HttpSession preSession = request.getSession(false);
        if (preSession != null) {
            sessionAuthenticationStrategy.onAuthentication(authenticated, request, response);
        }
        HttpSession session = request.getSession(true);
        long loginEpochMillis = clock.instant().toEpochMilli();
        session.setAttribute(AdminSessionValidationFilter.LOGIN_AT_EPOCH_MILLIS_ATTR, loginEpochMillis);
        session.setAttribute(AdminSessionValidationFilter.LAST_ACTIVE_EPOCH_MILLIS_ATTR, loginEpochMillis);

        SecurityContext context = securityContextHolderStrategy.createEmptyContext();
        context.setAuthentication(authenticated);
        securityContextHolderStrategy.setContext(context);
        securityContextRepository.saveContext(context, request, response);

        return ResponseEntity.ok()
                .header(HttpHeaders.CACHE_CONTROL, "no-store")
                .body(toUserResponse(authenticated));
    }

    @PostMapping("/logout")
    public ResponseEntity<Void> logout(
            Authentication authentication, HttpServletRequest request, HttpServletResponse response) {
        logoutHandler.logout(request, response, authentication);
        return ResponseEntity.noContent()
                .header(HttpHeaders.CACHE_CONTROL, "no-store")
                .build();
    }

    @GetMapping("/me")
    public ResponseEntity<AuthUserResponse> me(Authentication authentication) {
        return ResponseEntity.ok()
                .header(HttpHeaders.CACHE_CONTROL, "no-store")
                .body(toUserResponse(authentication));
    }

    private static ResponseEntity<ProblemDetail> unauthorizedLogin(HttpServletRequest request) {
        ProblemDetail pd = SecurityProblemDetailWriter.create(
                request, HttpStatus.UNAUTHORIZED, "UNAUTHORIZED", GENERIC_LOGIN_ERROR);
        return ResponseEntity.status(HttpStatus.UNAUTHORIZED)
                .contentType(MediaType.APPLICATION_PROBLEM_JSON)
                .header(HttpHeaders.CACHE_CONTROL, "no-store")
                .body(pd);
    }

    private static AuthUserResponse toUserResponse(Authentication authentication) {
        List<String> roles = authentication.getAuthorities().stream()
                .map(GrantedAuthority::getAuthority)
                .sorted()
                .toList();
        return new AuthUserResponse(authentication.getName(), roles);
    }
}
