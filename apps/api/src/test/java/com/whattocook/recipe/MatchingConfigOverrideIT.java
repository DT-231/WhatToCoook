package com.whattocook.recipe;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.whattocook.AbstractPostgresIT;
import jakarta.persistence.EntityManager;
import jakarta.persistence.PersistenceContext;
import java.sql.Connection;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.concurrent.TimeUnit;
import javax.sql.DataSource;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.core.NestedExceptionUtils;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.web.servlet.MockMvc;

@AutoConfigureMockMvc
@TestPropertySource(
        properties = {
            "whattocook.matching.max-selected-ingredients=3",
            "whattocook.matching.max-results=2",
            "whattocook.matching.max-query-length=4",
            "whattocook.matching.optional-counts-as-missing=true",
            "spring.jpa.properties.jakarta.persistence.query.timeout=1000"
        })
class MatchingConfigOverrideIT extends AbstractPostgresIT {

    @Autowired MockMvc mvc;
    @Autowired JdbcTemplate jdbc;
    @Autowired DataSource dataSource;
    @PersistenceContext EntityManager entityManager;

    @BeforeEach
    void resetBefore() {
        cleanAllTables();
    }

    @AfterEach
    void resetAfter() {
        cleanAllTables();
    }

    private void cleanAllTables() {
        jdbc.execute(
                "TRUNCATE TABLE audit_log, recipe_step, recipe_ingredient, recipe, ingredient_alias, ingredient, unit, cuisine RESTART IDENTITY CASCADE");
    }

    @Test
    void respectsOverriddenMaxSelectedIngredientsMaxResultsAndOptionalCountsAsMissing() throws Exception {
        jdbc.update("INSERT INTO cuisine (id, name_vi, name_en) VALUES ('vietnamese', 'Việt', 'Vietnamese')");
        jdbc.update(
                """
                INSERT INTO ingredient (id, name_vi, name_en, default_available) VALUES
                    ('egg', 'Trứng', 'Egg', FALSE),
                    ('tomato', 'Cà chua', 'Tomato', FALSE),
                    ('salt', 'Muối', 'Salt', TRUE),
                    ('coriander', 'Ngò rí', 'Coriander', FALSE)
                """);
        jdbc.update(
                """
                INSERT INTO recipe (id, title, language, cuisine_id, servings, status) VALUES
                    ('r-opt', 'Món có ngò optional', 'vi', 'vietnamese', 2, 'approved'),
                    ('r-2', 'Món số 2', 'vi', 'vietnamese', 2, 'approved'),
                    ('r-3', 'Món số 3', 'vi', 'vietnamese', 2, 'approved')
                """);
        jdbc.update(
                """
                INSERT INTO recipe_ingredient (recipe_id, position, ingredient_id, amount_text, unit_id, role, optional) VALUES
                    ('r-opt', 1, 'egg', '2', NULL, 'main', FALSE),
                    ('r-opt', 2, 'coriander', '1', NULL, 'secondary', TRUE),
                    ('r-2', 1, 'egg', '1', NULL, 'main', FALSE),
                    ('r-3', 1, 'egg', '1', NULL, 'main', FALSE)
                """);

        // 1. max-selected-ingredients=3 -> 3 ID hợp lệ, 4 ID trả 400 VALIDATION_FAILED
        // 2. max-results=2 -> không truyền limit chỉ trả 2 món (r-2, r-3 ở group 0); r-opt bị tính thiếu coriander (optional-counts-as-missing=true)
        mvc.perform(post("/api/public/recipes/match")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"available\":[\"egg\",\"tomato\",\"salt\"]}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.results.length()").value(2))
                .andExpect(jsonPath("$.results[0].id").value("r-2"))
                .andExpect(jsonPath("$.results[1].id").value("r-3"));

        // Kiểm trực tiếp r-opt khi optional-counts-as-missing=true: coriander bị tính vào missingSecondary (missingTotal=1, group=1)
        jdbc.update("DELETE FROM recipe WHERE id IN ('r-2', 'r-3')");
        mvc.perform(post("/api/public/recipes/match")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"available\":[\"egg\"]}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.results.length()").value(1))
                .andExpect(jsonPath("$.results[0].id").value("r-opt"))
                .andExpect(jsonPath("$.results[0].group").value(1))
                .andExpect(jsonPath("$.results[0].groupLabel").value("1-2"))
                .andExpect(jsonPath("$.results[0].missingTotal").value(1))
                .andExpect(jsonPath("$.results[0].missingSecondary[0].id").value("coriander"));

        // 4 ID (> 3) -> 400 VALIDATION_FAILED
        mvc.perform(post("/api/public/recipes/match")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"available\":[\"egg\",\"tomato\",\"salt\",\"coriander\"]}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"))
                .andExpect(jsonPath("$.errors[0].field").value("available"))
                .andExpect(jsonPath("$.errors[0].code").value("LIMIT_EXCEEDED"));

        // limit=3 (> max-results=2) -> 400 VALIDATION_FAILED
        mvc.perform(post("/api/public/recipes/match")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"available\":[\"egg\"],\"limit\":3}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"))
                .andExpect(jsonPath("$.errors[0].field").value("limit"))
                .andExpect(jsonPath("$.errors[0].code").value("LIMIT_EXCEEDED"));

        // max-query-length=4 code points: 4 code points -> 200 OK; 5 code points -> 400 VALIDATION_FAILED (q: TOO_LONG)
        mvc.perform(post("/api/public/recipes/match")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"q\":\"ngò!\"}"))
                .andExpect(status().isOk());

        mvc.perform(post("/api/public/recipes/match")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"q\":\"12345\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"))
                .andExpect(jsonPath("$.errors[0].field").value("q"))
                .andExpect(jsonPath("$.errors[0].code").value("TOO_LONG"));
    }

    @Test
    @Timeout(8)
    void configuredJpaQueryTimeoutCancelsDeliberatelySlowSql() throws Exception {
        long slowStart = System.nanoTime();
        assertThatThrownBy(() -> entityManager.createNativeQuery("SELECT pg_sleep(5)").getSingleResult())
                .satisfies(ex -> {
                    Throwable root = NestedExceptionUtils.getMostSpecificCause(ex);
                    assertThat(root).isInstanceOf(SQLException.class);
                    assertThat(((SQLException) root).getSQLState()).isEqualTo("57014");
                });
        long slowElapsedMs = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - slowStart);
        assertThat(slowElapsedMs).isBetween(800L, 3_500L);

        try (Connection lockConn = dataSource.getConnection();
                Statement stmt = lockConn.createStatement()) {
            lockConn.setAutoCommit(false);
            try {
                stmt.execute("LOCK TABLE recipe IN ACCESS EXCLUSIVE MODE");
                long endpointStart = System.nanoTime();
                mvc.perform(post("/api/public/recipes/match")
                                .contentType(MediaType.APPLICATION_JSON)
                                .content("{\"available\":[]}"))
                        .andExpect(status().isInternalServerError())
                        .andExpect(jsonPath("$.code").value("INTERNAL_ERROR"))
                        .andExpect(jsonPath("$.trace").doesNotExist());
                long endpointElapsedMs = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - endpointStart);
                assertThat(endpointElapsedMs).isBetween(800L, 3_500L);
            } finally {
                lockConn.rollback();
            }
        }
    }
}
