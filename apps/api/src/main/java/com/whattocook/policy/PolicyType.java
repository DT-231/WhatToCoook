package com.whattocook.policy;

import java.util.Locale;

/** Hai loại chính sách công khai được PO chốt trong phạm vi bản thử (T19). */
public enum PolicyType {
    TERMS("terms"),
    PRIVACY("privacy");

    private final String dbValue;

    PolicyType(String dbValue) {
        this.dbValue = dbValue;
    }

    public String dbValue() {
        return dbValue;
    }

    public static PolicyType fromPath(String raw) {
        if (raw == null || raw.isEmpty()) {
            return null;
        }
        return switch (raw.toLowerCase(Locale.ROOT)) {
            case "terms" -> TERMS;
            case "privacy" -> PRIVACY;
            default -> null;
        };
    }
}
