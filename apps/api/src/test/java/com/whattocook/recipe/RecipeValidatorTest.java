package com.whattocook.recipe;

import static com.whattocook.common.validation.ValidationResult.AMBIGUOUS_ALIAS;
import static com.whattocook.common.validation.ValidationResult.DUPLICATE_ID;
import static com.whattocook.common.validation.ValidationResult.INVALID_LANGUAGE;
import static com.whattocook.common.validation.ValidationResult.INVALID_QUANTITY;
import static com.whattocook.common.validation.ValidationResult.INVALID_ROLE;
import static com.whattocook.common.validation.ValidationResult.INVALID_SERVINGS;
import static com.whattocook.common.validation.ValidationResult.INVALID_SOURCE_URL;
import static com.whattocook.common.validation.ValidationResult.INVALID_STATUS;
import static com.whattocook.common.validation.ValidationResult.LIMIT_EXCEEDED;
import static com.whattocook.common.validation.ValidationResult.REQUIRED;
import static com.whattocook.common.validation.ValidationResult.TOO_LONG;
import static com.whattocook.common.validation.ValidationResult.UNKNOWN_CUISINE;
import static com.whattocook.common.validation.ValidationResult.UNKNOWN_INGREDIENT;
import static com.whattocook.common.validation.ValidationResult.UNKNOWN_UNIT;
import static com.whattocook.common.validation.ValidationResult.UNRESOLVED_REVIEW;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.tuple;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.exc.InvalidFormatException;
import com.fasterxml.jackson.databind.exc.MismatchedInputException;
import com.whattocook.catalog.CatalogDraft;
import com.whattocook.catalog.CatalogDraft.IngredientDraft;
import com.whattocook.catalog.CatalogDraft.LocalizedName;
import com.whattocook.catalog.CatalogDraft.RefDraft;
import com.whattocook.catalog.CatalogLookup;
import com.whattocook.catalog.CatalogValidator;
import com.whattocook.common.validation.ValidationResult;
import com.whattocook.common.validation.ValidationResult.Violation;
import com.whattocook.recipe.RecipeDraft.IngredientLineDraft;
import com.whattocook.recipe.RecipeDraft.SourceDraft;
import java.nio.file.Path;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Set;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.boot.DefaultBootstrapContext;
import org.springframework.boot.context.config.ConfigDataEnvironmentPostProcessor;
import org.springframework.core.env.StandardEnvironment;
import org.springframework.core.io.DefaultResourceLoader;

class RecipeValidatorTest {

    private static final CatalogLookup CATALOG = CatalogLookup.of(
            Set.of("tomato", "egg", "garlic", "salt", "scallion"),
            Set.of("g", "tbsp", "tsp", "piece"),
            Set.of("vietnamese", "korean"));

    private final RecipeValidator validator = new RecipeValidator();
    private final ObjectMapper mapper = new ObjectMapper();

    private static RecipeDraft validDraftRecipe() {
        return new RecipeDraft(
                "r-canh-ca-chua",
                "Canh cà chua trứng",
                "vi",
                "vietnamese",
                4,
                "draft",
                new SourceDraft(
                        "Sổ tay bếp mẫu",
                        "https://example.com/recipes/canh-ca-chua-trung",
                        LocalDate.of(2026, 12, 15)),
                List.of("Chờ PO nấu thử trước khi duyệt"),
                List.of(
                        new IngredientLineDraft("tomato", "3", "piece", "main", false),
                        new IngredientLineDraft("egg", "0.5", "g", "main", false),
                        new IngredientLineDraft("scallion", "Vừa khẩu vị", null, "secondary", true)),
                List.of(
                        "Phi thơm tỏi, xào mềm cà chua.",
                        "Đun sôi nước, thả trứng và nêm vừa ăn."));
    }

