package com.whattocook.post;

import java.util.Locale;

public enum PostVideoProvider {
    YOUTUBE,
    TIKTOK;

    public String dbValue() {
        return name().toLowerCase(Locale.ROOT);
    }

    public static PostVideoProvider fromDbValue(String value) {
        return value == null ? null : valueOf(value.toUpperCase(Locale.ROOT));
    }
}
