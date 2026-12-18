package com.whattocook.recipe;

import com.whattocook.catalog.NameNormalizer;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;

/**
 * Đối chiếu bếp và tìm tên công thức. Logic thuần (không DB) để test dễ.
 * Quy tắc bếp (FEATURE-SPEC BR-02..07): nhóm theo tổng số thiếu 0 / 1–2 / 3–5 / >=6,
 * rồi ít nguyên liệu chính thiếu, rồi ít tổng thiếu, rồi tên món lowercase và id (OPEN: Q03).
 * Quy tắc tìm tên (US-29, BR-19, Q19 chốt 18/12/2026): chuẩn hóa {@link NameNormalizer#normalize}
 * cho cả từ khóa và tên món (NFC, trim/gộp whitespace thành 1 dấu cách, lowercase, giữ dấu);
 * chỉ tên xếp exact -> prefix -> contains -> normalizedTitle -> recipeId;
 * tên + bếp lọc tên trước rồi xếp theo quy tắc T07, phá hòa normalizedTitle -> recipeId.
 * Nguyên liệu optional mặc định không tính là thiếu (OPEN: Q04).
 */
public final class MatchingService {

    // OPEN: Q04 — mặc định nguyên liệu optional không tính vào phần thiếu
    public static final boolean DEFAULT_OPTIONAL_COUNTS_AS_MISSING = false;

    public record Candidate(String recipeId, String title, List<RecipeIngredient> ingredients) {
        public Candidate {
            Objects.requireNonNull(recipeId, "recipeId");
            title = title == null ? "" : title;
            ingredients = ingredients == null ? List.of() : List.copyOf(ingredients);
        }
    }

    public record TitleCandidate(String recipeId, String title) {
        public TitleCandidate {
            Objects.requireNonNull(recipeId, "recipeId");
            title = title == null ? "" : title;
        }
    }

    public record Match(String recipeId, int group, List<String> missingMain, List<String> missingSecondary) {
        public Match {
            Objects.requireNonNull(recipeId, "recipeId");
            missingMain = List.copyOf(missingMain);
            missingSecondary = List.copyOf(missingSecondary);
        }

        public int missingTotal() {
            return missingMain.size() + missingSecondary.size();
        }

        public String groupLabel() {
            return groupLabelOf(group);
        }
    }

    private record Ranked(String sortTitle, Match match) {}

    private record NameRanked(int tier, String normalizedTitle, String recipeId) {}

    private static final Comparator<Ranked> KITCHEN_COMPARATOR = Comparator.comparingInt(
                    (Ranked r) -> r.match().group())
            .thenComparingInt(r -> r.match().missingMain().size())
            .thenComparingInt(r -> r.match().missingTotal())
            .thenComparing(Ranked::sortTitle)
            .thenComparing(r -> r.match().recipeId());

    private static final Comparator<NameRanked> NAME_COMPARATOR = Comparator.comparingInt(NameRanked::tier)
            .thenComparing(NameRanked::normalizedTitle)
            .thenComparing(NameRanked::recipeId);

    private MatchingService() {}

    public static int groupOf(int missingTotal) {
        if (missingTotal < 0) {
            throw new IllegalArgumentException("missingTotal must be >= 0");
        }
        if (missingTotal == 0) return 0;
        if (missingTotal <= 2) return 1;
        if (missingTotal <= 5) return 2;
        return 3;
    }

    public static String groupLabelOf(int group) {
        return switch (group) {
            case 0 -> "0";
            case 1 -> "1-2";
            case 2 -> "3-5";
            case 3 -> ">=6";
            default -> throw new IllegalArgumentException("Invalid group: " + group);
        };
    }

    public static int titleMatchTier(String normalizedTitle, String normalizedQuery) {
        if (normalizedTitle.isEmpty() || normalizedQuery.isEmpty()) {
            return -1;
        }
        if (normalizedTitle.equals(normalizedQuery)) {
            return 0;
        }
        if (normalizedTitle.startsWith(normalizedQuery)) {
            return 1;
        }
        if (normalizedTitle.contains(normalizedQuery)) {
            return 2;
        }
        return -1;
    }

