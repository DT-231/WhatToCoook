package com.whattocook.recipe;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.tuple;

import com.whattocook.common.ApiExceptionHandler.FieldError;
import com.whattocook.recipe.MatchingController.MatchRequest;
import com.whattocook.recipe.MatchingController.MatchResponse;
import com.whattocook.recipe.MatchingService.Candidate;
import com.whattocook.recipe.MatchingService.Match;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Random;
import java.util.Set;
import org.junit.jupiter.api.Test;
import org.springframework.boot.DefaultBootstrapContext;
import org.springframework.boot.context.config.ConfigDataEnvironmentPostProcessor;
import org.springframework.core.env.StandardEnvironment;
import org.springframework.core.io.DefaultResourceLoader;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.ErrorResponseException;

class MatchingServiceTest {

    private static RecipeIngredient main(String id) {
        return RecipeIngredient.of(id, true, false);
    }

    private static RecipeIngredient sec(String id) {
        return RecipeIngredient.of(id, false, false);
    }

    private static RecipeIngredient opt(String id, boolean isMain) {
        return RecipeIngredient.of(id, isMain, true);
    }

    private record ServiceCall(List<String> available, String cuisineId, int limit) {}

    private static final class StubRecipeMatchService extends RecipeMatchService {
        final List<ServiceCall> calls = new ArrayList<>();

        StubRecipeMatchService() {
            super(null, null, null, false);
        }

        @Override
        public MatchResponse match(List<String> available, String cuisineId, int limit) {
            calls.add(new ServiceCall(available, cuisineId, limit));
            return new MatchResponse(List.of(), List.of(), true);
        }
    }

    @Test
    void groupThresholdsAndLabelsCoverZeroOneTwoThreeFiveSixAndRankInGroupOrder() {
        int[] totals = {0, 1, 2, 3, 5, 6};
        int[] expectedGroups = {0, 1, 1, 2, 2, 3};
        String[] expectedLabels = {"0", "1-2", "1-2", "3-5", "3-5", ">=6"};
        for (int i = 0; i < totals.length; i++) {
            int g = MatchingService.groupOf(totals[i]);
            assertThat(g).as("missing=" + totals[i]).isEqualTo(expectedGroups[i]);
            assertThat(MatchingService.groupLabelOf(g)).isEqualTo(expectedLabels[i]);
        }
        assertThatThrownBy(() -> MatchingService.groupOf(-1)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> MatchingService.groupLabelOf(4)).isInstanceOf(IllegalArgumentException.class);

        List<Candidate> candidates = List.of(
                new Candidate("m6", "Món thiếu 6", List.of(main("i1"), main("i2"), main("i3"), sec("i4"), sec("i5"), sec("i6"))),
                new Candidate("m3", "Món thiếu 3", List.of(main("i1"), sec("i2"), sec("i3"))),
                new Candidate("m1", "Món thiếu 1", List.of(sec("i1"))),
                new Candidate("m5", "Món thiếu 5", List.of(main("i1"), main("i2"), sec("i3"), sec("i4"), sec("i5"))),
                new Candidate("m0", "Món đủ", List.of(main("have"))),
                new Candidate("m2", "Món thiếu 2", List.of(sec("i1"), sec("i2"))));

        List<Match> ranked = MatchingService.rank(candidates, Set.of("have"), 10);
        assertThat(ranked)
                .extracting(Match::recipeId, Match::group, Match::groupLabel, Match::missingTotal)
                .containsExactly(
                        tuple("m0", 0, "0", 0),
                        tuple("m1", 1, "1-2", 1),
                        tuple("m2", 1, "1-2", 2),
                        tuple("m3", 2, "3-5", 3),
                        tuple("m5", 2, "3-5", 5),
                        tuple("m6", 3, ">=6", 6));
    }

    @Test
    void missingMainBreaksTieWithinGroupAndAbcExampleOrdersCorrectly() {
        // Ví dụ nghiệm thu SRC-02 (FEATURE-SPEC §7): A thiếu 1 phụ, B thiếu 1 chính, C thiếu 3 phụ.
        Candidate a = new Candidate("A", "Món A", List.of(main("a"), sec("scallion")));
        Candidate b = new Candidate("B", "Món B", List.of(main("a"), main("pork")));
        Candidate c = new Candidate("C", "Món C", List.of(main("a"), sec("p"), sec("q"), sec("r")));

        List<Match> ranked = MatchingService.rank(List.of(c, b, a), Set.of("a", "b"), 10);
        assertThat(ranked).extracting(Match::recipeId).containsExactly("A", "B", "C");
        assertThat(ranked).extracting(Match::group).containsExactly(1, 1, 2);

        // Cùng nhóm 1 (thiếu 1-2): thiếu 0 chính (2 phụ) đứng trước thiếu 1 chính (1 tổng), rồi thiếu 1 chính (2 tổng).
        Candidate zeroMainTwoSec = new Candidate("R-0M-2S", "Zzz", List.of(sec("s1"), sec("s2")));
        Candidate oneMainZeroSec = new Candidate("R-1M-0S", "Aaa", List.of(main("m1")));
        Candidate oneMainOneSec = new Candidate("R-1M-1S", "Aaa", List.of(main("m1"), sec("s1")));
        assertThat(MatchingService.rank(
                        List.of(oneMainOneSec, oneMainZeroSec, zeroMainTwoSec), Set.of(), 10))
                .extracting(Match::recipeId)
                .containsExactly("R-0M-2S", "R-1M-0S", "R-1M-1S");
    }

