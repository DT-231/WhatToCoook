package com.whattocook.catalog;

import static com.whattocook.common.validation.ValidationResult.AMBIGUOUS_ALIAS;
import static com.whattocook.common.validation.ValidationResult.DUPLICATE_ID;
import static com.whattocook.common.validation.ValidationResult.REQUIRED;
import static com.whattocook.common.validation.ValidationResult.TOO_LONG;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.tuple;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.exc.MismatchedInputException;
import com.whattocook.catalog.CatalogDraft.IngredientDraft;
import com.whattocook.catalog.CatalogDraft.LocalizedName;
import com.whattocook.catalog.CatalogDraft.RefDraft;
import com.whattocook.common.validation.ValidationResult;
import com.whattocook.common.validation.ValidationResult.Violation;
import java.util.Arrays;
import java.util.List;
import java.util.Set;
import org.junit.jupiter.api.Test;

class CatalogValidatorTest {

    private final CatalogValidator validator = new CatalogValidator();
    private final ObjectMapper mapper = new ObjectMapper();

    private static CatalogDraft validCatalog() {
        return new CatalogDraft(
                List.of(
                        new IngredientDraft(
                                "tomato",
                                new LocalizedName("Cà chua", "Tomato"),
                                List.of(),
                                false),
                        new IngredientDraft(
                                "tofu",
                                new LocalizedName("Đậu phụ", "Tofu"),
                                List.of("đậu hũ", "đậu hủ"),
                                false)),
                List.of(
                        new RefDraft("g", new LocalizedName("g", "g")),
                        new RefDraft("piece", new LocalizedName("quả", "piece"))),
                List.of(
                        new RefDraft("vietnamese", new LocalizedName("Việt", "Vietnamese")),
                        new RefDraft("korean", new LocalizedName("Hàn", "Korean"))));
    }

    @Test
    void acceptsValidCatalogAndDoesNotHardcodeDefaultFourSpices() {
        // Không bắt buộc bộ defaultAvailable == 4 gia vị cố định (quy tắc đó chỉ cảnh báo ở T05)
        CatalogDraft draft = new CatalogDraft(
                List.of(new IngredientDraft(
                        "garlic", new LocalizedName("Tỏi", "Garlic"), List.of("tỏi ta"), true)),
                List.of(new RefDraft("clove", new LocalizedName("tép", "clove"))),
                List.of(new RefDraft("vietnamese", new LocalizedName("Việt", "Vietnamese"))));

        ValidationResult result = validator.validate(draft);
        assertThat(result.isValid()).isTrue();
        assertThat(result.errors()).isEmpty();
    }

    @Test
    void allowsDuplicateAliasesAndSameViEnNameWithinSameIngredient() {
        CatalogDraft draft = new CatalogDraft(
                List.of(new IngredientDraft(
                        "tofu",
                        new LocalizedName("Tofu", "tofu"),
                        List.of("Đậu hũ", "đậu   hũ", "TOFU", "Đa\u0323\u0302u hu\u0303"),
                        false)),
                List.of(new RefDraft("g", new LocalizedName("g", "g"))),
                List.of(new RefDraft("vietnamese", new LocalizedName("Việt", "Vietnamese"))));

        assertThat(validator.validate(draft).errors()).isEmpty();
    }

    @Test
    void rejectsCrossIngredientNameAndAliasCollisionsAfterNormalization() {
        // Bao phủ self-test #4 (alias của B trùng tên VI của A) + tên VI/EN của C trùng alias của B
        CatalogDraft draft = new CatalogDraft(
                List.of(
                        new IngredientDraft(
                                "tomato",
                                new LocalizedName("Cà chua", "Tomato"),
                                List.of("trái cà"),
                                false),
                        new IngredientDraft(
                                "egg",
                                new LocalizedName("Trứng", "Egg"),
                                List.of("  Ca\u0300\u00A0chua "),
                                false),
                        new IngredientDraft(
                                "cherry-tomato",
                                new LocalizedName("TRÁI   CÀ", "  egg "),
                                List.of(),
                                false)),
                validCatalog().units(),
                validCatalog().cuisines());

        ValidationResult result = validator.validate(draft);
        assertThat(result.errors())
                .extracting(Violation::path, Violation::code)
                .containsExactly(
                        tuple("ingredients[1].aliases[0]", AMBIGUOUS_ALIAS),
                        tuple("ingredients[2].name.vi", AMBIGUOUS_ALIAS),
                        tuple("ingredients[2].name.en", AMBIGUOUS_ALIAS));
        assertThat(result.errors().get(0).message()).contains("tomato");
    }

