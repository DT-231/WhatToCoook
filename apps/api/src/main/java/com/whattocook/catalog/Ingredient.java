package com.whattocook.catalog;

import jakarta.persistence.CollectionTable;
import jakarta.persistence.Column;
import jakarta.persistence.ElementCollection;
import jakarta.persistence.Entity;
import jakarta.persistence.FetchType;
import jakarta.persistence.Id;
import jakarta.persistence.JoinColumn;
import jakarta.persistence.Table;
import java.util.Collection;
import java.util.LinkedHashSet;
import java.util.Set;

@Entity
@Table(name = "ingredient")
public class Ingredient {
    @Id
    private String id;
    @Column(name = "name_vi", nullable = false)
    private String nameVi;
    @Column(name = "name_en", nullable = false)
    private String nameEn;
    @Column(name = "default_available", nullable = false)
    private boolean defaultAvailable;

    @ElementCollection(fetch = FetchType.LAZY)
    @CollectionTable(name = "ingredient_alias", joinColumns = @JoinColumn(name = "ingredient_id"))
    @Column(name = "alias", nullable = false)
    private Set<String> aliases = new LinkedHashSet<>();

    protected Ingredient() {}

    public Ingredient(
            String id, String nameVi, String nameEn, boolean defaultAvailable, Collection<String> aliases) {
        this.id = id;
        this.nameVi = nameVi;
        this.nameEn = nameEn;
        this.defaultAvailable = defaultAvailable;
        if (aliases != null) {
            this.aliases.addAll(aliases);
        }
    }

    public String getId() { return id; }
    public String getNameVi() { return nameVi; }
    public String getNameEn() { return nameEn; }
    public boolean isDefaultAvailable() { return defaultAvailable; }
    public Set<String> getAliases() { return aliases; }
}
