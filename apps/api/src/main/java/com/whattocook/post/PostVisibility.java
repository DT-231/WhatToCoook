package com.whattocook.post;

import java.util.Locale;

public enum PostVisibility {
    PUBLIC,
    FRIENDS,
    PRIVATE;

    public String dbValue() {
        return name().toLowerCase(Locale.ROOT);
    }

    public static PostVisibility fromDbValue(String value) {
        return value == null ? null : valueOf(value.toUpperCase(Locale.ROOT));
    }
}
