package com.whattocook.catalog;

import java.util.Collection;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.function.Function;

/** Tra cứu tồn tại danh mục độc lập nguồn (file JSON hoặc DB). */
public interface CatalogLookup {

    boolean hasIngredient(String id);

    boolean hasUnit(String id);

    boolean hasCuisine(String id);

    static CatalogLookup of(Set<String> ingredientIds, Set<String> unitIds, Set<String> cuisineIds) {
        Set<String> ingredients = copyValidIds(ingredientIds);
        Set<String> units = copyValidIds(unitIds);
        Set<String> cuisines = copyValidIds(cuisineIds);
        return new CatalogLookup() {
            @Override
            public boolean hasIngredient(String id) {
                return id != null && ingredients.contains(id);
            }

            @Override
            public boolean hasUnit(String id) {
                return id != null && units.contains(id);
            }

            @Override
            public boolean hasCuisine(String id) {
                return id != null && cuisines.contains(id);
            }
        };
    }

    static CatalogLookup fromDraft(CatalogDraft catalog) {
        if (catalog == null) {
            return of(Set.of(), Set.of(), Set.of());
        }
        return of(
                extractIds(catalog.ingredients(), CatalogDraft.IngredientDraft::id),
                extractIds(catalog.units(), CatalogDraft.RefDraft::id),
                extractIds(catalog.cuisines(), CatalogDraft.RefDraft::id));
    }

    private static <T> Set<String> extractIds(List<T> entries, Function<T, String> idExtractor) {
        if (entries == null) {
            return Set.of();
        }
        Set<String> ids = new HashSet<>();
        for (T entry : entries) {
            if (entry != null) {
                String id = idExtractor.apply(entry);
                if (isValidId(id)) {
                    ids.add(id);
                }
            }
        }
        return ids;
    }

    private static Set<String> copyValidIds(Collection<String> source) {
        if (source == null || source.isEmpty()) {
            return Set.of();
        }
        Set<String> copy = new HashSet<>();
        for (String id : source) {
            if (isValidId(id)) {
                copy.add(id);
            }
        }
        return Set.copyOf(copy);
    }

    private static boolean isValidId(String id) {
        return NameNormalizer.hasText(id) && id.codePointCount(0, id.length()) <= CatalogValidator.MAX_ID_LENGTH;
    }
}
