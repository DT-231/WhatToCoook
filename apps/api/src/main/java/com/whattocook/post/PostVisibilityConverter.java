package com.whattocook.post;

import jakarta.persistence.AttributeConverter;
import jakarta.persistence.Converter;

@Converter(autoApply = true)
public class PostVisibilityConverter implements AttributeConverter<PostVisibility, String> {

    @Override
    public String convertToDatabaseColumn(PostVisibility visibility) {
        return visibility == null ? null : visibility.dbValue();
    }

    @Override
    public PostVisibility convertToEntityAttribute(String value) {
        return PostVisibility.fromDbValue(value);
    }
}