    @Test
    void breaksFinalTiesByTitleLowercaseThenRecipeIdWhilePreservingPrimaryOrder() {
        // Cùng group=1, missingMain=1, missingTotal=1:
        // Collation đơn giản lowercase (UTF-16): "bánh mì" < "canh chua" < "cà ri" ('a' U+0061 < 'à' U+00E0),
        // dù ASCII gốc 'C' < 'b' và id "r-a" < "r-1" < "r-2" < "r-z".
        // Hai món cùng title lowercase "canh chua" phá hòa tiếp bằng recipeId ("r-1" < "r-2").
        Candidate caRi = new Candidate("r-a", "Cà ri", List.of(main("chicken")));
        Candidate banhMi = new Candidate("r-z", "bánh mì", List.of(main("pork")));
        Candidate canhChua2 = new Candidate("r-2", "canh chua", List.of(main("fish")));
        Candidate canhChua1 = new Candidate("r-1", "Canh Chua", List.of(main("fish")));
        Candidate groupZeroZ = new Candidate("r-99", "Zzz Món Đủ", List.of(main("egg")));

        List<Match> ranked = MatchingService.rank(
                List.of(canhChua2, caRi, banhMi, canhChua1, groupZeroZ), Set.of("egg"), 10);
        assertThat(ranked)
                .extracting(Match::recipeId)
                .containsExactly("r-99", "r-z", "r-1", "r-2", "r-a");
    }

    @Test
    void optionalIsConfigurableAndRepeatedIngredientLinesCountOnce() {
        List<RecipeIngredient> rows = new ArrayList<>();
        rows.add(opt("coriander", false));
        rows.add(opt("chili", true));
        rows.add(sec("garlic"));
        rows.add(sec("garlic"));
        // Cùng nguyên liệu vừa có dòng optional vừa có dòng bắt buộc -> vẫn phải tính 1 lần khi thiếu
        rows.add(opt("shallot", false));
        rows.add(sec("shallot"));
        // Cùng nguyên liệu xuất hiện ở cả dòng phụ và dòng chính -> tính 1 lần ở nhóm chính
        rows.add(sec("ginger"));
        rows.add(main("ginger"));

        Match defaultMatch = MatchingService.rank(List.of(new Candidate("R", "Món R", rows)), Set.of(), 10).get(0);
        assertThat(defaultMatch.missingMain()).containsExactly("ginger");
        assertThat(defaultMatch.missingSecondary()).containsExactly("garlic", "shallot");
        assertThat(defaultMatch.missingTotal()).isEqualTo(3);
        assertThat(defaultMatch.group()).isEqualTo(2);

        // Khi bật whattocook.matching.optional-counts-as-missing=true (Q04)
        Match countOptional =
                MatchingService.rank(List.of(new Candidate("R", "Món R", rows)), Set.of(), 10, true).get(0);
        assertThat(countOptional.missingMain()).containsExactly("chili", "ginger");
        assertThat(countOptional.missingSecondary()).containsExactly("coriander", "garlic", "shallot");
        assertThat(countOptional.missingTotal()).isEqualTo(5);
        assertThat(countOptional.group()).isEqualTo(2);
    }

