package com.whattocook.post;

import com.whattocook.AbstractPostgresIT;
import java.util.*;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import static org.assertj.core.api.Assertions.assertThat;

/** Captures committed fixture IDs because HTTP and concurrent writers cannot use test rollback. */
abstract class CommunityFixtureIT extends AbstractPostgresIT {
    @Autowired JdbcTemplate fixtureDb;
    private final Map<String, List<Map<String, Object>>> before = new LinkedHashMap<>();
    private static final List<String> OWNED = List.of(
        "content_report", "audit_log", "post", "recipe", "member_account",
        "member_rate_limit_event", "ingredient", "cuisine");
    private static final List<String> CHECKED = List.of(
        "content_report", "audit_log", "post", "recipe", "member_account",
        "member_rate_limit_event", "ingredient", "cuisine", "unit", "ingredient_alias",
        "recipe_ingredient", "recipe_step", "post_comment", "post_reaction",
        "member_follow", "member_action_token", "recipe_view_daily", "recipe_view_dedupe");

    @BeforeEach void captureFixtureBaseline() {
        for (String table : CHECKED)
            before.put(table, fixtureDb.queryForList("SELECT * FROM " + table));
    }

    @AfterEach void removeFixturesAndVerifyBaseline() {
        // shortcut: ID differences identify owned rows in sequential ITs; use explicit ownership before enabling parallel ITs.
        for (String table : OWNED) {
            var originalIds = before.get(table).stream().map(row -> row.get("id")).toList();
            for (Object id : fixtureDb.queryForList("SELECT id FROM " + table, Object.class))
                if (!originalIds.contains(id))
                    fixtureDb.update("DELETE FROM " + table + " WHERE id=?", id);
        }
        for (String table : CHECKED)
            assertThat(fixtureDb.queryForList("SELECT * FROM " + table))
                .as("fixture cleanup restores %s", table)
                .containsExactlyInAnyOrderElementsOf(before.get(table));
    }
}
