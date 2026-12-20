package com.whattocook.admin;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.user;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.whattocook.AbstractPostgresIT;
import java.lang.reflect.Proxy;
import java.sql.Connection;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Consumer;
import javax.sql.DataSource;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.BeansException;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.config.BeanDefinition;
import org.springframework.beans.factory.config.BeanPostProcessor;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.context.annotation.Role;
import org.springframework.http.HttpHeaders;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;

@AutoConfigureMockMvc
@Import(AdminDashboardControllerIT.SqlHookConfig.class)
class AdminDashboardControllerIT extends AbstractPostgresIT {

    static final class SqlHook {
        private final AtomicReference<Consumer<String>> onPrepare = new AtomicReference<>();

        void setOnPrepare(Consumer<String> hook) {
            onPrepare.set(hook);
        }

        void clear() {
            onPrepare.set(null);
        }

        void beforePrepare(String sql) {
            Consumer<String> hook = onPrepare.get();
            if (hook != null && sql != null) {
                hook.accept(sql);
            }
        }
    }

    @TestConfiguration
    static class SqlHookConfig {
        @Bean
        @Role(BeanDefinition.ROLE_INFRASTRUCTURE)
        static SqlHook dashboardSqlHook() {
            return new SqlHook();
        }

        @Bean
        static BeanPostProcessor dashboardDataSourcePostProcessor(SqlHook dashboardSqlHook) {
            return new BeanPostProcessor() {
                @Override
                public Object postProcessAfterInitialization(Object bean, String beanName) throws BeansException {
                    if (!(bean instanceof DataSource delegate)) {
                        return bean;
                    }
                    return Proxy.newProxyInstance(
                            DataSource.class.getClassLoader(),
                            new Class<?>[] {DataSource.class},
                            (proxy, method, args) -> {
                                Object result = method.invoke(delegate, args);
                                if ("getConnection".equals(method.getName()) && result instanceof Connection conn) {
                                    return wrapConnection(conn, dashboardSqlHook);
                                }
                                return result;
                            });
                }

                private static Connection wrapConnection(Connection conn, SqlHook hook) {
                    return (Connection) Proxy.newProxyInstance(
                            Connection.class.getClassLoader(),
                            new Class<?>[] {Connection.class},
                            (proxy, method, args) -> {
                                if (("prepareStatement".equals(method.getName())
                                                || "prepareCall".equals(method.getName()))
                                        && args != null
                                        && args.length > 0
                                        && args[0] instanceof String sql) {
                                    hook.beforePrepare(sql);
                                }
                                return method.invoke(conn, args);
                            });
                }
            };
        }
    }

    @Autowired
    private MockMvc mvc;

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private ObjectMapper objectMapper;

    @Autowired
    private SqlHook sqlHook;

    @BeforeEach
    void resetDb() {
        sqlHook.clear();
        cleanDatabase();
    }

    @AfterEach
    void tearDown() {
        sqlHook.clear();
        cleanDatabase();
    }

    private void cleanDatabase() {
        jdbc.update("DELETE FROM recipe_step");
        jdbc.update("DELETE FROM recipe_ingredient");
        jdbc.update("DELETE FROM recipe");
        jdbc.update("DELETE FROM ingredient_alias");
        jdbc.update("DELETE FROM ingredient");
        jdbc.update("DELETE FROM unit");
        jdbc.update("DELETE FROM cuisine");
        jdbc.update("DELETE FROM audit_log");
    }

