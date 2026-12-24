package com.whattocook.post;

import jakarta.persistence.AttributeConverter;
import jakarta.persistence.Converter;

@Converter(autoApply = true)
public class PostVideoProviderConverter implements AttributeConverter<PostVideoProvider, String> {

    @Override
    public String convertToDatabaseColumn(PostVideoProvider provider) {
        return provider == null ? null : provider.dbValue();
    }

    @Override
    public PostVideoProvider convertToEntityAttribute(String value) {
        return PostVideoProvider.fromDbValue(value);
    }
}
