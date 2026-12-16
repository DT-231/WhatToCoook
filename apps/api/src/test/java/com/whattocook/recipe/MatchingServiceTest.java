package com.whattocook.recipe;

import static org.assertj.core.api.Assertions.assertThat;

import com.whattocook.recipe.MatchingService.Candidate;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import org.junit.jupiter.api.Test;

class MatchingServiceTest {

    private static RecipeIngredient main(String id) { return RecipeIngredient.of(id, true, false); }
    private static RecipeIngredient sec(String id) { return RecipeIngredient.of(id, false, false); }

    @Test
    void groupThresholds() {
        int[] totals = {0, 1, 2, 3, 5, 6};
        int[] groups = {0, 1, 1, 2, 2, 3};
        for (int i = 0; i < totals.length; i++) {
            assertThat(MatchingService.groupOf(totals[i])).as("missing=" + totals[i]).isEqualTo(groups[i]);
        }
    }

    @Test
    void missingMainBreaksTieWithinGroupAndGroupsOrderFirst() {
        // Bếp có sẵn a, b. A thiếu 1 phụ; B thiếu 1 chính; C thiếu 3 phụ.
        Candidate a = new Candidate("A", List.of(main("a"), sec("x")));
        Candidate b = new Candidate("B", List.of(main("a"), main("y")));
        Candidate c = new Candidate("C", List.of(main("a"), sec("p"), sec("q"), sec("r")));
        var ranked = MatchingService.rank(List.of(c, b, a), Set.of("a", "b"), 10);
        assertThat(ranked).extracting(MatchingService.Match::recipeId).containsExactly("A", "B", "C");
        assertThat(ranked).extracting(MatchingService.Match::group).containsExactly(1, 1, 2);
    }

    @Test
    void optionalIsNotMissingAndDuplicatesCountOnce() {
        var rows = new ArrayList<RecipeIngredient>();
        rows.add(RecipeIngredient.of("z", false, true));
        rows.add(sec("x"));
        rows.add(sec("x"));
        var m = MatchingService.rank(List.of(new Candidate("R", rows)), Set.of(), 10).get(0);
        assertThat(m.missingTotal()).isEqualTo(1);
    }

    @Test
    void limitIsApplied() {
        var cs = List.of(new Candidate("1", List.of()), new Candidate("2", List.of()));
        assertThat(MatchingService.rank(cs, Set.of(), 1)).hasSize(1);
    }
}
