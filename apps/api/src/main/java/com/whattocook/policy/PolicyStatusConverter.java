package com.whattocook.policy;

import jakarta.persistence.AttributeConverter;
import jakarta.persistence.Converter;
import java.util.Locale;

@Converter(autoApply = true)
public class PolicyStatusConverter implements AttributeConverter<PolicyStatus, String> {
    @Override
    public String convertToDatabaseColumn(PolicyStatus status) {
        return status == null ? null : status.dbValue();
    }

    @Override
    public PolicyStatus convertToEntityAttribute(String value) {
        return value == null ? null : PolicyStatus.valueOf(value.toUpperCase(Locale.ROOT));
    }
}
