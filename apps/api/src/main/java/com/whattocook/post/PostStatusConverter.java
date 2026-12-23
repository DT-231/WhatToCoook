package com.whattocook.post;

import jakarta.persistence.AttributeConverter;
import jakarta.persistence.Converter;

@Converter(autoApply = true)
public class PostStatusConverter implements AttributeConverter<PostStatus, String> {

    @Override
    public String convertToDatabaseColumn(PostStatus status) {
        return status == null ? null : status.dbValue();
    }

    @Override
    public PostStatus convertToEntityAttribute(String value) {
        return PostStatus.fromDbValue(value);
    }
}
