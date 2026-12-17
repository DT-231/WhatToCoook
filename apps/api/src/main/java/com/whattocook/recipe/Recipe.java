package com.whattocook.recipe;

import jakarta.persistence.CascadeType;
import jakarta.persistence.CollectionTable;
import jakarta.persistence.Column;
import jakarta.persistence.ElementCollection;
import jakarta.persistence.Entity;
import jakarta.persistence.FetchType;
import jakarta.persistence.Id;
import jakarta.persistence.JoinColumn;
import jakarta.persistence.OneToMany;
import jakarta.persistence.OrderBy;
import jakarta.persistence.OrderColumn;
import jakarta.persistence.Table;
import jakarta.persistence.Version;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import org.hibernate.annotations.BatchSize;

@Entity
@Table(name = "recipe")
public class Recipe {
    @Id
    private String id;

    @Column(nullable = false)
    private String title;

    @Column(nullable = false)
    private String language;

    @Column(name = "cuisine_id", nullable = false)
    private String cuisineId;

    @Column(nullable = false)
    private int servings;

    @Column(nullable = false)
    private RecipeStatus status;

    @Column(name = "source_title")
    private String sourceTitle;

    @Column(name = "source_url")
    private String sourceUrl;

    @Column(name = "source_accessed_on")
    private LocalDate sourceAccessedOn;

    @Column(name = "review_notes")
    private String reviewNotes;

    // Optimistic locking cho sửa/duyệt
    @Version
    private long version;

    @Column(name = "updated_at", nullable = false, insertable = false, updatable = false)
    private Instant updatedAt;

    @OneToMany(cascade = CascadeType.ALL, orphanRemoval = true, fetch = FetchType.LAZY)
    @JoinColumn(name = "recipe_id", nullable = false)
    @OrderBy("position ASC")
    @BatchSize(size = 50)
    private List<RecipeIngredient> ingredients = new ArrayList<>();

    @ElementCollection(fetch = FetchType.LAZY)
    @CollectionTable(name = "recipe_step", joinColumns = @JoinColumn(name = "recipe_id"))
    @OrderColumn(name = "position")
    @Column(name = "content", nullable = false)
    @BatchSize(size = 50)
    private List<String> steps = new ArrayList<>();

    protected Recipe() {}

    public Recipe(
            String id,
            String title,
            String language,
            String cuisineId,
            int servings,
            RecipeStatus status,
            String sourceTitle,
            String sourceUrl,
            LocalDate sourceAccessedOn,
            String reviewNotes,
            List<RecipeIngredient> ingredients,
            List<String> steps) {
        this.id = id;
        this.title = title;
        this.language = language;
        this.cuisineId = cuisineId;
        this.servings = servings;
        this.status = status;
        this.sourceTitle = sourceTitle;
        this.sourceUrl = sourceUrl;
        this.sourceAccessedOn = sourceAccessedOn;
        this.reviewNotes = reviewNotes;
        if (ingredients != null) {
            this.ingredients.addAll(ingredients);
        }
        if (steps != null) {
            this.steps.addAll(steps);
        }
    }

    public String getId() { return id; }
    public String getTitle() { return title; }
    public String getLanguage() { return language; }
    public String getCuisineId() { return cuisineId; }
    public int getServings() { return servings; }
    public RecipeStatus getStatus() { return status; }
    public String getSourceTitle() { return sourceTitle; }
    public String getSourceUrl() { return sourceUrl; }
    public LocalDate getSourceAccessedOn() { return sourceAccessedOn; }
    public String getReviewNotes() { return reviewNotes; }
    public long getVersion() { return version; }
    public Instant getUpdatedAt() { return updatedAt; }
    public List<RecipeIngredient> getIngredients() { return ingredients; }
    public List<String> getSteps() { return steps; }
}
