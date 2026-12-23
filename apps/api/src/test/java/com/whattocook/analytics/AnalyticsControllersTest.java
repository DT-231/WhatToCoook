package com.whattocook.analytics;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.SerializationFeature;
import com.whattocook.auth.SecurityProblemDetailWriter;
import com.whattocook.common.ApiExceptionHandler;
import jakarta.servlet.Filter;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletRequest;
import jakarta.servlet.ServletResponse;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.converter.json.Jackson2ObjectMapperBuilder;
import org.springframework.http.converter.json.MappingJackson2HttpMessageConverter;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

class AnalyticsControllersTest {

    private static final Instant FIXED_NOW = Instant.parse("2026-12-20T17:00:00Z");

    private ViewEventRateLimiter rateLimiter;
    private List<String> recordedCalls;
    private MockMvc eventMvc;
    private MockMvc adminMvc;

    @BeforeEach
    void setUp() {
        Clock clock = Clock.fixed(FIXED_NOW, ZoneOffset.UTC);
        ObjectMapper objectMapper = Jackson2ObjectMapperBuilder.json()
                .featuresToDisable(SerializationFeature.WRITE_DATES_AS_TIMESTAMPS)
                .build();

        rateLimiter = new ViewEventRateLimiter(
                30, Duration.ofMinutes(1), 5, Duration.ofMinutes(1), 100, clock);
        recordedCalls = new ArrayList<>();

        JdbcTemplate stubJdbc = new JdbcTemplate();
        ViewAnalyticsService stubAnalyticsService = new ViewAnalyticsService(
                stubJdbc,
                new NamedParameterJdbcTemplate(stubJdbc),
                clock,
                true,
                Duration.ofMinutes(30),
                1000,
                5000,
                7,
                90,
                20,
                100) {
            @Override
            public RecordOutcome recordPublicView(String recipeId, String sessionKey) {
                recordedCalls.add(recipeId + ":" + sessionKey);
                return RecordOutcome.COUNTED;
            }
        };

        ViewEventController eventController = new ViewEventController(
                rateLimiter,
                stubAnalyticsService,
                objectMapper,
                null,
                Duration.ofMinutes(30),
                Duration.ofHours(8),
                clock);
        AnalyticsAdminController adminController = new AnalyticsAdminController(stubAnalyticsService);

        eventMvc = MockMvcBuilders.standaloneSetup(eventController)
                .setControllerAdvice(new ApiExceptionHandler())
                .setMessageConverters(new MappingJackson2HttpMessageConverter(objectMapper))
                .build();

        adminMvc = MockMvcBuilders.standaloneSetup(adminController)
                .setControllerAdvice(new ApiExceptionHandler())
                .setMessageConverters(new MappingJackson2HttpMessageConverter(objectMapper))
                .build();
    }

    @Test
    void rejectsInvalidPayloadsAndStillCountsThemAgainstGlobalLimiter() throws Exception {
        // 1. Malformed JSON -> 400, counts 1 toward global=5
        eventMvc.perform(post("/api/public/events/view")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{bad"))
                .andExpect(status().isBadRequest())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"));

        // 2. Non-string sessionId -> 400, counts 2
        eventMvc.perform(post("/api/public/events/view")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"recipeId\":\"r1\",\"sessionId\":12345678}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"));

        // 3. Too-short sessionId -> 400, counts 3
        eventMvc.perform(post("/api/public/events/view")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"recipeId\":\"r1\",\"sessionId\":\"short\"}"))
                .andExpect(status().isBadRequest());

        // 4. Empty body -> 400, counts 4
        eventMvc.perform(post("/api/public/events/view")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(""))
                .andExpect(status().isBadRequest());

        // 5. Valid request -> 204, counts 5
        eventMvc.perform(post("/api/public/events/view")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"recipeId\":\"r1\",\"sessionId\":\"session-valid-1\"}"))
                .andExpect(status().isNoContent());

