package com.whattocook.recipe;

public enum RecipeStatus {
    DRAFT, APPROVED, WITHDRAWN;

    /** Giá trị lưu trong DB là chữ thường: draft / approved / withdrawn. */
    public String dbValue() {
        return name().toLowerCase();
    }
}