    @Test
    void acceptsDraftApprovedAndWithdrawnStatusesUnderSharedRules() {
        RecipeDraft draft = validDraftRecipe();
        RecipeDraft approved = new RecipeDraft(
                "r-approved",
                "Tomato Egg Soup",
                "en",
                "vietnamese",
                2,
                "approved",
                draft.source(),
                List.of(),
                draft.ingredients(),
                draft.steps());
        RecipeDraft withdrawn = new RecipeDraft(
                "r-withdrawn",
                "Canh rút công khai",
                "vi",
                "korean",
                1,
                "withdrawn",
                draft.source(),
                List.of("Tạm rút để rà lại lượng muối"),
                draft.ingredients(),
                draft.steps());

        assertThat(validator.validate(draft, CATALOG).isValid()).isTrue();
        assertThat(validator.validate(approved, CATALOG).isValid()).isTrue();
        assertThat(validator.validate(withdrawn, CATALOG).isValid()).isTrue();
        assertThat(validator.validateAll(List.of(draft, approved, withdrawn), CATALOG).isValid()).isTrue();
    }

    @Test
    void keepsT05ImportStatusContractStrictWhileValidateForAdminAllowsReviewStatuses() {
        RecipeDraft base = validDraftRecipe();
        for (String reviewStatus : List.of("pending_review", "rejected")) {
            RecipeDraft draft = new RecipeDraft(
                    base.id(),
                    base.title(),
                    base.language(),
                    base.cuisineId(),
                    base.servings(),
                    reviewStatus,
                    base.source(),
                    base.reviewNotes(),
                    base.ingredients(),
                    base.steps());
            assertThat(validator.validate(draft, CATALOG).errors())
                    .extracting(Violation::path, Violation::code)
                    .containsExactly(tuple("status", INVALID_STATUS));
            assertThat(validator.validateAll(List.of(draft), CATALOG).errors())
                    .extracting(Violation::path, Violation::code)
                    .containsExactly(tuple("recipes[0].status", INVALID_STATUS));
            assertThat(validator.validateForAdmin(draft, CATALOG).isValid()).isTrue();
        }
    }

    @Test
    void coversAllFiveScriptSelfTestScenariosWithExpectedErrorCodes() {
        RecipeDraft base = validDraftRecipe();

        // 1. Unknown ingredient
        RecipeDraft unknownIngredient = new RecipeDraft(
                base.id(),
                base.title(),
                base.language(),
                base.cuisineId(),
                base.servings(),
                base.status(),
                base.source(),
                base.reviewNotes(),
                List.of(new IngredientLineDraft("unknown", "2", "piece", "main", false)),
                base.steps());
        assertThat(validator.validate(unknownIngredient, CATALOG).errors())
                .extracting(Violation::path, Violation::code)
                .containsExactly(tuple("ingredients[0].ingredientId", UNKNOWN_INGREDIENT));

        // 2. Negative quantity
        RecipeDraft negativeQuantity = new RecipeDraft(
                base.id(),
                base.title(),
                base.language(),
                base.cuisineId(),
                base.servings(),
                base.status(),
                base.source(),
                base.reviewNotes(),
                List.of(new IngredientLineDraft("tomato", "-1", "piece", "main", false)),
                base.steps());
        assertThat(validator.validate(negativeQuantity, CATALOG).errors())
                .extracting(Violation::path, Violation::code)
                .containsExactly(tuple("ingredients[0].amountText", INVALID_QUANTITY));

        // 3. Multiple cuisines: boundary rejects JSON array, validator rejects multi/unknown cuisineId
        String multiCuisineJson = """
                {
                  "id": "R001",
                  "title": "Canh cà chua trứng",
                  "language": "vi",
                  "cuisineId": ["vietnamese", "korean"],
                  "servings": 4,
                  "status": "draft",
                  "source": { "title": "Nguồn", "url": "https://example.com/r" },
                  "reviewNotes": [],
                  "ingredients": [{ "ingredientId": "tomato", "amountText": "2", "unitId": "piece", "role": "main", "optional": false }],
                  "steps": ["Bước 1"]
                }
                """;
        assertThatThrownBy(() -> mapper.readValue(multiCuisineJson, RecipeDraft.class))
                .isInstanceOf(MismatchedInputException.class);

        RecipeDraft multiCuisineString = new RecipeDraft(
                base.id(),
                base.title(),
                base.language(),
                "vietnamese,korean",
                base.servings(),
                base.status(),
                base.source(),
                base.reviewNotes(),
                base.ingredients(),
                base.steps());
        assertThat(validator.validate(multiCuisineString, CATALOG).errors())
                .extracting(Violation::path, Violation::code)
                .containsExactly(tuple("cuisineId", UNKNOWN_CUISINE));

        // 4. Ambiguous alias across two ingredients
        CatalogDraft brokenCatalog = new CatalogDraft(
                List.of(
                        new IngredientDraft("tomato", new LocalizedName("Cà chua", "Tomato"), List.of(), false),
                        new IngredientDraft("egg", new LocalizedName("Trứng", "Egg"), List.of("cà chua"), false)),
                List.of(new RefDraft("piece", new LocalizedName("quả", "piece"))),
                List.of(new RefDraft("vietnamese", new LocalizedName("Việt", "Vietnamese"))));
        assertThat(new CatalogValidator().validate(brokenCatalog).errors())
                .extracting(Violation::path, Violation::code)
                .containsExactly(tuple("ingredients[1].aliases[0]", AMBIGUOUS_ALIAS));

        // 5. Approved recipe with unresolved reviewNotes
        RecipeDraft unresolvedApproval = new RecipeDraft(
                base.id(),
                base.title(),
                base.language(),
                base.cuisineId(),
                base.servings(),
                "approved",
                base.source(),
                List.of("Chưa chốt khẩu phần"),
                base.ingredients(),
                base.steps());
        assertThat(validator.validate(unresolvedApproval, CATALOG).errors())
                .extracting(Violation::path, Violation::code)
                .containsExactly(tuple("reviewNotes", UNRESOLVED_REVIEW));
    }