    @Test
    void accumulatesNullEmptyDuplicateAndColumnLengthErrorsAcrossAllSections() {
        assertThat(validator.validate(null).errors())
                .extracting(Violation::path, Violation::code)
                .containsExactly(tuple("", REQUIRED));

        assertThat(validator.validate(new CatalogDraft(List.of(), null, List.of())).errors())
                .extracting(Violation::path, Violation::code)
                .containsExactly(
                        tuple("ingredients", REQUIRED),
                        tuple("units", REQUIRED),
                        tuple("cuisines", REQUIRED));

        String id65 = "a".repeat(65);
        String text151 = "x".repeat(151);
        String text101 = "y".repeat(101);

        CatalogDraft broken = new CatalogDraft(
                Arrays.asList(
                        new IngredientDraft("dup", new LocalizedName(" ", text151), Arrays.asList("", text151), null),
                        new IngredientDraft("dup", null, null, false),
                        null),
                List.of(
                        new RefDraft(id65, new LocalizedName(text101, "")),
                        new RefDraft("", null)),
                List.of(
                        new RefDraft("vn", new LocalizedName("Việt", "Vietnamese")),
                        new RefDraft("vn", new LocalizedName("Việt 2", text101))));

        assertThat(validator.validate(broken).errors())
                .extracting(Violation::path, Violation::code)
                .containsExactly(
                        tuple("ingredients[0].name.vi", REQUIRED),
                        tuple("ingredients[0].name.en", TOO_LONG),
                        tuple("ingredients[0].defaultAvailable", REQUIRED),
                        tuple("ingredients[0].aliases[0]", REQUIRED),
                        tuple("ingredients[0].aliases[1]", TOO_LONG),
                        tuple("ingredients[1].id", DUPLICATE_ID),
                        tuple("ingredients[1].name", REQUIRED),
                        tuple("ingredients[1].aliases", REQUIRED),
                        tuple("ingredients[2]", REQUIRED),
                        tuple("units[0].id", TOO_LONG),
                        tuple("units[0].name.vi", TOO_LONG),
                        tuple("units[0].name.en", REQUIRED),
                        tuple("units[1].id", REQUIRED),
                        tuple("units[1].name", REQUIRED),
                        tuple("cuisines[1].id", DUPLICATE_ID),
                        tuple("cuisines[1].name.en", TOO_LONG));
    }

    @Test
    void enforcesStrictJsonBoundaryOnCatalogDraftWithoutSilentCoercion() throws Exception {
        String validJson = """
                {
                  "ingredients": [
                    {
                      "id": "salt",
                      "name": { "vi": "Muối", "en": "Salt" },
                      "aliases": [null],
                      "defaultAvailable": true
                    }
                  ],
                  "units": [{ "id": "g", "name": { "vi": "g", "en": "g" } }],
                  "cuisines": [{ "id": "vietnamese", "name": { "vi": "Việt", "en": "Vietnamese" } }]
                }
                """;
        CatalogDraft parsedWithNullAlias = mapper.readValue(validJson, CatalogDraft.class);
        assertThat(validator.validate(parsedWithNullAlias).errors())
                .extracting(Violation::path, Violation::code)
                .containsExactly(tuple("ingredients[0].aliases[0]", REQUIRED));

        String stringBooleanJson = validJson.replace("\"defaultAvailable\": true", "\"defaultAvailable\": \"true\"");
        assertThatThrownBy(() -> mapper.readValue(stringBooleanJson, CatalogDraft.class))
                .isInstanceOf(MismatchedInputException.class);

        String numericBooleanJson = validJson.replace("\"defaultAvailable\": true", "\"defaultAvailable\": 1");
        assertThatThrownBy(() -> mapper.readValue(numericBooleanJson, CatalogDraft.class))
                .isInstanceOf(MismatchedInputException.class);

        String numericIdJson = validJson.replace("\"id\": \"salt\"", "\"id\": 123");
        assertThatThrownBy(() -> mapper.readValue(numericIdJson, CatalogDraft.class))
                .isInstanceOf(MismatchedInputException.class);

        String nonArrayAliasesJson = validJson.replace("\"aliases\": [null]", "\"aliases\": \"muối biển\"");
        assertThatThrownBy(() -> mapper.readValue(nonArrayAliasesJson, CatalogDraft.class))
                .isInstanceOf(MismatchedInputException.class);
    }