        // 6. Global=5 exhausted -> 429 + Retry-After
        eventMvc.perform(post("/api/public/events/view")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"recipeId\":\"r1\",\"sessionId\":\"session-valid-2\"}"))
                .andExpect(status().isTooManyRequests())
                .andExpect(header().exists(HttpHeaders.RETRY_AFTER))
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.code").value("TOO_MANY_REQUESTS"));

        assertThat(recordedCalls).containsExactly("r1:session-valid-1");
    }

    @Test
    void excludesPrefetchAndKnownBotUserAgentsWithoutRecording() throws Exception {
        for (String[] headerPair : new String[][] {
            {"Purpose", "prefetch"},
            {"Sec-Purpose", "prefetch;prerender"},
            {"X-Moz", "prefetch"},
            {"Next-Router-Prefetch", "1"},
            {"X-Nextjs-Data", "1"},
        }) {
            eventMvc.perform(post("/api/public/events/view")
                            .header(headerPair[0], headerPair[1])
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"recipeId\":\"r1\",\"sessionId\":\"session-valid-1\"}"))
                    .andExpect(status().isNoContent());
        }

        assertThat(rateLimiter.currentGlobalCount()).isEqualTo(5);
        assertThat(recordedCalls).isEmpty();
    }

    @Test
    void excludesKnownBotUserAgentsWithoutRecording() throws Exception {
        eventMvc.perform(post("/api/public/events/view")
                        .header(HttpHeaders.USER_AGENT, "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"recipeId\":\"r1\",\"sessionId\":\"session-valid-3\"}"))
                .andExpect(status().isNoContent());

        assertThat(recordedCalls).isEmpty();
    }

    @Test
    void filterCountsOncePerValidRequestAndCountsBeforeDownstreamCsrfRejection() throws Exception {
        ObjectMapper om = Jackson2ObjectMapperBuilder.json()
                .featuresToDisable(SerializationFeature.WRITE_DATES_AS_TIMESTAMPS)
                .build();
        Clock clock = Clock.fixed(FIXED_NOW, ZoneOffset.UTC);
        ViewEventRateLimiter filterLimiter = new ViewEventRateLimiter(
                30, Duration.ofMinutes(1), 5, Duration.ofMinutes(1), 100, clock);
        SecurityProblemDetailWriter problemWriter = new SecurityProblemDetailWriter(om);
        ViewEventRateLimiterFilter limiterFilter =
                new ViewEventRateLimiterFilter(filterLimiter, om, problemWriter);

        JdbcTemplate stubJdbc = new JdbcTemplate();
        List<String> calls = new ArrayList<>();
        ViewAnalyticsService stubSvc = new ViewAnalyticsService(
                stubJdbc,
                new NamedParameterJdbcTemplate(stubJdbc),
                clock,
                true,
                Duration.ofMinutes(30),
                1000,
                5000,
                7,
                90,
                20,
                100) {
            @Override
            public RecordOutcome recordPublicView(String recipeId, String sessionKey) {
                calls.add(recipeId + ":" + sessionKey);
                return RecordOutcome.COUNTED;
            }
        };
        ViewEventController controller = new ViewEventController(
                filterLimiter,
                stubSvc,
                om,
                null,
                Duration.ofMinutes(30),
                Duration.ofHours(8),
                clock);

        Filter rejectMissingCsrf = (ServletRequest req, ServletResponse res, FilterChain chain) -> {
            HttpServletRequest httpReq = (HttpServletRequest) req;
            if (httpReq.getHeader("X-XSRF-TOKEN") == null) {
                problemWriter.write(
                        httpReq,
                        (HttpServletResponse) res,
                        org.springframework.http.HttpStatus.FORBIDDEN,
                        "FORBIDDEN",
                        "Missing CSRF");
                return;
            }
            chain.doFilter(req, res);
        };

        MockMvc filteredMvc = MockMvcBuilders.standaloneSetup(controller)
                .addFilters(limiterFilter, rejectMissingCsrf)
                .setControllerAdvice(new ApiExceptionHandler())
                .setMessageConverters(new MappingJackson2HttpMessageConverter(om))
                .build();

        // 1..3: missing CSRF -> 403, counted once each (global=3)
        for (int i = 0; i < 3; i++) {
            filteredMvc.perform(post("/api/public/events/view")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"recipeId\":\"r1\",\"sessionId\":\"sess-filter-1\"}"))
                    .andExpect(status().isForbidden())
                    .andExpect(jsonPath("$.code").value("FORBIDDEN"));
        }
        assertThat(filterLimiter.currentGlobalCount()).isEqualTo(3);

        // 4..5: valid CSRF -> 204, counted ONCE per request (not twice!), global=5
        for (int i = 0; i < 2; i++) {
            filteredMvc.perform(post("/api/public/events/view")
                            .header("X-XSRF-TOKEN", "ok")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"recipeId\":\"r1\",\"sessionId\":\"sess-filter-2\"}"))
                    .andExpect(status().isNoContent());
        }
        assertThat(filterLimiter.currentGlobalCount()).isEqualTo(5);
        assertThat(calls).containsExactly("r1:sess-filter-2", "r1:sess-filter-2");

        // 6: missing CSRF when global=5 exhausted -> 429 + Retry-After before CSRF filter
        filteredMvc.perform(post("/api/public/events/view")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"recipeId\":\"r1\",\"sessionId\":\"sess-filter-3\"}"))
                .andExpect(status().isTooManyRequests())
                .andExpect(header().exists(HttpHeaders.RETRY_AFTER))
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.code").value("TOO_MANY_REQUESTS"));
    }

    @Test
    void validatesAdminReportDateRangeAndBounds() throws Exception {
        adminMvc.perform(get("/api/admin/analytics/recipes")
                        .param("from", "2026-12-21")
                        .param("to", "2026-12-15"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"))
                .andExpect(jsonPath("$.errors[0].code").value("INVALID_DATE_RANGE"));

        adminMvc.perform(get("/api/admin/analytics/recipes")
                        .param("from", "2026-02-30")
                        .param("to", "2026-03-05"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"));

        adminMvc.perform(get("/api/admin/analytics/recipes")
                        .param("from", "2026-12-15"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("to"));

        adminMvc.perform(get("/api/admin/analytics/recipes")
                        .param("from", "2026-01-01")
                        .param("to", "2026-12-31"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].code").value("LIMIT_EXCEEDED"));

        adminMvc.perform(get("/api/admin/analytics/recipes")
                        .param("limit", "101"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].code").value("LIMIT_EXCEEDED"));
    }
}
