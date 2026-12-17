package com.whattocook.recipe;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;

/**
 * Đối chiếu bếp với công thức. Logic thuần (không DB) để test dễ.
 * Quy tắc (FEATURE-SPEC BR-02..07): nhóm theo tổng số thiếu 0 / 1–2 / 3–5 / >=6,
 * rồi ít nguyên liệu chính thiếu, rồi ít tổng thiếu, rồi tên món lowercase và id (OPEN: Q03).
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
            Match match = new Match(c.recipeId(), groupOf(total), missingMain, missingSecondary);
            ranked.add(new Ranked(c.title().toLowerCase(Locale.ROOT), match));
        }

        // OPEN: Q03 — phá hòa cuối bằng title lowercase rồi recipeId để thứ tự ổn định
        ranked.sort(Comparator.comparingInt((Ranked r) -> r.match().group())
                .thenComparingInt(r -> r.match().missingMain().size())
                .thenComparingInt(r -> r.match().missingTotal())
                .thenComparing(Ranked::sortTitle)
                .thenComparing(r -> r.match().recipeId()));

        return ranked.stream().limit(limit).map(Ranked::match).toList();
    }
}