    private void seedKnownFixture() {
        jdbc.update("INSERT INTO cuisine (id, name_vi, name_en, version) VALUES ('viet', 'Việt Nam', 'Vietnamese', 0)");
        jdbc.update("INSERT INTO cuisine (id, name_vi, name_en, version) VALUES ('asian', 'Châu Á', 'Asian', 0)");
        jdbc.update("INSERT INTO unit (id, name_vi, name_en, version) VALUES ('piece', 'quả', 'piece', 0)");
        jdbc.update("INSERT INTO unit (id, name_vi, name_en, version) VALUES ('gram', 'gam', 'gram', 0)");
        jdbc.update("INSERT INTO unit (id, name_vi, name_en, version) VALUES ('ml', 'ml', 'ml', 0)");
        jdbc.update("INSERT INTO ingredient (id, name_vi, name_en, default_available, version) VALUES ('egg', 'Trứng', 'Egg', false, 0)");
        jdbc.update("INSERT INTO ingredient (id, name_vi, name_en, default_available, version) VALUES ('tomato', 'Cà chua', 'Tomato', false, 0)");
        jdbc.update("INSERT INTO ingredient (id, name_vi, name_en, default_available, version) VALUES ('salt', 'Muối', 'Salt', true, 0)");
        jdbc.update("INSERT INTO ingredient (id, name_vi, name_en, default_available, version) VALUES ('sugar', 'Đường', 'Sugar', true, 0)");

        // 11 recipes across all 5 statuses: 2 draft, 3 pending_review, 4 approved, 1 rejected, 1 withdrawn
        insertRecipe("r-approved-1", "Món duyệt 1", "approved", "viet", "2026-12-20T16:59:59Z");
        insertRecipe("r-approved-2", "Món duyệt 2", "approved", "viet", "2026-12-20T17:00:00Z");
        insertRecipe("r-approved-3", "Món duyệt 3", "approved", "asian", "2026-12-19T10:00:00Z");
        insertRecipe("r-approved-4", "Món duyệt 4", "approved", "asian", "2026-12-18T10:00:00Z");
        insertRecipe("r-pending-1", "Món chờ 1", "pending_review", "viet", "2026-12-20T18:00:00Z");
        insertRecipe("r-pending-2", "Món chờ 2", "pending_review", "viet", "2026-12-20T17:30:00Z");
        insertRecipe("r-pending-3", "Món chờ 3", "pending_review", "asian", "2026-12-17T08:00:00Z");
        insertRecipe("r-draft-1", "Món nháp 1", "draft", "viet", "2026-12-20T19:00:00Z");
        insertRecipe("r-draft-2", "Món nháp 2", "draft", "asian", "2026-12-16T08:00:00Z");
        insertRecipe("r-rejected-1", "Món từ chối 1", "rejected", "viet", "2026-12-20T18:30:00Z");
        insertRecipe("r-withdrawn-1", "Món rút 1", "withdrawn", "asian", "2026-12-15T08:00:00Z");
    }

    private void insertRecipe(String id, String title, String status, String cuisineId, String updatedAtIso) {
        jdbc.update(
                """
                INSERT INTO recipe (id, title, language, cuisine_id, servings, status, review_notes, version, updated_at)
                VALUES (?, ?, 'vi', ?, 2, ?, 'Ghi chú nội bộ nhạy cảm', 0, ?)
                """,
                id,
                title,
                cuisineId,
                status,
                Timestamp.from(Instant.parse(updatedAtIso)));
        jdbc.update(
                """
                INSERT INTO recipe_ingredient (recipe_id, ingredient_id, amount_text, unit_id, role, optional, position)
                VALUES (?, 'egg', '2', 'piece', 'main', false, 0)
                """,
                id);
        jdbc.update(
                "INSERT INTO recipe_step (recipe_id, position, content) VALUES (?, 0, 'Nấu chín.')",
                id);
    }

    @Test
    void enforcesAdminRoleAuth401403AndMethodAllowlist() throws Exception {
        mvc.perform(get("/api/admin/dashboard"))
                .andExpect(status().isUnauthorized())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.code").value("UNAUTHORIZED"));

        mvc.perform(get("/api/admin/dashboard").with(user("member").roles("USER")))
                .andExpect(status().isForbidden())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.code").value("FORBIDDEN"));

        mvc.perform(post("/api/admin/dashboard")
                        .with(user("admin").roles("ADMIN"))
                        .with(csrf()))
                .andExpect(status().isMethodNotAllowed());
    }

