package com.whattocook.analytics;

import java.time.Clock;
import java.time.Duration;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.scheduling.annotation.EnableScheduling;
import org.springframework.scheduling.annotation.Scheduled;

@Configuration
@EnableScheduling
@ConditionalOnWebApplication(type = ConditionalOnWebApplication.Type.SERVLET)
public class AnalyticsConfig {

    @Bean
    public ViewEventRateLimiter viewEventRateLimiter(
            @Value("${whattocook.analytics.rate-limit.max-requests-per-session:30}") int maxRequestsPerSession,
            @Value("${whattocook.analytics.rate-limit.session-window:1m}") Duration sessionWindow,
            @Value("${whattocook.analytics.rate-limit.max-requests-global:300}") int maxRequestsGlobal,
            @Value("${whattocook.analytics.rate-limit.global-window:1m}") Duration globalWindow,
            @Value("${whattocook.analytics.rate-limit.max-tracked-sessions:10000}") int maxTrackedSessions,
            Clock clock) {
        return new ViewEventRateLimiter(
                maxRequestsPerSession,
                sessionWindow,
                maxRequestsGlobal,
                globalWindow,
                maxTrackedSessions,
                clock);
    }

    @Bean
    public AnalyticsCleanupScheduler analyticsCleanupScheduler(
            ViewAnalyticsService analyticsService, ViewEventRateLimiter rateLimiter) {
        return new AnalyticsCleanupScheduler(analyticsService, rateLimiter);
    }

    static final class AnalyticsCleanupScheduler {
        private static final Logger log = LoggerFactory.getLogger(AnalyticsCleanupScheduler.class);

        private final ViewAnalyticsService analyticsService;
        private final ViewEventRateLimiter rateLimiter;

        AnalyticsCleanupScheduler(
                ViewAnalyticsService analyticsService, ViewEventRateLimiter rateLimiter) {
            this.analyticsService = analyticsService;
            this.rateLimiter = rateLimiter;
        }

        @Scheduled(
                fixedDelayString = "${whattocook.analytics.cleanup.interval:5m}",
                initialDelayString = "${whattocook.analytics.cleanup.initial-delay:5m}")
        public void cleanupExpired() {
            try {
                rateLimiter.purgeExpired();
            } catch (RuntimeException ex) {
                log.warn("Analytics rate-limiter periodic cleanup failed: {}", ex.getClass().getSimpleName());
            }
            try {
                analyticsService.purgeExpiredDedupeEntries();
            } catch (RuntimeException ex) {
                log.warn("Analytics dedupe periodic cleanup failed: {}", ex.getClass().getSimpleName());
            }
        }
    }
}