    @Test
    void returnsAllThreeErrorsWithExactIndexedPathsIncludingThirdIngredientUnitId() {
        RecipeDraft base = validDraftRecipe();
        RecipeDraft threeErrors = new RecipeDraft(
                base.id(),
                "   ",
                base.language(),
                base.cuisineId(),
                base.servings(),
                base.status(),
                base.source(),
                base.reviewNotes(),
                List.of(
                        new IngredientLineDraft("tomato", "0", "piece", "main", false),
                        new IngredientLineDraft("egg", "2", "piece", "main", false),
                        new IngredientLineDraft("scallion", "5–6", "bad-unit", "secondary", true)),
                base.steps());

        ValidationResult result = validator.validate(threeErrors, CATALOG);
        assertThat(result.errors())
                .hasSize(3)
                .extracting(Violation::path, Violation::code)
                .containsExactly(
                        tuple("title", REQUIRED),
                        tuple("ingredients[0].amountText", INVALID_QUANTITY),
                        tuple("ingredients[2].unitId", UNKNOWN_UNIT));
    }

    @Test
    void requiresHttpsSourceUrlWithHostIncludingInternationalDomains() {
        RecipeDraft base = validDraftRecipe();
        for (String validUrl : List.of(
                "https://example.com/a",
                "https://example.com:/a",
                "https://example.com:0/a",
                "https://example.com:443/a",
                "https://example.com:65535/a",
                "https://example..com/a",
                "HTTPS://EXAMPLE.COM/a",
                "  https://example.com/a  ",
                "\t\n\r https://example.com/a \u001F",
                "https://món.vn/a",
                "https://món.vn:8443/công-thức/phở?khẩu_phần=2#b1",
                "https://例え.テスト/recipe",
                "https://m%C3%B3n.vn/a",
                "  https://m%c3%b3n.vn:8443/a  ",
                "https:///missing-host",
                "https://-món.vn/a",
                "https://example.com/mon ngon/canh ca chua?q=ca chua trung#buoc 1",
                "https://example.com/a{b}c|d\\e?x={1}|2\\3",
                "https:\\\\example.com\\recipes\\pho",
                "https://exa\tm\r\nple.com/ca\tnh\r\n?q=1\t2",
                "https://xn--pj8h.vn/a",
                "https://xn--pj8h.example.com/a",
                "https://[::1]/a",
                "https://[2001:db8::1]:8443/a",
                "https://nonexistent-offline-host.invalid/recipe")) {
            RecipeDraft draft = new RecipeDraft(
                    base.id(),
                    base.title(),
                    base.language(),
                    base.cuisineId(),
                    base.servings(),
                    base.status(),
                    new SourceDraft("Nguồn quốc tế", validUrl, null),
                    base.reviewNotes(),
                    base.ingredients(),
                    base.steps());
            assertThat(validator.validate(draft, CATALOG).errors())
                    .as("validUrl=" + validUrl)
                    .isEmpty();
            assertThat(draft.source().url()).isEqualTo(validUrl);
        }

        String rawOverMaxByLeadingSpace = " " + "https://example.com/" + "a".repeat(980);
        RecipeDraft paddedOverMax = new RecipeDraft(
                base.id(),
                base.title(),
                base.language(),
                base.cuisineId(),
                base.servings(),
                base.status(),
                new SourceDraft("Nguồn", rawOverMaxByLeadingSpace, null),
                base.reviewNotes(),
                base.ingredients(),
                base.steps());
        assertThat(validator.validate(paddedOverMax, CATALOG).errors())
                .extracting(Violation::path, Violation::code)
                .containsExactly(tuple("source.url", TOO_LONG));
        assertThat(paddedOverMax.source().url()).isEqualTo(rawOverMaxByLeadingSpace);

        for (String badUrl : List.of(
                "http://example.com/recipe",
                "  http://example.com/a  ",
                "http://món.vn/a",
                "http://m%C3%B3n.vn/a",
                "http://[::1]/a",
                "ftp://example.com/recipe",
                "javascript:alert(1)",
                // Hai nhóm ngoại lệ PO chốt: (1) emoji host Unicode/%-encoded UTF-8 (dùng punycode xn--pj8h), (2) IDN nhãn rỗng
                "https://🍲.vn/a",
                "https://🍲.example.com/a",
                "https://%F0%9F%8D%B2.vn/a",
                "https://%f0%9f%8d%b2.example.com/a",
                "https://món..vn/a",
                "https://[fe80::1%25en0]/a",
                "https://[fe80::1%en0]/a",
                "https://[::1%25lo0]/a",
                "\u00A0https://example.com/a",
                "https://example.com\u00A0",
                "\uFEFFhttps://example.com/a",
                "https://m%ZZn.vn/a",
                "https://m%2n.vn/a",
                "https://m%C3n.vn/a",
                "https://m%FFn.vn/a",
                "https://m%20n.vn/a",
                "https://m%2Fn.vn/a",
                "https://m%25C3%25B3n.vn/a",
                "https://",
                "https:///",
                "https://:443/a",
                "https://user@/a",
                "https://exa mple.com/a",
                "https://exa[mple.com/a",
                "https://[::g]/a",
                "https://999.999.999.999/a",
                "https://món.vn:abc/a",
                "https://món.vn:70000/a",
                "https://example.com:65536/a",
                "https://example.com:-1/a",
                "https://example.com:{port}/a",
                "https://example.com:{p:\\d+}/a",
                "https://example.com:{p:443}/a",
                "https://example.com:80{port}/a",
                "https://example.com:{/a",
                "https://[2001:db8::1]:{port}/a",
                "/relative/path",
                "   ",
                "")) {
            RecipeDraft draft = new RecipeDraft(
                    base.id(),
                    base.title(),
                    base.language(),
                    base.cuisineId(),
                    base.servings(),
                    base.status(),
                    new SourceDraft("Nguồn", badUrl, null),
                    base.reviewNotes(),
                    base.ingredients(),
                    base.steps());
            assertThat(validator.validate(draft, CATALOG).errors())
                    .as("url=" + badUrl)
                    .extracting(Violation::path, Violation::code)
                    .containsExactly(tuple("source.url", INVALID_SOURCE_URL));
        }
    }

