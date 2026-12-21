package com.whattocook.policy;

import java.util.Locale;

public enum PolicyStatus {
    DRAFT,
    PUBLISHED,
    SUPERSEDED;

    public String dbValue() {
        return name().toLowerCase(Locale.ROOT);
    }
}
