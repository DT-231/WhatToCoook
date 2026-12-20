package com.whattocook.auth;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.whattocook.analytics.ViewEventRateLimiter;
import com.whattocook.analytics.ViewEventRateLimiterFilter;
import java.time.Clock;
import java.time.Duration;
import java.util.List;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnMissingBean;
import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.security.authentication.AuthenticationManager;
import org.springframework.security.authentication.ProviderManager;
import org.springframework.security.authentication.dao.DaoAuthenticationProvider;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.core.userdetails.UserDetailsService;
import org.springframework.security.core.userdetails.UsernameNotFoundException;
import org.springframework.security.crypto.factory.PasswordEncoderFactories;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.access.intercept.AuthorizationFilter;
import org.springframework.security.web.authentication.logout.CompositeLogoutHandler;
import org.springframework.security.web.authentication.logout.CookieClearingLogoutHandler;
import org.springframework.security.web.authentication.logout.LogoutHandler;
import org.springframework.security.web.authentication.logout.SecurityContextLogoutHandler;
import org.springframework.security.web.authentication.session.ChangeSessionIdAuthenticationStrategy;
import org.springframework.security.web.authentication.session.SessionAuthenticationStrategy;
import org.springframework.security.web.context.HttpSessionSecurityContextRepository;
import org.springframework.security.web.context.SecurityContextRepository;
import org.springframework.security.web.csrf.CookieCsrfTokenRepository;
import org.springframework.security.web.csrf.CsrfFilter;
import org.springframework.security.web.csrf.CsrfTokenRequestAttributeHandler;
import org.springframework.security.web.firewall.HttpFirewall;
import org.springframework.security.web.firewall.RequestRejectedHandler;
import org.springframework.security.web.firewall.StrictHttpFirewall;
import org.springframework.security.web.header.writers.ReferrerPolicyHeaderWriter.ReferrerPolicy;
import org.springframework.security.web.servlet.util.matcher.PathPatternRequestMatcher;

/**
 * Cấu hình bảo mật T13:
 * - Deny-by-default; mở /api/public/**, /actuator/health/**, /api/auth/csrf, /api/auth/login.
 * - /api/auth/me, /api/auth/logout yêu cầu phiên hợp lệ; /api/admin/** yêu cầu ROLE_ADMIN.
 * - CSRF bật qua CookieCsrfTokenRepository (cookie XSRF-TOKEN, header X-XSRF-TOKEN), giữ ngoại lệ đọc POST /api/public/recipes/match.
 * - CORS mặc định tắt; giữ đầy đủ security headers mặc định của Spring + Referrer-Policy.
 * - Lỗi 401/403/CSRF trả RFC 9457 ProblemDetail JSON, không redirect HTML.
 */
@Configuration
public class SecurityConfig {

    @Bean
    @ConditionalOnMissingBean(Clock.class)
    public Clock authClock() {
        return Clock.systemUTC();
    }

    @Bean
    public PasswordEncoder passwordEncoder() {
        return PasswordEncoderFactories.createDelegatingPasswordEncoder();
    }

    @Bean
    public PasswordPolicyValidator passwordPolicyValidator(
            @Value("${whattocook.auth.password-min-length:15}") int minLength) {
        return new PasswordPolicyValidator(minLength);
    }

    @Configuration
    @ConditionalOnWebApplication(type = ConditionalOnWebApplication.Type.SERVLET)
    static class ServletSecurityConfig {

        @Bean
        public SecurityProblemDetailWriter securityProblemDetailWriter(ObjectMapper objectMapper) {
            return new SecurityProblemDetailWriter(objectMapper);
        }

        @Bean
        public HttpFirewall httpFirewall() {
            StrictHttpFirewall firewall = new StrictHttpFirewall();
            // Cho phép %25 hợp lệ (vd. tham số chứa ký tự '%') đi tới filter phân quyền/CSRF; vẫn giữ chặn %2f, \, ;, //.
            firewall.setAllowUrlEncodedPercent(true);
            return firewall;
        }

        @Bean
        public RequestRejectedHandler requestRejectedHandler(SecurityProblemDetailWriter problemWriter) {
            return (request, response, ex) -> problemWriter.write(
                    request, response, HttpStatus.BAD_REQUEST, "BAD_REQUEST", "Đường dẫn yêu cầu không hợp lệ.");
        }

        @Bean
        public ClientIpResolver clientIpResolver(
                @Value("${whattocook.security.trusted-proxies:}") List<String> trustedProxies) {
            return new ClientIpResolver(trustedProxies);
        }

        @Bean
        public LoginRateLimiter loginRateLimiter(
                @Value("${whattocook.auth.rate-limit.max-failures-per-username:5}") int maxPerUsername,
                @Value("${whattocook.auth.rate-limit.max-failures-per-ip:20}") int maxPerIp,
                @Value("${whattocook.auth.rate-limit.window:5m}") Duration window,
                @Value("${whattocook.auth.rate-limit.max-tracked-keys:10000}") int maxTrackedKeys,
                Clock clock) {
            return new LoginRateLimiter(maxPerUsername, maxPerIp, window, maxTrackedKeys, clock);
        }