    @Test
    void matchesExactSourceNumericAmountGrammarAndPreservesFreeTextAmounts() {
        RecipeDraft base = validDraftRecipe();
        for (String accepted : List.of("2", "0.5", "+1.25", "-.5", "-0,5", " -1 ", ".5", "1,5", "Vừa khẩu vị")) {
            RecipeDraft draft = new RecipeDraft(
                    base.id(),
                    base.title(),
                    base.language(),
                    base.cuisineId(),
                    base.servings(),
                    base.status(),
                    base.source(),
                    base.reviewNotes(),
                    List.of(new IngredientLineDraft("tomato", accepted, "piece", "main", false)),
                    base.steps());
            assertThat(validator.validate(draft, CATALOG).errors())
                    .as("accepted amountText='" + accepted + "'")
                    .isEmpty();
        }

        for (String rejectedNumeric : List.of("0", "-0", "+0", "0.0", "-1", "-0.5")) {
            RecipeDraft draft = new RecipeDraft(
                    base.id(),
                    base.title(),
                    base.language(),
                    base.cuisineId(),
                    base.servings(),
                    base.status(),
                    base.source(),
                    base.reviewNotes(),
                    List.of(new IngredientLineDraft("tomato", rejectedNumeric, "piece", "main", false)),
                    base.steps());
            assertThat(validator.validate(draft, CATALOG).errors())
                    .as("rejected numeric amountText='" + rejectedNumeric + "'")
                    .extracting(Violation::path, Violation::code)
                    .containsExactly(tuple("ingredients[0].amountText", INVALID_QUANTITY));
        }
    }