    @Test
    void countsUnicodeCodePointsForCatalogLimitsAndLookupIds() {
        String sup = "\uD840\uDC00"; // U+20000: 1 Unicode code point, 2 UTF-16 code units
        String id64 = sup.repeat(64);
        String id65 = sup.repeat(65);
        String name150 = sup.repeat(150);
        String name151 = sup.repeat(151);
        String ref100 = sup.repeat(100);
        String ref101 = sup.repeat(101);

        CatalogDraft atLimit = new CatalogDraft(
                List.of(new IngredientDraft(
                        id64,
                        new LocalizedName(name150, "en-" + sup.repeat(147)),
                        List.of("alias-" + sup.repeat(144)),
                        false)),
                List.of(new RefDraft(id64, new LocalizedName(ref100, ref100))),
                List.of(new RefDraft(id64, new LocalizedName(ref100, ref100))));
        assertThat(validator.validate(atLimit).errors()).isEmpty();

        CatalogLookup fromDraft = CatalogLookup.fromDraft(atLimit);
        assertThat(fromDraft.hasIngredient(id64)).isTrue();
        assertThat(fromDraft.hasUnit(id64)).isTrue();
        assertThat(fromDraft.hasCuisine(id64)).isTrue();

        CatalogLookup directLookup = CatalogLookup.of(Set.of(id64, id65), Set.of(id64, id65), Set.of(id64, id65));
        assertThat(directLookup.hasIngredient(id64)).isTrue();
        assertThat(directLookup.hasIngredient(id65)).isFalse();
        assertThat(directLookup.hasUnit(id65)).isFalse();
        assertThat(directLookup.hasCuisine(id65)).isFalse();

        CatalogDraft overLimit = new CatalogDraft(
                List.of(new IngredientDraft(
                        id65,
                        new LocalizedName(name151, "en-" + sup.repeat(148)),
                        List.of(name151),
                        false)),
                List.of(new RefDraft(id65, new LocalizedName(ref101, ref101))),
                List.of(new RefDraft(id65, new LocalizedName(ref101, ref101))));
        assertThat(validator.validate(overLimit).errors())
                .extracting(Violation::path, Violation::code)
                .containsExactly(
                        tuple("ingredients[0].id", TOO_LONG),
                        tuple("ingredients[0].name.vi", TOO_LONG),
                        tuple("ingredients[0].name.en", TOO_LONG),
                        tuple("ingredients[0].aliases[0]", TOO_LONG),
                        tuple("units[0].id", TOO_LONG),
                        tuple("units[0].name.vi", TOO_LONG),
                        tuple("units[0].name.en", TOO_LONG),
                        tuple("cuisines[0].id", TOO_LONG),
                        tuple("cuisines[0].name.vi", TOO_LONG),
                        tuple("cuisines[0].name.en", TOO_LONG));
        assertThat(CatalogLookup.fromDraft(overLimit).hasIngredient(id65)).isFalse();
    }

    @Test
    void validatesSingleIngredientAgainstExistingOthersAndFlagsConflictingOwner() {
        List<IngredientDraft> existing = List.of(
                new IngredientDraft("tomato", new LocalizedName("Cà chua", "Tomato"), List.of("trái cà"), false),
                new IngredientDraft("pork", new LocalizedName("Thịt heo", "Pork"), List.of("thịt lợn"), false));

        // Self-update with same name/alias matching self is allowed
        ValidationResult selfOk = validator.validateSingleIngredient(
                new IngredientDraft("pork", new LocalizedName("Thịt heo", "Pork"), List.of("heo", "Heo"), false),
                existing);
        assertThat(selfOk.isValid()).isTrue();

        // Collision with another ingredient's VI name, EN name, or alias reports AMBIGUOUS_ALIAS naming owner
        ValidationResult conflict = validator.validateSingleIngredient(
                new IngredientDraft(
                        "new-ing",
                        new LocalizedName("  Ca\u0300\u00A0chua ", "TRÁI CÀ"),
                        List.of("THỊT LỢN"),
                        false),
                existing);
        assertThat(conflict.errors())
                .extracting(Violation::path, Violation::code)
                .containsExactly(
                        tuple("name.vi", AMBIGUOUS_ALIAS),
                        tuple("name.en", AMBIGUOUS_ALIAS),
                        tuple("aliases[0]", AMBIGUOUS_ALIAS));
        assertThat(conflict.errors().get(0).message()).contains("đã thuộc về: Cà chua (tomato)");
        assertThat(conflict.errors().get(2).message()).contains("đã thuộc về: Thịt heo (pork)");
    }

    @Test
    void validatesSingleRefWithSharedRefRules() {
        assertThat(validator.validateSingleRef(new RefDraft("g", new LocalizedName("g", "g"))).isValid()).isTrue();
        assertThat(validator.validateSingleRef(new RefDraft(" ", new LocalizedName("", "x".repeat(101)))).errors())
                .extracting(Violation::path, Violation::code)
                .containsExactly(
                        tuple("id", REQUIRED),
                        tuple("name.vi", REQUIRED),
                        tuple("name.en", TOO_LONG));
    }
}
