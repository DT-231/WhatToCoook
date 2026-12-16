package com.whattocook.recipe;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Set;

/**
 * Đối chiếu bếp với công thức. Logic thuần (không DB) để test dễ.
 * Quy tắc (FEATURE-SPEC BR-02..07): nhóm theo tổng số thiếu 0 / 1–2 / 3–5 / >=6,
 * rồi ít nguyên liệu chính thiếu, rồi ít tổng thiếu, rồi id (ổn định).
 * Nguyên liệu optional không tính là thiếu (Q04 còn chờ PO duyệt).
 */
public final class MatchingService {

    public record Candidate(String recipeId, List<RecipeIngredient> ingredients) {}

    public record Match(String recipeId, int group, List<String> missingMain, List<String> missingSecondary) {
        public int missingTotal() {
            return missingMain.size() + missingSecondary.size();
        }
    }

    private MatchingService() {}

    public static int groupOf(int missingTotal) {
        if (missingTotal == 0) return 0;
        if (missingTotal <= 2) return 1;
        if (missingTotal <= 5) return 2;
        return 3;
    }

    public static List<Match> rank(List<Candidate> candidates, Set<String> available, int limit) {
        List<Match> matches = new ArrayList<>();
        for (Candidate c : candidates) {
            List<String> missingMain = new ArrayList<>();
            List<String> missingSecondary = new ArrayList<>();
            // Dòng lặp cùng nguyên liệu chỉ tính một lần
            Set<String> seen = new java.util.HashSet<>();
            for (RecipeIngredient ri : c.ingredients()) {
                if (ri.isOptional() || available.contains(ri.getIngredientId())) continue;
                if (!seen.add(ri.getIngredientId())) continue;
                (ri.isMain() ? missingMain : missingSecondary).add(ri.getIngredientId());
            }
            int total = missingMain.size() + missingSecondary.size();
            matches.add(new Match(c.recipeId(), groupOf(total), missingMain, missingSecondary));
        }
        matches.sort(Comparator
                .comparingInt(Match::group)
                .thenComparingInt((Match m) -> m.missingMain().size())
                .thenComparingInt(Match::missingTotal)
                .thenComparing(Match::recipeId));
        return matches.size() > limit ? matches.subList(0, limit) : matches;
    }
}