    @Test
    void countsUnicodeCodePointsForAllRecipeColumnLimits() {
        String sup = "\uD83C\uDF72"; // U+1F372: 1 Unicode code point, 2 UTF-16 code units
        String id64 = sup.repeat(64);
        CatalogLookup supCatalog = CatalogLookup.of(Set.of(id64), Set.of(id64), Set.of(id64));

        String urlPrefix = "https://món.vn/"; // 15 Unicode code points
        String url1000 = urlPrefix + sup.repeat(985);
        String url1001 = urlPrefix + sup.repeat(986);

        RecipeDraft atMax = new RecipeDraft(
                id64,
                sup.repeat(200),
                "vi",
                id64,
                2,
                "draft",
                new SourceDraft(sup.repeat(300), url1000, null),
                List.of(),
                List.of(new IngredientLineDraft(id64, sup.repeat(100), id64, "main", false)),
                List.of("Bước 1"));
        assertThat(validator.validate(atMax, supCatalog).errors()).isEmpty();

        RecipeDraft overMax = new RecipeDraft(
                sup.repeat(65),
                sup.repeat(201),
                "vi",
                id64,
                2,
                "draft",
                new SourceDraft(sup.repeat(301), url1001, null),
                List.of(),
                List.of(new IngredientLineDraft(id64, sup.repeat(101), id64, "main", false)),
                List.of("Bước 1"));
        assertThat(validator.validate(overMax, supCatalog).errors())
                .extracting(Violation::path, Violation::code)
                .containsExactly(
                        tuple("id", TOO_LONG),
                        tuple("title", TOO_LONG),
                        tuple("source.title", TOO_LONG),
                        tuple("source.url", TOO_LONG),
                        tuple("ingredients[0].amountText", TOO_LONG));
    }