    @Test
    void removingFishSauceFromAvailableIncreasesMissingCountByOne() {
        Candidate braisedPork = new Candidate(
                "thit-kho",
                "Thịt kho",
                List.of(main("pork"), sec("fish-sauce"), sec("sugar"), sec("garlic")));
        Candidate friedEgg = new Candidate(
                "trung-chien",
                "Trứng chiên",
                List.of(main("egg"), sec("salt"), sec("cooking-oil")));

        Set<String> withDefaultSpices = Set.of("salt", "sugar", "fish-sauce", "cooking-oil", "pork", "egg", "garlic");
        List<Match> before = MatchingService.rank(List.of(braisedPork, friedEgg), withDefaultSpices, 10);
        assertThat(before)
                .extracting(Match::recipeId, Match::missingTotal, Match::group)
                .containsExactly(tuple("thit-kho", 0, 0), tuple("trung-chien", 0, 0));

        Set<String> withoutFishSauce = Set.of("salt", "sugar", "cooking-oil", "pork", "egg", "garlic");
        List<Match> after = MatchingService.rank(List.of(braisedPork, friedEgg), withoutFishSauce, 10);
        assertThat(after)
                .extracting(Match::recipeId, Match::missingTotal, Match::group, Match::missingSecondary)
                .containsExactly(
                        tuple("trung-chien", 0, 0, List.of()),
                        tuple("thit-kho", 1, 1, List.of("fish-sauce")));
    }

    @Test
    void repeatedCallsAndShuffledCandidatesProduceStableOrderAndRespectLimit() {
        List<Candidate> base = List.of(
                new Candidate("r-3", "Canh bí", List.of(main("squash"), sec("scallion"))),
                new Candidate("r-1", "Canh bí", List.of(main("squash"), sec("garlic"))),
                new Candidate("r-2", "Bò xào", List.of(main("beef"), sec("garlic"))),
                new Candidate("r-0", "Trứng luộc", List.of(main("egg"))));
        Set<String> available = Set.of("egg");

        List<Match> expected = MatchingService.rank(base, available, 10);
        assertThat(expected).extracting(Match::recipeId).containsExactly("r-0", "r-2", "r-1", "r-3");

        Random rng = new Random(20261217L);
        for (int i = 0; i < 20; i++) {
            List<Candidate> shuffled = new ArrayList<>(base);
            Collections.shuffle(shuffled, rng);
            assertThat(MatchingService.rank(shuffled, available, 10)).isEqualTo(expected);
        }

        assertThat(MatchingService.rank(base, available, 2))
                .extracting(Match::recipeId)
                .containsExactly("r-0", "r-2");
        assertThatThrownBy(() -> MatchingService.rank(base, available, 0))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void loadsMatchingDefaultsFromApplicationYamlAndValidatesConfiguredControllerLimits() {
        StandardEnvironment env = new StandardEnvironment();
        env.getPropertySources().remove(StandardEnvironment.SYSTEM_PROPERTIES_PROPERTY_SOURCE_NAME);
        env.getPropertySources().remove(StandardEnvironment.SYSTEM_ENVIRONMENT_PROPERTY_SOURCE_NAME);
        ConfigDataEnvironmentPostProcessor.applyTo(
                env, new DefaultResourceLoader(), new DefaultBootstrapContext());
        assertThat(env.getProperty("whattocook.matching.max-selected-ingredients", Integer.class)).isEqualTo(100);
        assertThat(env.getProperty("whattocook.matching.max-results", Integer.class)).isEqualTo(50);
        assertThat(env.getProperty("whattocook.matching.optional-counts-as-missing", Boolean.class)).isFalse();
        assertThat(env.getProperty("spring.jpa.properties.jakarta.persistence.query.timeout", Integer.class))
                .isEqualTo(5000);

        StubRecipeMatchService service = new StubRecipeMatchService();
        MatchingController controller = new MatchingController(service, 3, 4);

        controller.matchRecipes(new MatchRequest(List.of("egg", "tomato", "salt"), null, null));
        assertThat(service.calls).containsExactly(new ServiceCall(List.of("egg", "tomato", "salt"), null, 4));

        StubRecipeMatchService untouched = new StubRecipeMatchService();
        MatchingController strict = new MatchingController(untouched, 3, 4);
        assertThatThrownBy(() -> strict.matchRecipes(
                        new MatchRequest(List.of("a", "b", "c", "d"), " ", 5)))
                .isInstanceOfSatisfying(ErrorResponseException.class, ex -> {
                    assertThat(ex.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
                    ProblemDetail pd = ex.getBody();
                    assertThat(pd.getProperties()).containsEntry("code", "VALIDATION_FAILED");
                    @SuppressWarnings("unchecked")
                    List<FieldError> errors = (List<FieldError>) pd.getProperties().get("errors");
                    assertThat(errors)
                            .extracting(FieldError::field, FieldError::code)
                            .containsExactly(
                                    tuple("available", "LIMIT_EXCEEDED"),
                                    tuple("cuisineId", "UNKNOWN_CUISINE"),
                                    tuple("limit", "LIMIT_EXCEEDED"));
                });
        assertThat(untouched.calls).isEmpty();

        assertThatThrownBy(() -> new MatchingController(untouched, 0, 50))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new MatchingController(untouched, 100, 0))
                .isInstanceOf(IllegalArgumentException.class);
    }
}
