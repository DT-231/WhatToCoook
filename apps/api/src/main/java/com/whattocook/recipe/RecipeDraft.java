package com.whattocook.recipe;

import com.fasterxml.jackson.annotation.JsonFormat;
import com.fasterxml.jackson.annotation.JsonProperty;
import com.fasterxml.jackson.databind.annotation.JsonDeserialize;
import com.whattocook.common.validation.StrictJson;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/** Model công thức độc lập nguồn cho import JSON (T05) và admin (T14). */
public record RecipeDraft(
        @JsonDeserialize(using = StrictJson.StrictString.class) String id,
        @JsonDeserialize(using = StrictJson.StrictString.class) String title,
        @JsonDeserialize(using = StrictJson.StrictString.class) String language,
        @JsonDeserialize(using = StrictJson.StrictString.class) String cuisineId,
        @JsonDeserialize(using = StrictJson.StrictInteger.class) Integer servings,
        @JsonDeserialize(using = StrictJson.StrictString.class) String status,
        SourceDraft source,
        @JsonFormat(without = JsonFormat.Feature.ACCEPT_SINGLE_VALUE_AS_ARRAY)
        @JsonDeserialize(contentUsing = StrictJson.StrictString.class)
        List<String> reviewNotes,
        @JsonFormat(without = JsonFormat.Feature.ACCEPT_SINGLE_VALUE_AS_ARRAY)
        List<IngredientLineDraft> ingredients,
        @JsonFormat(without = JsonFormat.Feature.ACCEPT_SINGLE_VALUE_AS_ARRAY)
        @JsonDeserialize(contentUsing = StrictJson.StrictString.class)
        List<String> steps) {

    public RecipeDraft {
        reviewNotes = copyNullableList(reviewNotes);
        ingredients = copyNullableList(ingredients);
        steps = copyNullableList(steps);
    }

    public record SourceDraft(
            @JsonDeserialize(using = StrictJson.StrictString.class) String title,
            @JsonDeserialize(using = StrictJson.StrictString.class) String url,
            @JsonDeserialize(using = StrictJson.StrictLocalDate.class) LocalDate accessedOn) {}

    public record IngredientLineDraft(
            @JsonDeserialize(using = StrictJson.StrictString.class) String ingredientId,
            @JsonDeserialize(using = StrictJson.StrictString.class) String amountText,
            @JsonProperty(value = "unitId", required = true)
            @JsonDeserialize(using = StrictJson.StrictString.class)
            String unitId,
            @JsonDeserialize(using = StrictJson.StrictString.class) String role,
            @JsonDeserialize(using = StrictJson.StrictBoolean.class) Boolean optional) {}

    private static <T> List<T> copyNullableList(List<T> items) {
        return items == null ? null : Collections.unmodifiableList(new ArrayList<>(items));
    }
}