    @Test
    void validatesNullsEmptyCollectionsColumnLengthsNumericQuantitiesAndBatchDuplicateIds() {
        assertThat(validator.validate(null, CATALOG).errors())
                .extracting(Violation::path, Violation::code)
                .containsExactly(tuple("", REQUIRED));
        assertThat(validator.validateAll(List.of(), CATALOG).errors())
                .extracting(Violation::path, Violation::code)
                .containsExactly(tuple("recipes", REQUIRED));

        RecipeDraft broken = new RecipeDraft(
                "r".repeat(65),
                "t".repeat(201),
                "fr",
                "",
                0,
                "archived",
                new SourceDraft("s".repeat(301), "https://example.com/" + "u".repeat(990), null),
                Arrays.asList("Ghi chú hợp lệ", " "),
                Arrays.asList(
                        null,
                        new IngredientLineDraft("", "-0.5", "", "topping", null),
                        new IngredientLineDraft("tomato", "a".repeat(101), null, "main", false)),
                Arrays.asList("Bước 1", "\u00A0"));

        assertThat(validator.validate(broken, CATALOG).errors())
                .extracting(Violation::path, Violation::code)
                .containsExactly(
                        tuple("id", TOO_LONG),
                        tuple("title", TOO_LONG),
                        tuple("language", INVALID_LANGUAGE),
                        tuple("cuisineId", UNKNOWN_CUISINE),
                        tuple("servings", INVALID_SERVINGS),
                        tuple("status", INVALID_STATUS),
                        tuple("source.title", TOO_LONG),
                        tuple("source.url", TOO_LONG),
                        tuple("reviewNotes[1]", REQUIRED),
                        tuple("steps[1]", REQUIRED),
                        tuple("ingredients[0]", REQUIRED),
                        tuple("ingredients[1].ingredientId", UNKNOWN_INGREDIENT),
                        tuple("ingredients[1].unitId", UNKNOWN_UNIT),
                        tuple("ingredients[1].role", INVALID_ROLE),
                        tuple("ingredients[1].optional", REQUIRED),
                        tuple("ingredients[1].amountText", INVALID_QUANTITY),
                        tuple("ingredients[2].amountText", TOO_LONG));

        RecipeDraft missingCollections = new RecipeDraft(
                " ", null, null, null, null, null, null, null, List.of(), null);
        assertThat(validator.validate(missingCollections, CATALOG).errors())
                .extracting(Violation::path, Violation::code)
                .containsExactly(
                        tuple("id", REQUIRED),
                        tuple("title", REQUIRED),
                        tuple("language", INVALID_LANGUAGE),
                        tuple("cuisineId", UNKNOWN_CUISINE),
                        tuple("servings", INVALID_SERVINGS),
                        tuple("status", INVALID_STATUS),
                        tuple("source", REQUIRED),
                        tuple("reviewNotes", REQUIRED),
                        tuple("steps", REQUIRED),
                        tuple("ingredients", REQUIRED));

        RecipeDraft r1 = validDraftRecipe();
        ValidationResult batch = validator.validateAll(Arrays.asList(r1, r1, null), CATALOG);
        assertThat(batch.errors())
                .extracting(Violation::path, Violation::code)
                .containsExactly(
                        tuple("recipes[1].id", DUPLICATE_ID),
                        tuple("recipes[2]", REQUIRED));
    }

