package com.whattocook.catalog;

import com.fasterxml.jackson.annotation.JsonFormat;
import com.fasterxml.jackson.databind.annotation.JsonDeserialize;
import com.whattocook.common.validation.StrictJson;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/** Model danh mục độc lập nguồn cho import JSON (T05) và admin (T16). */
public record CatalogDraft(
        @JsonFormat(without = JsonFormat.Feature.ACCEPT_SINGLE_VALUE_AS_ARRAY)
        List<IngredientDraft> ingredients,
        @JsonFormat(without = JsonFormat.Feature.ACCEPT_SINGLE_VALUE_AS_ARRAY)
        List<RefDraft> units,
        @JsonFormat(without = JsonFormat.Feature.ACCEPT_SINGLE_VALUE_AS_ARRAY)
        List<RefDraft> cuisines) {

    public CatalogDraft {
        ingredients = copyNullableList(ingredients);
        units = copyNullableList(units);
        cuisines = copyNullableList(cuisines);
    }

    public record LocalizedName(
            @JsonDeserialize(using = StrictJson.StrictString.class) String vi,
            @JsonDeserialize(using = StrictJson.StrictString.class) String en) {}

    public record IngredientDraft(
            @JsonDeserialize(using = StrictJson.StrictString.class) String id,
            LocalizedName name,
            @JsonFormat(without = JsonFormat.Feature.ACCEPT_SINGLE_VALUE_AS_ARRAY)
            @JsonDeserialize(contentUsing = StrictJson.StrictString.class)
            List<String> aliases,
            @JsonDeserialize(using = StrictJson.StrictBoolean.class) Boolean defaultAvailable) {

        public IngredientDraft {
            aliases = copyNullableList(aliases);
        }
    }

    public record RefDraft(
            @JsonDeserialize(using = StrictJson.StrictString.class) String id,
            LocalizedName name) {}

    private static <T> List<T> copyNullableList(List<T> items) {
        return items == null ? null : Collections.unmodifiableList(new ArrayList<>(items));
    }
}
