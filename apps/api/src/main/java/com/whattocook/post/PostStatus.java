package com.whattocook.post;

import java.util.Locale;

public enum PostStatus {
    PUBLISHED,
    HIDDEN,
    DELETED;

    public String dbValue() {
        return name().toLowerCase(Locale.ROOT);
    }

    public static PostStatus fromDbValue(String value) {
        return value == null ? null : valueOf(value.toUpperCase(Locale.ROOT));
    }
}
