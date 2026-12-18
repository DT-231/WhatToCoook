package com.whattocook.recipe;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.tuple;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.whattocook.catalog.CatalogController.RefDto;
import com.whattocook.catalog.CatalogRepositories.CuisineRepository;
import com.whattocook.catalog.CatalogRepositories.IngredientRepository;
import com.whattocook.catalog.Cuisine;
import com.whattocook.catalog.Ingredient;
import com.whattocook.common.ApiExceptionHandler;
import com.whattocook.common.ApiExceptionHandler.FieldError;
import com.whattocook.recipe.MatchingController.MatchRequest;
import com.whattocook.recipe.MatchingController.MatchResponse;
import com.whattocook.recipe.MatchingService.Candidate;
import com.whattocook.recipe.MatchingService.Match;
import com.whattocook.recipe.MatchingService.TitleCandidate;
import com.whattocook.recipe.RecipeRepository.PublicRecipeSummaryRow;
import java.lang.reflect.Proxy;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Random;
import java.util.Set;
import org.junit.jupiter.api.Test;
import org.springframework.boot.DefaultBootstrapContext;
import org.springframework.boot.context.config.ConfigDataEnvironmentPostProcessor;
import org.springframework.core.env.StandardEnvironment;
import org.springframework.core.io.DefaultResourceLoader;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ProblemDetail;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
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

    private record ServiceCall(String kind, String query, List<String> available, String cuisineId, int limit) {}

    private static final class StubRecipeMatchService extends RecipeMatchService {
        final List<ServiceCall> calls = new ArrayList<>();

        StubRecipeMatchService() {
            super(null, null, null, false);
        }

        @Override
        public MatchResponse match(List<String> available, String cuisineId, int limit) {
            calls.add(new ServiceCall("kitchen", null, available, cuisineId, limit));
            return new MatchResponse(List.of(), List.of(), true);
        }

        @Override
        public MatchResponse searchByName(String query, String cuisineId, int limit) {
            calls.add(new ServiceCall("name", query, null, cuisineId, limit));
            return new MatchResponse(List.of(), List.of(), false);
        }

        @Override
        public MatchResponse matchByNameAndKitchen(
                String query, List<String> available, String cuisineId, int limit) {
            calls.add(new ServiceCall("combined", query, available, cuisineId, limit));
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
        assertThat(env.getProperty("whattocook.matching.max-query-length", Integer.class))
                .isEqualTo(RecipeValidator.MAX_TITLE_LENGTH);
        assertThat(env.getProperty("whattocook.matching.optional-counts-as-missing", Boolean.class)).isFalse();
        assertThat(env.getProperty("spring.jpa.properties.jakarta.persistence.query.timeout", Integer.class))
                .isEqualTo(5000);

        StubRecipeMatchService service = new StubRecipeMatchService();
        MatchingController controller = new MatchingController(service, 3, 4, 8);

        controller.matchRecipes(new MatchRequest(List.of("egg", "tomato", "salt"), null, null));
        String eightEmoji = "\uD83C\uDF5C".repeat(8); // 8 code points, 16 UTF-16 chars
        controller.matchRecipes(new MatchRequest(eightEmoji, null, "vietnamese", 2));
        controller.matchRecipes(new MatchRequest("  Phở  ", List.of("egg"), null, null));
        assertThat(service.calls)
                .containsExactly(
                        new ServiceCall("kitchen", null, List.of("egg", "tomato", "salt"), null, 4),
                        new ServiceCall("name", eightEmoji, null, "vietnamese", 2),
                        new ServiceCall("combined", "  Phở  ", List.of("egg"), null, 4));

        StubRecipeMatchService untouched = new StubRecipeMatchService();
        MatchingController strict = new MatchingController(untouched, 3, 4, 8);
        assertThatThrownBy(() -> strict.matchRecipes(
                        new MatchRequest("\uD83C\uDF5C".repeat(9), List.of("a", "b", "c", "d"), " ", 5)))
                .isInstanceOfSatisfying(ErrorResponseException.class, ex -> {
                    assertThat(ex.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
                    ProblemDetail pd = ex.getBody();
                    assertThat(pd.getProperties()).containsEntry("code", "VALIDATION_FAILED");
                    @SuppressWarnings("unchecked")
                    List<FieldError> errors = (List<FieldError>) pd.getProperties().get("errors");
                    assertThat(errors)
                            .extracting(FieldError::field, FieldError::code)
                            .containsExactly(
                                    tuple("q", "TOO_LONG"),
                                    tuple("available", "LIMIT_EXCEEDED"),
                                    tuple("cuisineId", "UNKNOWN_CUISINE"),
                                    tuple("limit", "LIMIT_EXCEEDED"));
                });
        assertThatThrownBy(() -> strict.matchRecipes(new MatchRequest("  \t\n ", null, null, null)))
                .isInstanceOfSatisfying(ErrorResponseException.class, ex -> {
                    @SuppressWarnings("unchecked")
                    List<FieldError> errors = (List<FieldError>) ex.getBody().getProperties().get("errors");
                    assertThat(errors)
                            .extracting(FieldError::field, FieldError::code)
                            .containsExactly(tuple("q", "REQUIRED"));
                });
        assertThatThrownBy(() -> strict.matchRecipes(new MatchRequest(null, null, null, null)))
                .isInstanceOfSatisfying(ErrorResponseException.class, ex -> {
                    @SuppressWarnings("unchecked")
                    List<FieldError> errors = (List<FieldError>) ex.getBody().getProperties().get("errors");
                    assertThat(errors)
                            .extracting(FieldError::field, FieldError::code)
                            .containsExactly(tuple("available", "REQUIRED"));
                });
        assertThat(untouched.calls).isEmpty();

        assertThatThrownBy(() -> new MatchingController(untouched, 0, 50))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new MatchingController(untouched, 100, 0))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new MatchingController(untouched, 100, 50, 0))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void nameSearchCollapsesWhitespaceOnBothSidesAndPreservesInterWordSpacing() {
        List<TitleCandidate> candidates = List.of(
                new TitleCandidate("pho-bo", "Phở bò"),
                new TitleCandidate("pho-bo-tabs", "  Phở\t\tbò\u00A0đặc   biệt\n"),
                new TitleCandidate("bun-cha", "Bún chả"));

        // Trim + gộp nhiều khoảng trắng / tab / NBSP ở cả query lẫn title
        assertThat(MatchingService.rankByName(candidates, "  PHỞ   BÒ  ", 10))
                .containsExactly("pho-bo", "pho-bo-tabs");
        assertThat(MatchingService.rankByName(candidates, "\t\uFEFFphở\u00A0\t bò\u3000đặc\n  biệt ", 10))
                .containsExactly("pho-bo-tabs");

        // Không xóa khoảng cách giữa từ: "phởbò" không được khớp "Phở bò"
        assertThat(MatchingService.rankByName(candidates, "phởbò", 10)).isEmpty();
        assertThat(MatchingService.rankByName(candidates, "phởbòđặcbiệt", 10)).isEmpty();
    }

    @Test
    void nameSearchMatchesNfcAndNfdBothDirectionsAndPreservesVietnameseDiacritics() {
        String nfcPho = "ph\u1EDF";
        String nfdPho = "pho\u031B\u0309";
        String nfcTitle = "Ph\u1EDF b\u00F2";
        String nfdTitle = "Pho\u031B\u0309 bo\u0300";

        List<TitleCandidate> nfdStored = List.of(
                new TitleCandidate("r-nfd", nfdTitle),
                new TitleCandidate("r-dau", "Đậu phụ sốt cà chua"));
        List<TitleCandidate> nfcStored = List.of(
                new TitleCandidate("r-nfd", nfcTitle),
                new TitleCandidate("r-dau", "Đậu phụ sốt cà chua"));

        // Cả 2 chiều: query NFC / title NFD và query NFD / title NFC trả cùng kết quả
        List<String> nfcAgainstNfd = MatchingService.rankByName(nfdStored, nfcPho, 10);
        List<String> nfdAgainstNfc = MatchingService.rankByName(nfcStored, nfdPho, 10);
        List<String> nfdAgainstNfd = MatchingService.rankByName(nfdStored, nfdPho, 10);
        assertThat(nfcAgainstNfd).containsExactly("r-nfd");
        assertThat(nfdAgainstNfc).isEqualTo(nfcAgainstNfd);
        assertThat(nfdAgainstNfd).isEqualTo(nfcAgainstNfd);

        // Giữ dấu: "pho" không khớp "phở", "dau"/"dậu" không khớp "Đậu"
        assertThat(MatchingService.rankByName(nfcStored, "pho", 10)).isEmpty();
        assertThat(MatchingService.rankByName(nfdStored, "pho", 10)).isEmpty();
        assertThat(MatchingService.rankByName(nfcStored, "dau", 10)).isEmpty();
        assertThat(MatchingService.rankByName(nfcStored, "dậu", 10)).isEmpty();
    }

    @Test
    void nameOnlyOrdersExactPrefixContainsThenNormalizedTitleThenIdAcrossShuffles() {
        List<TitleCandidate> base = List.of(
                new TitleCandidate("id-contains-z", "Mì xào phở áp chảo"),
                new TitleCandidate("id-contains-a", "Bánh phở xào bò"),
                new TitleCandidate("id-prefix-tie-z", "Phở bò"),
                new TitleCandidate("id-prefix-tie-a", "  pho\u031B\u0309\t\tbo\u0300  "),
                new TitleCandidate("id-prefix-ga", "Phở gà"),
                new TitleCandidate("id-exact-z", "PHỞ"),
                new TitleCandidate("id-exact-a", " pho\u031B\u0309 "),
                new TitleCandidate("id-unrelated", "Canh chua cá"));

        List<String> expected = List.of(
                // Tier 0 (EXACT "phở"): hòa tên chuẩn hóa -> theo ID
                "id-exact-a",
                "id-exact-z",
                // Tier 1 (PREFIX "phở..."): "phở bò" < "phở gà", hai món cùng "phở bò" -> theo ID
                "id-prefix-tie-a",
                "id-prefix-tie-z",
                "id-prefix-ga",
                // Tier 2 (CONTAINS "...phở..."): "bánh phở xào bò" < "mì xào phở áp chảo"
                "id-contains-a",
                "id-contains-z");

        assertThat(MatchingService.rankByName(base, "Phở", 20)).isEqualTo(expected);

        List<TitleCandidate> reversed = new ArrayList<>(base);
        Collections.reverse(reversed);
        assertThat(MatchingService.rankByName(reversed, "pho\u031B\u0309", 20)).isEqualTo(expected);

        Random rng = new Random(20261218L);
        for (int i = 0; i < 25; i++) {
            List<TitleCandidate> shuffled = new ArrayList<>(base);
            Collections.shuffle(shuffled, rng);
            assertThat(MatchingService.rankByName(shuffled, "  PHỞ  ", 20)).isEqualTo(expected);
        }

        // Tôn trọng limit sau khi đã xếp hạng ổn định
        assertThat(MatchingService.rankByName(reversed, "phở", 4)).isEqualTo(expected.subList(0, 4));
    }

    @Test
    void nameAndKitchenFiltersByNameFirstThenAppliesT07MissingRankAndNormalizedTitleIdTies() {
        // Món không khớp tên dù thiếu 0 phải bị loại; món khớp chính xác tên nhưng thiếu 3 đứng SAU món chứa tên nhưng thiếu 0/1.
        Candidate nonMatchingReady = new Candidate("no-match-0", "Trứng luộc", List.of(main("egg")));
        Candidate exactGroup2 = new Candidate(
                "canh-exact-g2",
                "Canh",
                List.of(main("egg"), sec("s1"), sec("s2"), sec("s3")));
        Candidate containsGroup0 = new Candidate(
                "canh-ready",
                "Món canh trứng",
                List.of(main("egg"), sec("salt")));
        Candidate prefixFishSauce = new Candidate(
                "canh-fish-sauce",
                "Canh cà chua",
                List.of(main("egg"), main("tomato"), sec("fish-sauce")));
        Candidate prefixMainMissingZ = new Candidate(
                "canh-main-z",
                "Canh thịt",
                List.of(main("pork")));
        Candidate prefixMainMissingA = new Candidate(
                "canh-main-a",
                "  CANH\t\tTHỊT  ",
                List.of(main("pork")));
        Candidate prefixGroup3 = new Candidate(
                "canh-g3",
                "Canh thập cẩm",
                List.of(main("m1"), main("m2"), sec("s1"), sec("s2"), sec("s3"), sec("s4")));

        List<Candidate> all = List.of(
                nonMatchingReady,
                prefixGroup3,
                prefixMainMissingZ,
                exactGroup2,
                prefixFishSauce,
                prefixMainMissingA,
                containsGroup0);

        // Khi bật Nước mắm: canh-fish-sauce & canh-ready đều ở group 0 ("canh cà chua" < "món canh trứng")
        Set<String> kitchenWithFishSauce = Set.of("egg", "tomato", "salt", "sugar", "fish-sauce", "cooking-oil");
        assertThat(MatchingService.rankByNameAndKitchen(all, "  CANH ", kitchenWithFishSauce, 10))
                .extracting(Match::recipeId, Match::group)
                .containsExactly(
                        tuple("canh-fish-sauce", 0),
                        tuple("canh-ready", 0),
                        tuple("canh-main-a", 1),
                        tuple("canh-main-z", 1),
                        tuple("canh-exact-g2", 2),
                        tuple("canh-g3", 3));

        // Khi tắt Nước mắm: canh-fish-sauce tăng 1 thiếu phụ (group 1, 0 chính thiếu -> đứng trước canh-main-a/z thiếu 1 chính)
        Set<String> kitchenWithoutFishSauce = Set.of("egg", "tomato", "salt", "sugar", "cooking-oil");
        assertThat(MatchingService.rankByNameAndKitchen(all, "canh", kitchenWithoutFishSauce, 10))
                .extracting(Match::recipeId, Match::group, Match::missingSecondary)
                .containsExactly(
                        tuple("canh-ready", 0, List.of()),
                        tuple("canh-fish-sauce", 1, List.of("fish-sauce")),
                        tuple("canh-main-a", 1, List.of()),
                        tuple("canh-main-z", 1, List.of()),
                        tuple("canh-exact-g2", 2, List.of("s1", "s2", "s3")),
                        tuple("canh-g3", 3, List.of("s1", "s2", "s3", "s4")));
    }

    @Test
    @SuppressWarnings("unchecked")
    void httpContractAndServicePipelineCoverNameOnlyCombinedStrictJsonAndCuisineErrors() throws Exception {
        String rawNfdTitle = "  Pho\u031B\u0309\t\tbo\u0300  ";
        List<PublicRecipeSummaryRow> summaries = List.of(
                summaryRow("pho-prefix", rawNfdTitle, "vi", "vietnamese", "Việt", "Vietnamese"),
                summaryRow("pho-exact", "Phở", "vi", "vietnamese", "Việt", "Vietnamese"));

        Recipe rExact = new Recipe(
                "pho-exact",
                "Phở",
                "vi",
                "vietnamese",
                2,
                RecipeStatus.APPROVED,
                null,
                null,
                null,
                null,
                List.of(main("beef"), sec("fish-sauce"), sec("scallion")),
                List.of("B1"));
        Recipe rPrefix = new Recipe(
                "pho-prefix",
                rawNfdTitle,
                "vi",
                "vietnamese",
                2,
                RecipeStatus.APPROVED,
                null,
                null,
                null,
                null,
                List.of(main("egg")),
                List.of("B1"));

        Map<String, Cuisine> cuisineMap = Map.of("vietnamese", new Cuisine("vietnamese", "Việt", "Vietnamese"));
        Map<String, Ingredient> ingMap = Map.of(
                "egg", new Ingredient("egg", "Trứng", "Egg", false, List.of()),
                "beef", new Ingredient("beef", "Thịt bò", "Beef", false, List.of()),
                "fish-sauce", new Ingredient("fish-sauce", "Nước mắm", "Fish sauce", true, List.of()),
                "scallion", new Ingredient("scallion", "Hành lá", "Scallion", false, List.of()));

        RecipeRepository recipeRepo = (RecipeRepository) Proxy.newProxyInstance(
                RecipeRepository.class.getClassLoader(),
                new Class<?>[] {RecipeRepository.class},
                (proxy, method, args) -> switch (method.getName()) {
                    case "findPublicSummariesByStatus" -> summaries;
                    case "findPublicSummariesByStatusAndCuisineId" ->
                        "vietnamese".equals(args[1]) ? summaries : List.of();
                    case "findAllByStatusWithIngredients" -> List.of(rExact, rPrefix);
                    case "findAllByStatusAndCuisineIdWithIngredients" ->
                        "vietnamese".equals(args[1]) ? List.of(rExact, rPrefix) : List.of();
                    default -> throw new UnsupportedOperationException(method.getName());
                });
        CuisineRepository cuisineRepo = (CuisineRepository) Proxy.newProxyInstance(
                CuisineRepository.class.getClassLoader(),
                new Class<?>[] {CuisineRepository.class},
                (proxy, method, args) -> switch (method.getName()) {
                    case "findById" -> Optional.ofNullable(cuisineMap.get((String) args[0]));
                    case "findAllById" -> {
                        List<Cuisine> out = new ArrayList<>();
                        for (String id : (Iterable<String>) args[0]) {
                            Cuisine c = cuisineMap.get(id);
                            if (c != null) out.add(c);
                        }
                        yield out;
                    }
                    default -> throw new UnsupportedOperationException(method.getName());
                });
        IngredientRepository ingRepo = (IngredientRepository) Proxy.newProxyInstance(
                IngredientRepository.class.getClassLoader(),
                new Class<?>[] {IngredientRepository.class},
                (proxy, method, args) -> {
                    if ("findAllById".equals(method.getName())) {
                        List<Ingredient> out = new ArrayList<>();
                        for (String id : (Iterable<String>) args[0]) {
                            Ingredient ing = ingMap.get(id);
                            if (ing != null) out.add(ing);
                        }
                        return out;
                    }
                    throw new UnsupportedOperationException(method.getName());
                });

        RecipeMatchService realService = new RecipeMatchService(recipeRepo, cuisineRepo, ingRepo, false);
        MatchingController controller = new MatchingController(realService, 100, 50, 200);
        MockMvc mvc = MockMvcBuilders.standaloneSetup(controller)
                .setControllerAdvice(new ApiExceptionHandler())
                .build();

        // 1. Chỉ tên qua HTTP JSON: exact đứng trước prefix, giữ nguyên title gốc NFD, không suy diễn thiếu
        mvc.perform(post("/api/public/recipes/match")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"q\":\"pho\\u031B\\u0309\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.quantityNotice").value(false))
                .andExpect(jsonPath("$.ignoredIds").isEmpty())
                .andExpect(jsonPath("$.results.length()").value(2))
                .andExpect(jsonPath("$.results[0].id").value("pho-exact"))
                .andExpect(jsonPath("$.results[0].group").value((Object) null))
                .andExpect(jsonPath("$.results[0].missingTotal").value((Object) null))
                .andExpect(jsonPath("$.results[1].id").value("pho-prefix"))
                .andExpect(jsonPath("$.results[1].title").value(rawNfdTitle));

        // 2. Tên + bếp qua HTTP JSON: pho-prefix (group 0) đứng trước pho-exact (group 2 thiếu 3)
        mvc.perform(post("/api/public/recipes/match")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"q\":\"phở\",\"available\":[\"egg\",\"unknown-id\"]}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.quantityNotice").value(true))
                .andExpect(jsonPath("$.ignoredIds[0]").value("unknown-id"))
                .andExpect(jsonPath("$.results[0].id").value("pho-prefix"))
                .andExpect(jsonPath("$.results[0].group").value(0))
                .andExpect(jsonPath("$.results[0].missingTotal").value(0))
                .andExpect(jsonPath("$.results[1].id").value("pho-exact"))
                .andExpect(jsonPath("$.results[1].group").value(2))
                .andExpect(jsonPath("$.results[1].missingTotal").value(3));

        // 3. StrictJson & UNKNOWN_CUISINE ở chế độ Chỉ tên
        mvc.perform(post("/api/public/recipes/match")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"q\":123}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("BAD_REQUEST"));

        mvc.perform(post("/api/public/recipes/match")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"q\":\"phở\",\"cuisineId\":\"martian\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"))
                .andExpect(jsonPath("$.errors[0].field").value("cuisineId"))
                .andExpect(jsonPath("$.errors[0].code").value("UNKNOWN_CUISINE"));
    }

    private static PublicRecipeSummaryRow summaryRow(
            String id, String title, String language, String cuisineId, String cuisineVi, String cuisineEn) {
        return new PublicRecipeSummaryRow() {
            @Override
            public String getId() {
                return id;
            }

            @Override
            public String getTitle() {
                return title;
            }

            @Override
            public String getLanguage() {
                return language;
            }

            @Override
            public String getCuisineId() {
                return cuisineId;
            }

            @Override
            public String getCuisineNameVi() {
                return cuisineVi;
            }

            @Override
            public String getCuisineNameEn() {
                return cuisineEn;
            }
        };
    }
}
