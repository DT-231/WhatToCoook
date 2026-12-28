package com.whattocook.recipe;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Table;

@Entity
@Table(name = "recipe_ingredient")
public class RecipeIngredient {
    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(nullable = false)
    private int position;

    @Column(name = "ingredient_id", nullable = false)
    private String ingredientId;

    @Column(name = "amount_text", nullable = false)
    private String amountText;

    @Column(name = "unit_id")
    private String unitId;

    /** "main" | "secondary" */
    @Column(nullable = false)
    private String role;

    @Column(nullable = false)
    private boolean optional;

    protected RecipeIngredient() {}

    public RecipeIngredient(
            int position, String ingredientId, String amountText, String unitId, String role, boolean optional) {
        this.position = position;
        this.ingredientId = ingredientId;
        this.amountText = amountText;
        this.unitId = unitId;
        this.role = role;
        this.optional = optional;
    }

    /** Dùng cho test logic thuần; dữ liệu thật đến từ DB. */
    static RecipeIngredient of(String ingredientId, boolean main, boolean optional) {
        RecipeIngredient ri = new RecipeIngredient();
        ri.ingredientId = ingredientId;
        ri.role = main ? "main" : "secondary";
        ri.optional = optional;
        return ri;
    }

    void updateQuantity(String amountText, String unitId) {
        this.amountText = java.util.Objects.requireNonNull(amountText, "amountText");
        this.unitId = unitId;
    }

    public int getPosition() { return position; }
    public String getIngredientId() { return ingredientId; }
    public String getAmountText() { return amountText; }
    public String getUnitId() { return unitId; }
    public boolean isMain() { return "main".equals(role); }
    public String getRole() { return role; }
    public boolean isOptional() { return optional; }
}
