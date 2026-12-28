package com.whattocook.catalog;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.Clock;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.ConfigDataApplicationContextInitializer;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import org.springframework.core.env.SystemEnvironmentPropertySource;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.web.ErrorResponseException;

class CatalogSuggestionTest {

    @Test
    void normalizesDisplayNamesAndRejectsEmptyControlFormatAndOverlong() {
        assertThat(CatalogSuggestionService.cleanName("  Ca\u0300\u00A0  Chua\u3000Bi  ", "nameVi", 150))
                .isEqualTo("Cà Chua Bi");
        assertThat(CatalogSuggestionService.cleanName("😀".repeat(150), "nameVi", 150))
                .hasSize(300);

        for (Object empty : List.of("", "   \u00A0\u3000  ")) {
            assertThatThrownBy(() -> CatalogSuggestionService.cleanName(empty, "nameVi", 150))
                    .isInstanceOfSatisfying(ErrorResponseException.class, e -> {
                        assertThat(e.getStatusCode().value()).isEqualTo(400);
                        assertThat(e.getBody().getProperties()).containsEntry("code", "EMPTY_VALUE");
                    });
        }
        assertThatThrownBy(() -> CatalogSuggestionService.cleanName(null, "nameVi", 150))
                .isInstanceOfSatisfying(ErrorResponseException.class, e ->
                        assertThat(e.getBody().getProperties()).containsEntry("code", "EMPTY_VALUE"));

        for (Object bad : List.of("a\tb", "a\nb", "a\u0000b", "a\u200Bb", "a\uFEFFb", "a\u202Eb", "😀".repeat(151), 42)) {
            assertThatThrownBy(() -> CatalogSuggestionService.cleanName(bad, "nameVi", 150))
                    .isInstanceOfSatisfying(ErrorResponseException.class, e ->
                            assertThat(e.getStatusCode().value()).isEqualTo(400));
        }

        assertThatThrownBy(() -> CatalogSuggestionService.cleanName("a".repeat(101), "value", 100))
                .isInstanceOfSatisfying(ErrorResponseException.class, e ->
                        assertThat(e.getStatusCode().value()).isEqualTo(400));
    }

    @Test
    void validatesPlainTextDecisionNotes() {
        assertThat(CatalogSuggestionService.cleanNote("  Lý do\r\nkhác  ", true)).isEqualTo("Lý do\nkhác");
        assertThat(CatalogSuggestionService.cleanNote("😀".repeat(500), true)).hasSize(1000);
        assertThat(CatalogSuggestionService.cleanNote(null, false)).isNull();

        for (Object bad : List.of("   ", "<b>bad</b>", "x\u0000y", "x\u200By", "😀".repeat(501), 99)) {
            assertThatThrownBy(() -> CatalogSuggestionService.cleanNote(bad, true))
                    .isInstanceOfSatisfying(ErrorResponseException.class, e ->
                            assertThat(e.getStatusCode().value()).isEqualTo(400));
        }
        assertThatThrownBy(() -> CatalogSuggestionService.cleanNote(null, true))
                .isInstanceOf(ErrorResponseException.class);
    }

    @Test
    void generatesUniqueValidCatalogSlugs() {
        Set<String> taken = new HashSet<>(List.of("rice-noodle", "rice-noodle-2"));
        assertThat(CatalogSuggestionService.generateIngredientSlug("Rice Noodle!", "Bánh phở", taken::contains))
                .isEqualTo("rice-noodle-3");
        assertThat(CatalogSuggestionService.generateIngredientSlug("Đậu phụ non", "Đậu phụ non", taken::contains))
                .isEqualTo("dau-phu-non");
        assertThat(CatalogSuggestionService.generateIngredientSlug("!!!", "???", taken::contains))
                .isEqualTo("ingredient");

        String longSlug = CatalogSuggestionService.generateIngredientSlug("a".repeat(120), "b", taken::contains);
        assertThat(longSlug).hasSizeLessThanOrEqualTo(64);
        assertThat(CatalogAdminTxService.isValidCatalogSlug(longSlug)).isTrue();
    }

    @Test
    void rateLimiterRefundsOnRollbackAndIsolatesMembers() {
        var limiter = new CatalogSuggestionRateLimiter(Clock.systemUTC(), 1, 2, 10);
        TransactionSynchronizationManager.initSynchronization();
        try {
            limiter.acquire(1L);
            assertThatThrownBy(() -> limiter.acquire(1L))
                    .isInstanceOfSatisfying(ErrorResponseException.class, e -> {
                        assertThat(e.getStatusCode().value()).isEqualTo(429);
                        assertThat(e.getHeaders().getFirst("Retry-After")).isNotBlank();
                    });
            TransactionSynchronizationManager.getSynchronizations()
                    .forEach(s -> s.afterCompletion(TransactionSynchronization.STATUS_ROLLED_BACK));
        } finally {
            TransactionSynchronizationManager.clearSynchronization();
        }

        TransactionSynchronizationManager.initSynchronization();
        try {
            limiter.acquire(1L);
            limiter.acquire(2L);
            TransactionSynchronizationManager.getSynchronizations()
                    .forEach(s -> s.afterCompletion(TransactionSynchronization.STATUS_COMMITTED));
        } finally {
            TransactionSynchronizationManager.clearSynchronization();
        }
    }

    @Test
    void bindsLimiterDefaultsFromDefaultYamlDocumentAndSupportsEnvOverrides() {
        var runner = new ApplicationContextRunner()
                .withInitializer(new ConfigDataApplicationContextInitializer());
        runner.run(ctx -> {
            assertThat(ctx.getEnvironment().getActiveProfiles()).isEmpty();
            for (var entry : Map.of(
                    "per-hour", 10,
                    "per-day", 30,
                    "max-open", 50,
                    "max-tracked-members", 50000).entrySet()) {
                assertThat(ctx.getEnvironment()
                        .getProperty("whattocook.catalog.suggestion." + entry.getKey(), Integer.class))
                        .isEqualTo(entry.getValue());
            }
        });

        runner.withInitializer(ctx -> ctx.getEnvironment()
                        .getPropertySources()
                        .addFirst(new SystemEnvironmentPropertySource(
                                "suggestion-test-env",
                                Map.of(
                                        "CATALOG_SUGGESTION_PER_HOUR", "3",
                                        "CATALOG_SUGGESTION_PER_DAY", "7",
                                        "CATALOG_SUGGESTION_MAX_OPEN", "11",
                                        "CATALOG_SUGGESTION_MAX_TRACKED_MEMBERS", "13"))))
                .run(ctx -> {
                    for (var entry : Map.of(
                            "per-hour", 3,
                            "per-day", 7,
                            "max-open", 11,
                            "max-tracked-members", 13).entrySet()) {
                        assertThat(ctx.getEnvironment()
                                .getProperty("whattocook.catalog.suggestion." + entry.getKey(), Integer.class))
                                .isEqualTo(entry.getValue());
                    }
                });
    }
}