    @Test
    void enforcesConfigurableIngredientAndStepLimitsWithIsolated50And30Defaults() {
        StandardEnvironment env = new StandardEnvironment();
        env.getPropertySources().remove(StandardEnvironment.SYSTEM_PROPERTIES_PROPERTY_SOURCE_NAME);
        env.getPropertySources().remove(StandardEnvironment.SYSTEM_ENVIRONMENT_PROPERTY_SOURCE_NAME);
        ConfigDataEnvironmentPostProcessor.applyTo(
                env, new DefaultResourceLoader(), new DefaultBootstrapContext());
        assertThat(env.getPropertySources().contains(StandardEnvironment.SYSTEM_PROPERTIES_PROPERTY_SOURCE_NAME))
                .isFalse();
        assertThat(env.getPropertySources().contains(StandardEnvironment.SYSTEM_ENVIRONMENT_PROPERTY_SOURCE_NAME))
                .isFalse();
        assertThat(env.getProperty("whattocook.limits.max-ingredients", Integer.class)).isEqualTo(50);
        assertThat(env.getProperty("whattocook.limits.max-steps", Integer.class)).isEqualTo(30);

        RecipeDraft base = validDraftRecipe();
        IngredientLineDraft validLine = base.ingredients().get(0);

        for (int[] pair : List.of(new int[] {49, 29}, new int[] {50, 30})) {
            RecipeDraft withinLimits = new RecipeDraft(
                    base.id(),
                    base.title(),
                    base.language(),
                    base.cuisineId(),
                    base.servings(),
                    base.status(),
                    base.source(),
                    base.reviewNotes(),
                    new ArrayList<>(Collections.nCopies(pair[0], validLine)),
                    new ArrayList<>(Collections.nCopies(pair[1], "Bước nấu hợp lệ")));
            assertThat(validator.validate(withinLimits, CATALOG).errors())
                    .as("ingredients=%d, steps=%d", pair[0], pair[1])
                    .isEmpty();
        }

        RecipeDraft fiftyOneIngredients = new RecipeDraft(
                base.id(),
                base.title(),
                base.language(),
                base.cuisineId(),
                base.servings(),
                base.status(),
                base.source(),
                base.reviewNotes(),
                new ArrayList<>(Collections.nCopies(51, validLine)),
                new ArrayList<>(Collections.nCopies(30, "Bước nấu hợp lệ")));
        assertThat(validator.validate(fiftyOneIngredients, CATALOG).errors())
                .extracting(Violation::path, Violation::code)
                .containsExactly(tuple("ingredients", LIMIT_EXCEEDED));

        RecipeDraft thirtyOneSteps = new RecipeDraft(
                base.id(),
                base.title(),
                base.language(),
                base.cuisineId(),
                base.servings(),
                base.status(),
                base.source(),
                base.reviewNotes(),
                new ArrayList<>(Collections.nCopies(50, validLine)),
                new ArrayList<>(Collections.nCopies(31, "Bước nấu hợp lệ")));
        assertThat(validator.validate(thirtyOneSteps, CATALOG).errors())
                .extracting(Violation::path, Violation::code)
                .containsExactly(tuple("steps", LIMIT_EXCEEDED));

        RecipeValidator customLimitValidator = new RecipeValidator(2, 1);
        assertThat(customLimitValidator.validate(base, CATALOG).errors())
                .extracting(Violation::path, Violation::code)
                .containsExactly(
                        tuple("steps", LIMIT_EXCEEDED),
                        tuple("ingredients", LIMIT_EXCEEDED));
    }

