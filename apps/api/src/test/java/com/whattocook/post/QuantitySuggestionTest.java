package com.whattocook.post;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.whattocook.catalog.CatalogLookup;
import com.whattocook.common.validation.ValidationResult.Violation;
import com.whattocook.post.QuantitySuggestionService.ApplicabilitySnapshot;
import com.whattocook.recipe.Recipe;
import com.whattocook.recipe.RecipeDraft;
import com.whattocook.recipe.RecipeDraft.IngredientLineDraft;
import com.whattocook.recipe.RecipeIngredient;
import com.whattocook.recipe.RecipeStatus;
import com.whattocook.recipe.RecipeValidator;
import java.time.Clock;
import java.time.Instant;
import java.util.ArrayList;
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

class QuantitySuggestionTest {

    @Test
    void isApplicableChecksPostRecipeStatusServingsPositionIngredientAmountAndUnit() {
        Instant now = Instant.parse("2026-12-28T10:00:00Z");
        Post post = new Post(1L, "body", PostVisibility.PUBLIC, "rec-1", now);
        Recipe recipe = new Recipe(
                "rec-1",
                "Canh",
                "vi",
                "vietnamese",
                2,
                RecipeStatus.APPROVED,
                1L,
                null,
                null,
                null,
                null,
                List.of(
                        new RecipeIngredient(0, "tomato", "2", "piece", "main", false),
                        new RecipeIngredient(1, "salt", "1", null, "secondary", true)),
                List.of("Nấu"),
                now);
        ApplicabilitySnapshot match = new ApplicabilitySnapshot("rec-1", 0, "tomato", "2", "piece", 2);
        ApplicabilitySnapshot nullUnitMatch = new ApplicabilitySnapshot("rec-1", 1, "salt", "1", null, 2);

        assertThat(QuantitySuggestionService.isApplicable(post, recipe, match)).isTrue();
        assertThat(QuantitySuggestionService.isApplicable(post, recipe, nullUnitMatch)).isTrue();

        // Changing visibility or hiding post does not invalidate applicability itself
        Post privatePost = new Post(1L, "body", PostVisibility.PRIVATE, "rec-1", now);
        assertThat(QuantitySuggestionService.isApplicable(privatePost, recipe, match)).isTrue();
        Post hiddenPost = new Post(1L, "body", PostVisibility.PUBLIC, "rec-1", now);
        hiddenPost.hide("mod", now);
        assertThat(QuantitySuggestionService.isApplicable(hiddenPost, recipe, match)).isTrue();

        // Deleted post -> false
        Post deletedPost = new Post(1L, "body", PostVisibility.PUBLIC, "rec-1", now);
        deletedPost.markDeleted(now);
        assertThat(QuantitySuggestionService.isApplicable(deletedPost, recipe, match)).isFalse();

        // Wrong recipeId or withdrawn recipe -> false
        assertThat(QuantitySuggestionService.isApplicable(
                post, recipe, new ApplicabilitySnapshot("rec-other", 0, "tomato", "2", "piece", 2))).isFalse();
        Recipe withdrawn = new Recipe(
                "rec-1", "Canh", "vi", "vietnamese", 2, RecipeStatus.WITHDRAWN,
                1L, null, null, null, null,
                List.of(new RecipeIngredient(0, "tomato", "2", "piece", "main", false)), List.of("Nấu"), now);
        assertThat(QuantitySuggestionService.isApplicable(post, withdrawn, match)).isFalse();

        // Servings mismatch -> false (mutant: bỏ kiểm servings)
        assertThat(QuantitySuggestionService.isApplicable(
                post, recipe, new ApplicabilitySnapshot("rec-1", 0, "tomato", "2", "piece", 4))).isFalse();

        // Unit mismatch -> false (mutant: bỏ kiểm unit_id)
        assertThat(QuantitySuggestionService.isApplicable(
                post, recipe, new ApplicabilitySnapshot("rec-1", 0, "tomato", "2", "g", 2))).isFalse();
        assertThat(QuantitySuggestionService.isApplicable(
                post, recipe, new ApplicabilitySnapshot("rec-1", 0, "tomato", "2", null, 2))).isFalse();
        assertThat(QuantitySuggestionService.isApplicable(
                post, recipe, new ApplicabilitySnapshot("rec-1", 1, "salt", "1", "g", 2))).isFalse();

        // Amount, ingredient, or position mismatch -> false
        assertThat(QuantitySuggestionService.isApplicable(
                post, recipe, new ApplicabilitySnapshot("rec-1", 0, "tomato", "3", "piece", 2))).isFalse();
        assertThat(QuantitySuggestionService.isApplicable(
                post, recipe, new ApplicabilitySnapshot("rec-1", 0, "egg", "2", "piece", 2))).isFalse();
        assertThat(QuantitySuggestionService.isApplicable(
                post, recipe, new ApplicabilitySnapshot("rec-1", 2, "tomato", "2", "piece", 2))).isFalse();
    }

    @Test
    void amountTextWithZeroWidthJoinerRemainsValidInRecipeValidatorButRejectedInProposedSuggestion() {
        String amountWithZwj = "200\u200D";

        List<Violation> directErrors = new ArrayList<>();
        RecipeValidator.validateAmountText(amountWithZwj, "amountText", directErrors);
        assertThat(directErrors).isEmpty();

        CatalogLookup catalog = CatalogLookup.of(Set.of("tomato"), Set.of("g"), Set.of("vietnamese"));
        RecipeDraft draft = new RecipeDraft(
                "rec-zwj-1",
                "Canh cà",
                "vi",
                "vietnamese",
                2,
                "approved",
                null,
                List.of(),
                List.of(new IngredientLineDraft("tomato", amountWithZwj, "g", "main", false)),
                List.of("Nấu"));
        assertThat(new RecipeValidator().validateForCommunity(draft, catalog).isValid()).isTrue();

        assertThatThrownBy(() -> QuantitySuggestionService.validateProposedQuantity(amountWithZwj, null, catalog))
                .isInstanceOfSatisfying(ErrorResponseException.class, e -> {
                    assertThat(e.getStatusCode().value()).isEqualTo(400);
                    assertThat(e.getBody().getProperties()).containsEntry("code", "VALIDATION_FAILED");
                });
    }

    @Test
    void rateLimiterRefundsOnRollbackAndIsolatesMembers() {
        var limiter = new QuantitySuggestionRateLimiter(Clock.systemUTC(), 1, 2, 10);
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
                        .getProperty("whattocook.post.quantity-suggestion." + entry.getKey(), Integer.class))
                        .isEqualTo(entry.getValue());
            }
        });

        runner.withInitializer(ctx -> ctx.getEnvironment()
                        .getPropertySources()
                        .addFirst(new SystemEnvironmentPropertySource(
                                "quantity-suggestion-test-env",
                                Map.of(
                                        "QUANTITY_SUGGESTION_PER_HOUR", "4",
                                        "QUANTITY_SUGGESTION_PER_DAY", "9",
                                        "QUANTITY_SUGGESTION_MAX_OPEN", "12",
                                        "QUANTITY_SUGGESTION_MAX_TRACKED_MEMBERS", "15"))))
                .run(ctx -> {
                    for (var entry : Map.of(
                            "per-hour", 4,
                            "per-day", 9,
                            "max-open", 12,
                            "max-tracked-members", 15).entrySet()) {
                        assertThat(ctx.getEnvironment()
                                .getProperty("whattocook.post.quantity-suggestion." + entry.getKey(), Integer.class))
                                .isEqualTo(entry.getValue());
                    }
                });
    }
}
