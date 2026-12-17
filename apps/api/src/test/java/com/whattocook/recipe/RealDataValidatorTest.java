package com.whattocook.recipe;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.whattocook.catalog.CatalogDraft;
import com.whattocook.catalog.CatalogLookup;
import com.whattocook.catalog.CatalogValidator;
import com.whattocook.common.validation.ValidationResult;
import java.nio.file.Path;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfSystemProperty;

/**
 * Kiểm dữ liệu thật ở workspace local ({@code data/catalog.json}, {@code data/recipes.sample.json}).
 * Chỉ chạy khi bật tường minh {@code -Dwhattocook.real-data=true} vì repo công khai trên CI không chứa {@code data/};
 * khi đã bật mà thiếu file sẽ fail ngay, không bao giờ skip ngầm.
 */
@EnabledIfSystemProperty(named = "whattocook.real-data", matches = "true")
class RealDataValidatorTest {

    @Test
    void realCatalogAndSampleRecipesValidateWithZeroErrors() throws Exception {
        Path dataDir = Path.of(System.getProperty("whattocook.data-dir", "../../data"));
        assertValidDataDirectory(dataDir);
    }

    static void assertValidDataDirectory(Path dataDir) throws Exception {
        Path catalogFile = dataDir.resolve("catalog.json");
        Path recipesFile = dataDir.resolve("recipes.sample.json");

        assertThat(catalogFile).as("Opt-in real catalog file %s", catalogFile).isRegularFile();
        assertThat(recipesFile).as("Opt-in real sample recipes file %s", recipesFile).isRegularFile();

        ObjectMapper mapper = new ObjectMapper();
        CatalogDraft catalog = mapper.readValue(catalogFile.toFile(), CatalogDraft.class);
        List<RecipeDraft> recipes = mapper.readValue(recipesFile.toFile(), new TypeReference<>() {});

        ValidationResult catalogResult = new CatalogValidator().validate(catalog);
        assertThat(catalogResult.errors()).as("catalog.json validation errors").isEmpty();
        assertThat(catalog.ingredients()).isNotEmpty();
        assertThat(catalog.units()).isNotEmpty();
        assertThat(catalog.cuisines()).isNotEmpty();

        ValidationResult recipeResult = new RecipeValidator().validateAll(recipes, CatalogLookup.fromDraft(catalog));
        assertThat(recipeResult.errors()).as("recipes.sample.json validation errors").isEmpty();
        assertThat(recipes).isNotEmpty();
    }
}