        @Bean
        public CookieCsrfTokenRepository cookieCsrfTokenRepository(
                @Value("${server.servlet.session.cookie.secure:false}") boolean cookieSecure) {
            CookieCsrfTokenRepository repo = CookieCsrfTokenRepository.withHttpOnlyFalse();
            repo.setCookieCustomizer(cookie -> cookie.sameSite("Lax").secure(cookieSecure).path("/"));
            return repo;
        }

        @Bean
        public UserDetailsService adminUserDetailsService(AdminUserRepository adminUserRepository) {
            return username -> adminUserRepository
                    .findByUsername(username)
                    .map(AdminPrincipal::fromEntity)
                    .orElseThrow(() -> new UsernameNotFoundException("User not found"));
        }

        @Bean
        public AuthenticationManager authenticationManager(
                UserDetailsService adminUserDetailsService, PasswordEncoder passwordEncoder) {
            DaoAuthenticationProvider provider = new DaoAuthenticationProvider(adminUserDetailsService);
            provider.setPasswordEncoder(passwordEncoder);
            return new ProviderManager(provider);
        }

        @Bean
        public SecurityContextRepository securityContextRepository() {
            return new HttpSessionSecurityContextRepository();
        }

        @Bean
        public SessionAuthenticationStrategy sessionAuthenticationStrategy() {
            return new ChangeSessionIdAuthenticationStrategy();
        }

        @Bean
        public LogoutHandler adminLogoutHandler() {
            SecurityContextLogoutHandler contextLogout = new SecurityContextLogoutHandler();
            contextLogout.setInvalidateHttpSession(true);
            contextLogout.setClearAuthentication(true);
            CookieClearingLogoutHandler clearCookies = new CookieClearingLogoutHandler("JSESSIONID", "XSRF-TOKEN");
            return new CompositeLogoutHandler(contextLogout, clearCookies);
        }

        @Bean
        public SecurityFilterChain filterChain(
                HttpSecurity http,
                CookieCsrfTokenRepository csrfTokenRepository,
                SecurityContextRepository securityContextRepository,
                SecurityProblemDetailWriter problemWriter,
                AdminAccountService adminAccountService,
                ViewEventRateLimiter viewEventRateLimiter,
                ObjectMapper objectMapper,
                @Value("${server.servlet.session.timeout:30m}") Duration sessionIdleTimeout,
                @Value("${whattocook.auth.session-absolute-timeout:8h}") Duration sessionAbsoluteTimeout,
                Clock clock)
                throws Exception {
            CsrfTokenRequestAttributeHandler csrfAttrHandler = new CsrfTokenRequestAttributeHandler();
            ViewEventRateLimiterFilter viewEventRateLimiterFilter =
                    new ViewEventRateLimiterFilter(viewEventRateLimiter, objectMapper, problemWriter);
            AdminSessionValidationFilter sessionValidationFilter = new AdminSessionValidationFilter(
                    adminAccountService, problemWriter, sessionIdleTimeout, sessionAbsoluteTimeout, clock);

            return http
                    .securityContext(sc -> sc.securityContextRepository(securityContextRepository))
                    .csrf(csrf -> csrf
                            .csrfTokenRepository(csrfTokenRepository)
                            .csrfTokenRequestHandler(csrfAttrHandler)
                            // POST chỉ đọc để tránh URL dài (T07); giữ nguyên CSRF cho mọi thao tác khác gồm cả login (SEC-30).
                            .ignoringRequestMatchers(PathPatternRequestMatcher.withDefaults()
                                    .matcher(HttpMethod.POST, "/api/public/recipes/match")))
                    .headers(headers -> headers
                            .referrerPolicy(referrer -> referrer.policy(ReferrerPolicy.STRICT_ORIGIN_WHEN_CROSS_ORIGIN)))
                    .authorizeHttpRequests(auth -> auth
                            .requestMatchers("/api/public/**", "/actuator/health/**").permitAll()
                            .requestMatchers(HttpMethod.GET, "/api/auth/csrf").permitAll()
                            .requestMatchers(HttpMethod.POST, "/api/auth/login").permitAll()
                            .requestMatchers(HttpMethod.GET, "/api/auth/me").authenticated()
                            .requestMatchers(HttpMethod.POST, "/api/auth/logout").authenticated()
                            .requestMatchers("/api/admin/**").hasRole("ADMIN")
                            .anyRequest().denyAll())
                    .addFilterBefore(viewEventRateLimiterFilter, CsrfFilter.class)
                    .addFilterBefore(sessionValidationFilter, AuthorizationFilter.class)
                    .exceptionHandling(ex -> ex
                            .authenticationEntryPoint((req, res, authEx) -> problemWriter.write(
                                    req, res, HttpStatus.UNAUTHORIZED, "UNAUTHORIZED", "Vui lòng đăng nhập để tiếp tục."))
                            .accessDeniedHandler((req, res, deniedEx) -> problemWriter.write(
                                    req, res, HttpStatus.FORBIDDEN, "FORBIDDEN", "Không có quyền thực hiện thao tác này.")))
                    .build();
        }
    }
}