    @Test
    void enforcesStrictJsonBoundaryForIntegralServingsRequiredUnitIdAndCoercions() throws Exception {
        String validJson = """
                {
                  "id": "R010",
                  "title": "Trứng chiên",
                  "language": "vi",
                  "cuisineId": "vietnamese",
                  "servings": 2,
                  "status": "draft",
                  "source": {
                    "title": "Nguồn thử",
                    "url": "https://example.com/trung-chien",
                    "accessedOn": "2026-12-15"
                  },
                  "reviewNotes": [],
                  "ingredients": [
                    {
                      "ingredientId": "egg",
                      "amountText": "2",
                      "unitId": null,
                      "role": "main",
                      "optional": false
                    }
                  ],
                  "steps": ["Đánh trứng và chiên chín."]
                }
                """;
        for (String integralServings : List.of("\"servings\": 2", "\"servings\": 2.0", "\"servings\": 2e0")) {
            String json = validJson.replace("\"servings\": 2", integralServings);
            RecipeDraft parsed = mapper.readValue(json, RecipeDraft.class);
            assertThat(parsed.servings()).as(integralServings).isEqualTo(2);
            assertThat(parsed.ingredients().get(0).unitId()).isNull();
            assertThat(validator.validate(parsed, CATALOG).isValid()).isTrue();
        }

        RecipeDraft zeroFloatServings =
                mapper.readValue(validJson.replace("\"servings\": 2", "\"servings\": 0.0"), RecipeDraft.class);
        assertThat(validator.validate(zeroFloatServings, CATALOG).errors())
                .extracting(Violation::path, Violation::code)
                .containsExactly(tuple("servings", INVALID_SERVINGS));

        for (String invalidReplacement : List.of(
                "\"servings\": 2.5",
                "\"servings\": \"2\"",
                "\"servings\": true",
                "\"servings\": 2147483648",
                "\"servings\": -2147483649",
                "\"servings\": 1e20")) {
            String json = validJson.replace("\"servings\": 2", invalidReplacement);
            assertThatThrownBy(() -> mapper.readValue(json, RecipeDraft.class))
                    .as(invalidReplacement)
                    .isInstanceOf(MismatchedInputException.class);
        }

        RecipeDraft explicitUnit =
                mapper.readValue(validJson.replace("\"unitId\": null", "\"unitId\": \"piece\""), RecipeDraft.class);
        assertThat(explicitUnit.ingredients().get(0).unitId()).isEqualTo("piece");
        assertThat(validator.validate(explicitUnit, CATALOG).isValid()).isTrue();

        String missingUnitIdJson = validJson.replace("\"unitId\": null,", "");
        assertThat(missingUnitIdJson).doesNotContain("unitId");
        assertThatThrownBy(() -> mapper.readValue(missingUnitIdJson, RecipeDraft.class))
                .isInstanceOf(MismatchedInputException.class)
                .hasMessageContaining("unitId");

        for (String invalidBoolean : List.of(
                "\"optional\": \"false\"",
                "\"optional\": \"true\"",
                "\"optional\": 0",
                "\"optional\": 1")) {
            String json = validJson.replace("\"optional\": false", invalidBoolean);
            assertThatThrownBy(() -> mapper.readValue(json, RecipeDraft.class))
                    .as(invalidBoolean)
                    .isInstanceOf(MismatchedInputException.class);
        }

        String singleCuisineArray = validJson.replace("\"cuisineId\": \"vietnamese\"", "\"cuisineId\": [\"vietnamese\"]");
        assertThatThrownBy(() -> mapper.readValue(singleCuisineArray, RecipeDraft.class))
                .isInstanceOf(MismatchedInputException.class);

        String numericAmount = validJson.replace("\"amountText\": \"2\"", "\"amountText\": 2");
        assertThatThrownBy(() -> mapper.readValue(numericAmount, RecipeDraft.class))
                .isInstanceOf(MismatchedInputException.class);

        String badDate = validJson.replace("\"accessedOn\": \"2026-12-15\"", "\"accessedOn\": \"15-12-2026\"");
        assertThatThrownBy(() -> mapper.readValue(badDate, RecipeDraft.class))
                .isInstanceOf(InvalidFormatException.class);

        String nullStepElement = validJson.replace(
                "\"steps\": [\"Đánh trứng và chiên chín.\"]",
                "\"steps\": [\"Đánh trứng và chiên chín.\", null]");
        RecipeDraft withNullStep = mapper.readValue(nullStepElement, RecipeDraft.class);
        assertThat(validator.validate(withNullStep, CATALOG).errors())
                .extracting(Violation::path, Violation::code)
                .containsExactly(tuple("steps[1]", REQUIRED));
    }

    @Test
    void realDataCheckFailsHardWhenOptedInFilesAreMissing(@TempDir Path emptyDir) {
        assertThatThrownBy(() -> RealDataValidatorTest.assertValidDataDirectory(emptyDir))
                .isInstanceOf(AssertionError.class)
                .hasMessageContaining("catalog.json");
    }

    @Test
    void validateForCommunityAllowsOptionalSourceAndRequiresApprovedAndCatalogMatches() {
        RecipeDraft noSource = new RecipeDraft(
                "pho-bo-1234abcd",
                "Phở bò nhà làm",
                "vi",
                "vietnamese",
                2,
                "approved",
                null,
                List.of(),
                List.of(new IngredientLineDraft("tomato", "2", "piece", "main", false)),
                List.of("Nấu nước dùng."));
        assertThat(validator.validateForCommunity(noSource, CATALOG).isValid()).isTrue();

        RecipeDraft badSource = new RecipeDraft(
                "pho-bo-1234abcd",
                "Phở bò nhà làm",
                "vi",
                "vietnamese",
                2,
                "approved",
                new SourceDraft("Blog", "http://example.com/a", null),
                List.of(),
                List.of(new IngredientLineDraft("tomato", "-1", "piece", "main", false)),
                List.of("Nấu nước dùng."));
        assertThat(validator.validateForCommunity(badSource, CATALOG).errors())
                .extracting(Violation::path, Violation::code)
                .containsExactlyInAnyOrder(
                        tuple("source.url", INVALID_SOURCE_URL),
                        tuple("ingredients[0].amountText", INVALID_QUANTITY));
    }
}
