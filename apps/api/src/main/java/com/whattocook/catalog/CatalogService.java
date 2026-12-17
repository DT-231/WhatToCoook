package com.whattocook.catalog;

import com.whattocook.catalog.CatalogController.CatalogDto;
import com.whattocook.catalog.CatalogController.IngredientDto;
import com.whattocook.catalog.CatalogController.IngredientSearchDto;
import com.whattocook.catalog.CatalogController.Name;
import com.whattocook.catalog.CatalogController.RefDto;
import com.whattocook.catalog.CatalogRepositories.IngredientRepository;
import com.whattocook.catalog.CatalogRepositories.RefProjection;
import com.whattocook.catalog.CatalogRepositories.UnitRepository;
import java.text.CollationKey;
import java.text.Collator;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Objects;
import java.util.Set;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class CatalogService {

    private static final Locale VI_LOCALE = Locale.forLanguageTag("vi");

    private final IngredientRepository ingredients;
    private final UnitRepository units;

    public CatalogService(IngredientRepository ingredients, UnitRepository units) {
        this.ingredients = ingredients;
        this.units = units;
    }

    // shortcut: full catalog snapshot in one response, revisit pagination/delta when catalog > 2000 items or gzipped body > 200 KB (SEC-42)
    @Transactional(readOnly = true)
    public CatalogDto getPublicCatalog() {
        List<IngredientDto> ingredientDtos = ingredients.findAllWithAliases().stream()
                .sorted(Comparator.comparing(Ingredient::getId))
                .map(i -> new IngredientDto(
                        i.getId(),
                        new Name(i.getNameVi(), i.getNameEn()),
                        i.getAliases().stream().sorted().toList(),
                        i.isDefaultAvailable()))
                .toList();

        List<RefDto> unitDtos = new ArrayList<>();
        List<RefDto> cuisineDtos = new ArrayList<>();
        for (RefProjection row : units.findAllUnitsAndCuisines()) {
            RefDto dto = new RefDto(row.getId(), new Name(row.getNameVi(), row.getNameEn()));
            if ("U".equals(row.getKind())) {
                unitDtos.add(dto);
            } else {
                cuisineDtos.add(dto);
            }
        }
        unitDtos.sort(Comparator.comparing(RefDto::id));
        cuisineDtos.sort(Comparator.comparing(RefDto::id));

        return new CatalogDto(List.copyOf(ingredientDtos), List.copyOf(unitDtos), List.copyOf(cuisineDtos));
    }

    // shortcut: in-memory scan over findAllWithAliases() for small catalog, upgrade to indexed normalized SQL column when catalog > 2000 items
    @Transactional(readOnly = true)
    public List<IngredientSearchDto> searchIngredients(String query, int limit) {
        return rankSearch(ingredients.findAllWithAliases(), query, limit);
    }

    public static List<IngredientSearchDto> rankSearch(
            Collection<Ingredient> candidates, String query, int limit) {
        Objects.requireNonNull(candidates, "candidates");
        Objects.requireNonNull(query, "query");
        if (limit <= 0) {
            throw new IllegalArgumentException("limit must be > 0");
        }
        String needle = NameNormalizer.normalize(query);
        if (needle.isEmpty()) {
            return List.of();
        }

        Collator viCollator = Collator.getInstance(VI_LOCALE);
        viCollator.setDecomposition(Collator.CANONICAL_DECOMPOSITION);

        Set<String> seenIds = new HashSet<>();
        List<ScoredHit> hits = new ArrayList<>();
        for (Ingredient item : candidates) {
            if (item == null || item.getId() == null || !seenIds.add(item.getId())) {
                continue;
            }
            FieldMatch best = bestFieldMatch(item, needle, viCollator);
            if (best == null) {
                continue;
            }
            String normVi = item.getNameVi() == null ? "" : NameNormalizer.normalize(item.getNameVi());
            hits.add(new ScoredHit(
                    best.tier(),
                    viCollator.getCollationKey(normVi),
                    new IngredientSearchDto(
                            item.getId(),
                            new Name(item.getNameVi(), item.getNameEn()),
                            best.matchedBy(),
                            best.matchedText())));
        }

        hits.sort(Comparator.comparingInt(ScoredHit::tier)
                .thenComparing(ScoredHit::viKey)
                .thenComparing(h -> h.dto().id()));

        return hits.stream().limit(limit).map(ScoredHit::dto).toList();
    }

    private static FieldMatch bestFieldMatch(Ingredient item, String needle, Collator viCollator) {
        FieldMatch best = evaluateCandidate("vi", 0, item.getNameVi(), needle, null, viCollator);
        best = evaluateCandidate("en", 1, item.getNameEn(), needle, best, viCollator);
        for (String alias : item.getAliases()) {
            best = evaluateCandidate("alias", 2, alias, needle, best, viCollator);
        }
        return best;
    }

    private static FieldMatch evaluateCandidate(
            String matchedBy,
            int sourceRank,
            String rawValue,
            String needle,
            FieldMatch currentBest,
            Collator viCollator) {
        if (rawValue == null) {
            return currentBest;
        }
        String normalized = NameNormalizer.normalize(rawValue);
        if (normalized.isEmpty()) {
            return currentBest;
        }
        int tier;
        if (normalized.equals(needle)) {
            tier = 0;
        } else if (normalized.startsWith(needle)) {
            tier = 1;
        } else if (normalized.contains(needle)) {
            tier = 2;
        } else {
            return currentBest;
        }

        FieldMatch candidate = new FieldMatch(tier, sourceRank, matchedBy, rawValue, normalized);
        if (currentBest == null || isBetterFieldMatch(candidate, currentBest, viCollator)) {
            return candidate;
        }
        return currentBest;
    }

    private static boolean isBetterFieldMatch(FieldMatch candidate, FieldMatch incumbent, Collator viCollator) {
        if (candidate.tier() != incumbent.tier()) {
            return candidate.tier() < incumbent.tier();
        }
        if (candidate.sourceRank() != incumbent.sourceRank()) {
            return candidate.sourceRank() < incumbent.sourceRank();
        }
        int cmp = viCollator.compare(candidate.normalizedText(), incumbent.normalizedText());
        if (cmp != 0) {
            return cmp < 0;
        }
        return candidate.matchedText().compareTo(incumbent.matchedText()) < 0;
    }

    private record FieldMatch(
            int tier, int sourceRank, String matchedBy, String matchedText, String normalizedText) {}

    private record ScoredHit(int tier, CollationKey viKey, IngredientSearchDto dto) {}
}
