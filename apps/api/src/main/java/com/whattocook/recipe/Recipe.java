package com.whattocook.recipe;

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

    // Optimistic locking cho sửa/duyệt
    @Version
    private long version;

    @OneToMany(fetch = FetchType.LAZY)
    @JoinColumn(name = "recipe_id")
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

    public String getId() { return id; }
    public String getTitle() { return title; }
    public String getLanguage() { return language; }
    public String getCuisineId() { return cuisineId; }
    public int getServings() { return servings; }
    public RecipeStatus getStatus() { return status; }
    public String getSourceTitle() { return sourceTitle; }
    public String getSourceUrl() { return sourceUrl; }
    public long getVersion() { return version; }
    public List<RecipeIngredient> getIngredients() { return ingredients; }
    public List<String> getSteps() { return steps; }
}