    @Test
    void returnsExactPostgresCountsBoundedRecentEditsFreshOnReloadAndNoPublicLeak() throws Exception {
        seedKnownFixture();

        MvcResult firstResult = mvc.perform(get("/api/admin/dashboard").with(user("admin").roles("ADMIN")))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.timezone").value("Asia/Ho_Chi_Minh"))
                .andExpect(jsonPath("$.recipes.status").value("ok"))
                .andExpect(jsonPath("$.recipes.data.draft").value(2))
                .andExpect(jsonPath("$.recipes.data.pendingReview").value(3))
                .andExpect(jsonPath("$.recipes.data.approved").value(4))
                .andExpect(jsonPath("$.recipes.data.rejected").value(1))
                .andExpect(jsonPath("$.recipes.data.withdrawn").value(1))
                .andExpect(jsonPath("$.recipes.data.total").value(11))
                .andExpect(jsonPath("$.recipes.data.pendingCount").value(3))
                .andExpect(jsonPath("$.catalog.status").value("ok"))
                .andExpect(jsonPath("$.catalog.data.ingredients").value(4))
                .andExpect(jsonPath("$.catalog.data.units").value(3))
                .andExpect(jsonPath("$.catalog.data.cuisines").value(2))
                .andExpect(jsonPath("$.recentEdits.status").value("ok"))
                .andExpect(jsonPath("$.recentEdits.data.length()").value(5))
                .andExpect(jsonPath("$.recentEdits.data[0].id").value("r-draft-1"))
                .andExpect(jsonPath("$.recentEdits.data[1].id").value("r-rejected-1"))
                .andExpect(jsonPath("$.recentEdits.data[2].id").value("r-pending-1"))
                .andExpect(jsonPath("$.recentEdits.data[3].id").value("r-pending-2"))
                .andExpect(jsonPath("$.recentEdits.data[4].id").value("r-approved-2"))
                .andExpect(jsonPath("$.views.status").value("unavailable"))
                .andReturn();

        JsonNode root = objectMapper.readTree(firstResult.getResponse().getContentAsString());
        assertThat(Instant.parse(root.get("generatedAt").asText())).isNotNull();
        assertThat(firstResult.getResponse().getContentAsString())
                .doesNotContain("Ghi chú nội bộ nhạy cảm", "reviewNotes");

        // Fresh read after DB mutation (no stale cache)
        insertRecipe("r-draft-newest", "Món nháp mới nhất", "draft", "viet", "2026-12-20T20:00:00Z");
        mvc.perform(get("/api/admin/dashboard").with(user("admin").roles("ADMIN")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.recipes.data.draft").value(3))
                .andExpect(jsonPath("$.recipes.data.total").value(12))
                .andExpect(jsonPath("$.recentEdits.data[0].id").value("r-draft-newest"));

        // Verify public endpoints do not leak non-approved recipes from the same fixture
        MvcResult publicIds = mvc.perform(get("/api/public/recipes/ids"))
                .andExpect(status().isOk())
                .andReturn();
        assertThat(publicIds.getResponse().getContentAsString())
                .contains("r-approved-1", "r-approved-4")
                .doesNotContain("r-draft-1", "r-pending-1", "r-rejected-1", "r-withdrawn-1");
    }

    @Test
    void isolatesRealPostgresBlockFailuresWithoutPoisoningSubsequentQueries() throws Exception {
        seedKnownFixture();

        // 1. Recipe counts SQL fails -> recipes=error (no fake 0), catalog & recentEdits succeed in fresh txs
        sqlHook.setOnPrepare(sql -> {
            if (sql.contains("GROUP BY r.status")) {
                throw new RuntimeException(new SQLException("simulated recipe counts SQL failure"));
            }
        });
        mvc.perform(get("/api/admin/dashboard").with(user("admin").roles("ADMIN")))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.recipes.status").value("error"))
                .andExpect(jsonPath("$.recipes.data").doesNotExist())
                .andExpect(jsonPath("$.catalog.status").value("ok"))
                .andExpect(jsonPath("$.catalog.data.ingredients").value(4))
                .andExpect(jsonPath("$.catalog.data.units").value(3))
                .andExpect(jsonPath("$.catalog.data.cuisines").value(2))
                .andExpect(jsonPath("$.recentEdits.status").value("ok"))
                .andExpect(jsonPath("$.recentEdits.data.length()").value(5))
                .andExpect(jsonPath("$.views.status").value("unavailable"));

        // 2. Catalog counts SQL fails -> catalog=error, recipes & recentEdits succeed
        sqlHook.setOnPrepare(sql -> {
            if (sql.contains("FROM ingredient")) {
                throw new RuntimeException(new SQLException("simulated catalog counts SQL failure"));
            }
        });
        mvc.perform(get("/api/admin/dashboard").with(user("admin").roles("ADMIN")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.recipes.status").value("ok"))
                .andExpect(jsonPath("$.recipes.data.pendingCount").value(3))
                .andExpect(jsonPath("$.catalog.status").value("error"))
                .andExpect(jsonPath("$.catalog.data").doesNotExist())
                .andExpect(jsonPath("$.recentEdits.status").value("ok"))
                .andExpect(jsonPath("$.recentEdits.data.length()").value(5));

        // 3. Recent edits SQL fails -> recentEdits=error, recipes & catalog succeed
        sqlHook.setOnPrepare(sql -> {
            if (sql.contains("ORDER BY r.updated_at DESC")) {
                throw new RuntimeException(new SQLException("simulated recent edits SQL failure"));
            }
        });
        mvc.perform(get("/api/admin/dashboard").with(user("admin").roles("ADMIN")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.recipes.status").value("ok"))
                .andExpect(jsonPath("$.recipes.data.total").value(11))
                .andExpect(jsonPath("$.catalog.status").value("ok"))
                .andExpect(jsonPath("$.catalog.data.cuisines").value(2))
                .andExpect(jsonPath("$.recentEdits.status").value("error"))
                .andExpect(jsonPath("$.recentEdits.data").doesNotExist());
    }
}