    public static List<String> rankByName(List<TitleCandidate> candidates, String query, int limit) {
        Objects.requireNonNull(candidates, "candidates");
        Objects.requireNonNull(query, "query");
        if (limit <= 0) {
            throw new IllegalArgumentException("limit must be > 0");
        }
        String needle = NameNormalizer.normalize(query);
        if (needle.isEmpty()) {
            return List.of();
        }

        Set<String> seenIds = new LinkedHashSet<>(candidates.size());
        List<NameRanked> hits = new ArrayList<>();
        for (TitleCandidate c : candidates) {
            if (c == null || !seenIds.add(c.recipeId())) {
                continue;
            }
            String normalizedTitle = NameNormalizer.normalize(c.title());
            int tier = titleMatchTier(normalizedTitle, needle);
            if (tier < 0) {
                continue;
            }
            hits.add(new NameRanked(tier, normalizedTitle, c.recipeId()));
        }

        hits.sort(NAME_COMPARATOR);
        return hits.stream().limit(limit).map(NameRanked::recipeId).toList();
    }

    public static List<Match> rank(List<Candidate> candidates, Set<String> available, int limit) {
        return rank(candidates, available, limit, DEFAULT_OPTIONAL_COUNTS_AS_MISSING);
    }

    public static List<Match> rank(
            List<Candidate> candidates, Set<String> available, int limit, boolean optionalCountsAsMissing) {
        Objects.requireNonNull(candidates, "candidates");
        Objects.requireNonNull(available, "available");
        if (limit <= 0) {
            throw new IllegalArgumentException("limit must be > 0");
        }

        List<Ranked> ranked = new ArrayList<>(candidates.size());
        for (Candidate c : candidates) {
            ranked.add(new Ranked(
                    c.title().toLowerCase(Locale.ROOT), computeMatch(c, available, optionalCountsAsMissing)));
        }

        // OPEN: Q03 — phá hòa cuối bằng title lowercase rồi recipeId để thứ tự ổn định
        ranked.sort(KITCHEN_COMPARATOR);
        return ranked.stream().limit(limit).map(Ranked::match).toList();
    }

    public static List<Match> rankByNameAndKitchen(
            List<Candidate> candidates, String query, Set<String> available, int limit) {
        return rankByNameAndKitchen(candidates, query, available, limit, DEFAULT_OPTIONAL_COUNTS_AS_MISSING);
    }

    public static List<Match> rankByNameAndKitchen(
            List<Candidate> candidates,
            String query,
            Set<String> available,
            int limit,
            boolean optionalCountsAsMissing) {
        Objects.requireNonNull(candidates, "candidates");
        Objects.requireNonNull(query, "query");
        Objects.requireNonNull(available, "available");
        if (limit <= 0) {
            throw new IllegalArgumentException("limit must be > 0");
        }
        String needle = NameNormalizer.normalize(query);
        if (needle.isEmpty()) {
            return List.of();
        }

        Set<String> seenIds = new LinkedHashSet<>(candidates.size());
        List<Ranked> ranked = new ArrayList<>();
        for (Candidate c : candidates) {
            if (c == null || !seenIds.add(c.recipeId())) {
                continue;
            }
            String normalizedTitle = NameNormalizer.normalize(c.title());
            if (titleMatchTier(normalizedTitle, needle) < 0) {
                continue;
            }
            ranked.add(new Ranked(normalizedTitle, computeMatch(c, available, optionalCountsAsMissing)));
        }

        // Q19 (PO 18/12/2026): lọc tên trước, giữ nguyên xếp hạng mức thiếu/chính-phụ T07, phá hòa normalizedTitle rồi recipeId
        ranked.sort(KITCHEN_COMPARATOR);
        return ranked.stream().limit(limit).map(Ranked::match).toList();
    }

    private static Match computeMatch(Candidate c, Set<String> available, boolean optionalCountsAsMissing) {
        // Dòng lặp cùng nguyên liệu chỉ tính một lần; nếu xuất hiện ở cả vai trò chính và phụ thì ưu tiên chính
        Map<String, Boolean> missingByRole = new LinkedHashMap<>();
        for (RecipeIngredient ri : c.ingredients()) {
            if ((!optionalCountsAsMissing && ri.isOptional()) || available.contains(ri.getIngredientId())) {
                continue;
            }
            missingByRole.merge(ri.getIngredientId(), ri.isMain(), Boolean::logicalOr);
        }
        List<String> missingMain = new ArrayList<>();
        List<String> missingSecondary = new ArrayList<>();
        for (var entry : missingByRole.entrySet()) {
            (entry.getValue() ? missingMain : missingSecondary).add(entry.getKey());
        }
        int total = missingMain.size() + missingSecondary.size();
        return new Match(c.recipeId(), groupOf(total), missingMain, missingSecondary);
    }
}
