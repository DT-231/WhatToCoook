package com.whattocook.recipe;

import jakarta.persistence.AttributeConverter;
import jakarta.persistence.Converter;
import java.util.Locale;

@Converter(autoApply = true)
public class RecipeStatusConverter implements AttributeConverter<RecipeStatus, String> {
    @Override
    public String convertToDatabaseColumn(RecipeStatus status) {
        return status == null ? null : status.dbValue();
    }

    @Override
    public RecipeStatus convertToEntityAttribute(String value) {
        return value == null ? null : RecipeStatus.valueOf(value.toUpperCase(Locale.ROOT));
    }
}
