package com.whattocook.recipe;

import java.util.Locale;

public enum RecipeStatus {
    DRAFT, PENDING_REVIEW, APPROVED, REJECTED, WITHDRAWN;

    /** Giá trị lưu trong DB là chữ thường: draft / pending_review / approved / rejected / withdrawn. */
    public String dbValue() {
        return name().toLowerCase(Locale.ROOT);
    }
}
