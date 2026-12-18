package com.whattocook.recipe;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.whattocook.AbstractPostgresIT;
import jakarta.persistence.EntityManagerFactory;
import java.lang.reflect.Proxy;
import java.sql.Connection;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;
import javax.sql.DataSource;
import org.hibernate.SessionFactory;
import org.hibernate.stat.Statistics;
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
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;

@AutoConfigureMockMvc
@Import(MatchingControllerIT.SqlCountConfig.class)
class MatchingControllerIT extends AbstractPostgresIT {

    static final class SqlRecorder {
        private final List<String> statements = new CopyOnWriteArrayList<>();

        void clear() {
            statements.clear();
        }

        void record(String sql) {
            if (sql != null) {
                statements.add(sql.trim());
            }
        }

        List<String> statements() {
            return List.copyOf(statements);
        }
    }

    @TestConfiguration
    static class SqlCountConfig {
        @Bean
        @Role(BeanDefinition.ROLE_INFRASTRUCTURE)
        static SqlRecorder matchingSqlRecorder() {
            return new SqlRecorder();
        }

        @Bean
        static BeanPostProcessor matchingDataSourceSqlCountingPostProcessor(SqlRecorder matchingSqlRecorder) {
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
                                    return wrapConnection(conn, matchingSqlRecorder);
                                }
                                return result;
                            });
                }

                private static Connection wrapConnection(Connection conn, SqlRecorder recorder) {
                    return (Connection) Proxy.newProxyInstance(
                            Connection.class.getClassLoader(),
                            new Class<?>[] {Connection.class},
                            (proxy, method, args) -> {
                                String name = method.getName();
                                if (("prepareStatement".equals(name) || "prepareCall".equals(name))
                                        && args != null
                                        && args.length > 0
                                        && args[0] instanceof String sql) {
                                    recorder.record(sql);
                                }
                                return method.invoke(conn, args);
                            });
                }
            };
        }
    }

    @Autowired MockMvc mvc;
    @Autowired JdbcTemplate jdbc;
    @Autowired ObjectMapper objectMapper;
    @Autowired SqlRecorder sqlRecorder;
    @Autowired EntityManagerFactory emf;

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

    private void seedBaseCatalog() {
        jdbc.update(
                """
                INSERT INTO cuisine (id, name_vi, name_en) VALUES
                    ('vietnamese', 'Việt', 'Vietnamese'),
                    ('korean', 'Hàn', 'Korean'),
                    ('european', 'Âu', 'European')
                """);
        jdbc.update("INSERT INTO unit (id, name_vi, name_en) VALUES ('piece', 'quả', 'piece'), ('tbsp', 'muỗng canh', 'tbsp')");
        jdbc.update(
                """
                INSERT INTO ingredient (id, name_vi, name_en, default_available) VALUES
                    ('salt', 'Muối', 'Salt', TRUE),
                    ('sugar', 'Đường', 'Sugar', TRUE),
                    ('fish-sauce', 'Nước mắm', 'Fish sauce', TRUE),
                    ('cooking-oil', 'Dầu ăn', 'Cooking oil', TRUE),
                    ('egg', 'Trứng', 'Egg', FALSE),
                    ('tomato', 'Cà chua', 'Tomato', FALSE),
                    ('scallion', 'Hành lá', 'Scallion', FALSE),
                    ('pork', 'Thịt heo', 'Pork', FALSE),
                    ('garlic', 'Tỏi', 'Garlic', FALSE),
                    ('pepper', 'Tiêu', 'Black pepper', FALSE),
                    ('coriander', 'Ngò rí', 'Coriander', FALSE),
                    ('secret-ing', 'Nguyên liệu mật', 'Secret ingredient', FALSE)
                """);
    }

    @Test
    void ranksApprovedRecipesMapsLocalizedNamesFishSauceToggleAndExcludesDraftAndWithdrawn() throws Exception {
        seedBaseCatalog();

        // Approved recipes:
        // 1. r-ready: đủ nguyên liệu (group 0, optional coriander không tính thiếu)
        // 2. r-fish-sauce: cần fish-sauce + egg + tomato (đủ khi có fish-sauce; bỏ fish-sauce -> thiếu 1 phụ, group 1)
        // 3. z-tie / a-tie: cùng group 1 (thiếu 1 chính pork), phá hòa bằng title lowercase ("bún thịt" < "Cơm thịt")
        // 4. r-1-sec: thiếu 1 phụ scallion (group 1, đứng trước món thiếu 1 chính theo ví dụ A/B/C)
        // 5. r-3-sec: thiếu 3 phụ scallion, garlic, pepper + dòng lặp garlic (group 2, "3-5")
        // Draft & Withdrawn recipes (SEC-43): đủ 0 thiếu nhưng không bao giờ được lọt ra response
        jdbc.update(
                """
                INSERT INTO recipe (id, title, language, cuisine_id, servings, status, source_title, source_url, review_notes)
                VALUES
                    ('r-ready', 'Trứng chiên', 'vi', 'vietnamese', 2, 'approved', 'Nguồn 1', 'https://example.com/1', NULL),
                    ('r-fish-sauce', 'Trứng xào cà chua', 'vi', 'vietnamese', 2, 'approved', 'Nguồn 2', 'https://example.com/2', NULL),
                    ('z-tie', 'bún thịt', 'vi', 'vietnamese', 2, 'approved', 'Nguồn 3', 'https://example.com/3', NULL),
                    ('a-tie', 'Cơm thịt', 'vi', 'vietnamese', 2, 'approved', 'Nguồn 4', 'https://example.com/4', NULL),
                    ('r-1-sec', 'Canh trứng hành', 'vi', 'vietnamese', 2, 'approved', 'Nguồn 5', 'https://example.com/5', NULL),
                    ('r-3-sec', 'Canh cà chua cay', 'vi', 'korean', 2, 'approved', 'Nguồn 6', 'https://example.com/6', NULL),
                    ('SECRET-DRAFT-99', 'Món nháp tối mật', 'vi', 'vietnamese', 2, 'draft', 'Nguồn nháp nội bộ', 'https://example.com/draft-secret', 'GHI_CHU_NHAP_NOI_BO'),
                    ('SECRET-WITHDRAWN-88', 'Món đã rút tối mật', 'en', 'korean', 2, 'withdrawn', 'Nguồn rút nội bộ', 'https://example.com/withdrawn-secret', 'GHI_CHU_RUT_NOI_BO')
                """);

        // Cố tình chèn position giảm dần ở r-3-sec để xác nhận thứ tự missingSecondary theo position ASC
        jdbc.update(
                """
                INSERT INTO recipe_ingredient (recipe_id, position, ingredient_id, amount_text, unit_id, role, optional)
                VALUES
                    ('r-ready', 1, 'egg', '2', 'piece', 'main', FALSE),
                    ('r-ready', 2, 'salt', '1', NULL, 'secondary', FALSE),
                    ('r-ready', 3, 'coriander', '1', NULL, 'secondary', TRUE),
                    ('r-fish-sauce', 1, 'egg', '2', 'piece', 'main', FALSE),
                    ('r-fish-sauce', 2, 'tomato', '2', 'piece', 'main', FALSE),
                    ('r-fish-sauce', 3, 'fish-sauce', '1', 'tbsp', 'secondary', FALSE),
                    ('z-tie', 1, 'pork', '200g', NULL, 'main', FALSE),
                    ('a-tie', 1, 'pork', '200g', NULL, 'main', FALSE),
                    ('r-1-sec', 1, 'egg', '2', 'piece', 'main', FALSE),
                    ('r-1-sec', 2, 'scallion', '2', NULL, 'secondary', FALSE),
                    ('r-3-sec', 4, 'pepper', '1', NULL, 'secondary', FALSE),
                    ('r-3-sec', 2, 'garlic', '2', NULL, 'secondary', FALSE),
                    ('r-3-sec', 3, 'garlic', '1', NULL, 'secondary', FALSE),
                    ('r-3-sec', 1, 'scallion', '1', NULL, 'secondary', FALSE),
                    ('r-3-sec', 0, 'tomato', '2', 'piece', 'main', FALSE),
                    ('SECRET-DRAFT-99', 1, 'egg', '1', 'piece', 'main', FALSE),
                    ('SECRET-WITHDRAWN-88', 1, 'egg', '1', 'piece', 'main', FALSE),
                    ('SECRET-WITHDRAWN-88', 2, 'secret-ing', '1', NULL, 'main', FALSE)
                """);
        jdbc.update("INSERT INTO recipe_step (recipe_id, position, content) VALUES ('r-ready', 0, 'Bước nấu nội bộ chi tiết')");
        jdbc.update(
                "INSERT INTO audit_log (actor, action, target_type, target_id, detail) VALUES ('po@example.com', 'APPROVE', 'recipe', 'SECRET-DRAFT-99', 'AUDIT_NOI_BO')");

        String withFishSauceReq = """
                { "available": ["egg", "tomato", "salt", "sugar", "fish-sauce", "cooking-oil"] }
                """;
        String body1 = mvc.perform(post("/api/public/recipes/match")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(withFishSauceReq))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.quantityNotice").value(true))
                .andExpect(jsonPath("$.ignoredIds").isEmpty())
                .andExpect(jsonPath("$.results.length()").value(6))
                // Group 0: "Trứng chiên" < "Trứng xào cà chua" theo lowercase
                .andExpect(jsonPath("$.results[0].id").value("r-ready"))
                .andExpect(jsonPath("$.results[0].group").value(0))
                .andExpect(jsonPath("$.results[0].groupLabel").value("0"))
                .andExpect(jsonPath("$.results[0].missingTotal").value(0))
                .andExpect(jsonPath("$.results[1].id").value("r-fish-sauce"))
                .andExpect(jsonPath("$.results[1].group").value(0))
                .andExpect(jsonPath("$.results[1].missingTotal").value(0))
                // Group 1: thiếu 1 phụ (r-1-sec) đứng trước thiếu 1 chính (z-tie rồi a-tie theo title lowercase)
                .andExpect(jsonPath("$.results[2].id").value("r-1-sec"))
                .andExpect(jsonPath("$.results[2].group").value(1))
                .andExpect(jsonPath("$.results[2].groupLabel").value("1-2"))
                .andExpect(jsonPath("$.results[2].missingSecondary[0].id").value("scallion"))
                .andExpect(jsonPath("$.results[2].missingSecondary[0].name.vi").value("Hành lá"))
                .andExpect(jsonPath("$.results[2].missingSecondary[0].name.en").value("Scallion"))
                .andExpect(jsonPath("$.results[3].id").value("z-tie"))
                .andExpect(jsonPath("$.results[3].missingMain[0].id").value("pork"))
                .andExpect(jsonPath("$.results[3].missingMain[0].name.vi").value("Thịt heo"))
                .andExpect(jsonPath("$.results[3].missingMain[0].name.en").value("Pork"))
                .andExpect(jsonPath("$.results[4].id").value("a-tie"))
                // Group 2 ("3-5"): dòng lặp garlic tính 1 lần, giữ thứ tự position ASC: scallion, garlic, pepper
                .andExpect(jsonPath("$.results[5].id").value("r-3-sec"))
                .andExpect(jsonPath("$.results[5].group").value(2))
                .andExpect(jsonPath("$.results[5].groupLabel").value("3-5"))
                .andExpect(jsonPath("$.results[5].missingTotal").value(3))
                .andExpect(jsonPath("$.results[5].cuisine.id").value("korean"))
                .andExpect(jsonPath("$.results[5].cuisine.name.vi").value("Hàn"))
                .andExpect(jsonPath("$.results[5].cuisine.name.en").value("Korean"))
                .andExpect(jsonPath("$.results[5].missingSecondary[0].id").value("scallion"))
                .andExpect(jsonPath("$.results[5].missingSecondary[1].id").value("garlic"))
                .andExpect(jsonPath("$.results[5].missingSecondary[2].id").value("pepper"))
                .andReturn()
                .getResponse()
                .getContentAsString();

        // SEC-43: tuyệt đối không lộ món draft/withdrawn hay các trường nội bộ
        assertThat(body1)
                .doesNotContain(
                        "SECRET-DRAFT-99",
                        "SECRET-WITHDRAWN-88",
                        "Món nháp tối mật",
                        "Món đã rút tối mật",
                        "GHI_CHU_NHAP_NOI_BO",
                        "GHI_CHU_RUT_NOI_BO",
                        "draft-secret",
                        "withdrawn-secret",
                        "secret-ing",
                        "Nguyên liệu mật",
                        "AUDIT_NOI_BO",
                        "po@example.com",
                        "Bước nấu nội bộ chi tiết");

        JsonNode root = objectMapper.readTree(body1);
        assertThat(fieldNames(root)).containsExactlyInAnyOrder("results", "ignoredIds", "quantityNotice");
        JsonNode firstItem = root.get("results").get(2);
        assertThat(fieldNames(firstItem))
                .containsExactlyInAnyOrder(
                        "id",
                        "title",
                        "language",
                        "cuisine",
                        "group",
                        "groupLabel",
                        "missingMain",
                        "missingSecondary",
                        "missingTotal");
        assertThat(fieldNames(firstItem.get("cuisine"))).containsExactlyInAnyOrder("id", "name");
        assertThat(fieldNames(firstItem.get("cuisine").get("name"))).containsExactlyInAnyOrder("vi", "en");
        assertThat(fieldNames(firstItem.get("missingSecondary").get(0))).containsExactlyInAnyOrder("id", "name");

        // Gọi lặp cho đúng cùng response ổn định
        String bodyRepeat = mvc.perform(post("/api/public/recipes/match")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(withFishSauceReq))
                .andExpect(status().isOk())
                .andReturn()
                .getResponse()
                .getContentAsString();
        assertThat(bodyRepeat).isEqualTo(body1);

        // Bỏ fish-sauce khỏi available -> r-fish-sauce tăng 1 thiếu (sang group 1, kèm Nước mắm / Fish sauce)
        String withoutFishSauceReq = """
                { "available": ["egg", "tomato", "salt", "sugar", "cooking-oil"] }
                """;
        mvc.perform(post("/api/public/recipes/match")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(withoutFishSauceReq))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.results[0].id").value("r-ready"))
                .andExpect(jsonPath("$.results[0].missingTotal").value(0))
                // Trong group 1 (thiếu 1 phụ): "Canh trứng hành" đứng trước "Trứng xào cà chua"
                .andExpect(jsonPath("$.results[1].id").value("r-1-sec"))
                .andExpect(jsonPath("$.results[2].id").value("r-fish-sauce"))
                .andExpect(jsonPath("$.results[2].group").value(1))
                .andExpect(jsonPath("$.results[2].groupLabel").value("1-2"))
                .andExpect(jsonPath("$.results[2].missingTotal").value(1))
                .andExpect(jsonPath("$.results[2].missingSecondary[0].id").value("fish-sauce"))
                .andExpect(jsonPath("$.results[2].missingSecondary[0].name.vi").value("Nước mắm"))
                .andExpect(jsonPath("$.results[2].missingSecondary[0].name.en").value("Fish sauce"));

        // available rỗng [] hoặc truyền tường minh cuisineId: null, limit: null + ID hợp lệ lặp lại vẫn hoạt động chuẩn
        mvc.perform(post("/api/public/recipes/match")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"available\":[]}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.results.length()").value(6))
                .andExpect(jsonPath("$.ignoredIds").isEmpty())
                .andExpect(jsonPath("$.quantityNotice").value(true));

        mvc.perform(post("/api/public/recipes/match")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"available\":[\"egg\",\"egg\",\"salt\"],\"cuisineId\":null,\"limit\":null}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.results[0].id").value("r-ready"))
                .andExpect(jsonPath("$.ignoredIds").isEmpty());
    }

    @Test
    void filtersByCuisineBeforeRankingReturnsEmptyForCuisineWithoutApprovedRecipesAndRejectsUnknownCuisine()
            throws Exception {
        seedBaseCatalog();

        // Món Việt thiếu 1 chính; món Hàn thiếu 0; nhóm Âu chỉ có món draft/withdrawn (0 món approved).
        jdbc.update(
                """
                INSERT INTO recipe (id, title, language, cuisine_id, servings, status)
                VALUES
                    ('vn-dish', 'Thịt luộc', 'vi', 'vietnamese', 2, 'approved'),
                    ('kr-ready', 'Trứng hấp Hàn', 'vi', 'korean', 2, 'approved'),
                    ('eu-draft', 'Soup nháp Âu', 'en', 'european', 2, 'draft'),
                    ('eu-withdrawn', 'Soup rút Âu', 'en', 'european', 2, 'withdrawn')
                """);
        jdbc.update(
                """
                INSERT INTO recipe_ingredient (recipe_id, position, ingredient_id, amount_text, unit_id, role, optional)
                VALUES
                    ('vn-dish', 1, 'pork', '300g', NULL, 'main', FALSE),
                    ('kr-ready', 1, 'egg', '2', 'piece', 'main', FALSE),
                    ('eu-draft', 1, 'egg', '2', 'piece', 'main', FALSE),
                    ('eu-withdrawn', 1, 'egg', '2', 'piece', 'main', FALSE)
                """);

        // BR-17: lọc cuisine TRƯỚC khi xếp hạng và cắt limit=1 (nếu lọc sau limit=1 sẽ mất vn-dish vì kr-ready đứng đầu)
        mvc.perform(post("/api/public/recipes/match")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"available\":[\"egg\"],\"cuisineId\":\"vietnamese\",\"limit\":1}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.results.length()").value(1))
                .andExpect(jsonPath("$.results[0].id").value("vn-dish"))
                .andExpect(jsonPath("$.results[0].cuisine.id").value("vietnamese"));

        // Nhóm ẩm thực tồn tại nhưng không có món approved -> 200 results: [] (vẫn báo ignoredIds và quantityNotice=true)
        mvc.perform(post("/api/public/recipes/match")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"available\":[\"egg\",\"mystery-spice\"],\"cuisineId\":\"european\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.results").isEmpty())
                .andExpect(jsonPath("$.ignoredIds.length()").value(1))
                .andExpect(jsonPath("$.ignoredIds[0]").value("mystery-spice"))
                .andExpect(jsonPath("$.quantityNotice").value(true));

        // cuisineId không tồn tại -> 400 ProblemDetail VALIDATION_FAILED / UNKNOWN_CUISINE
        mvc.perform(post("/api/public/recipes/match")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"available\":[\"egg\"],\"cuisineId\":\"martian\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"))
                .andExpect(jsonPath("$.errors[0].field").value("cuisineId"))
                .andExpect(jsonPath("$.errors[0].code").value("UNKNOWN_CUISINE"))
                .andExpect(jsonPath("$.trace").doesNotExist());
    }

    @Test
    void enforcesDefaultLimitsStrictJsonSecurityAndReportsIgnoredIds() throws Exception {
        assertThat(String.valueOf(emf.getProperties().get("jakarta.persistence.query.timeout")))
                .isEqualTo("5000");
        seedBaseCatalog();
        Statistics stats = emf.unwrap(SessionFactory.class).getStatistics();
        stats.setStatisticsEnabled(true);

        for (int i = 1; i <= 55; i++) {
            String rid = "r-%02d".formatted(i);
            jdbc.update(
                    "INSERT INTO recipe (id, title, language, cuisine_id, servings, status) VALUES (?, ?, 'vi', 'vietnamese', 2, 'approved')",
                    rid,
                    "Món %02d".formatted(i));
            jdbc.update(
                    "INSERT INTO recipe_ingredient (recipe_id, position, ingredient_id, amount_text, unit_id, role, optional) VALUES (?, 1, 'egg', '1', 'piece', 'main', FALSE)",
                    rid);
        }

        // Mặc định max-results = 50 khi không truyền limit và khi limit = 50
        mvc.perform(post("/api/public/recipes/match")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"available\":[\"egg\"]}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.results.length()").value(50));

        mvc.perform(post("/api/public/recipes/match")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"available\":[\"egg\"],\"limit\":50}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.results.length()").value(50));

        // Biên 100 ID (kể cả ID 64 Unicode code points supplementary + ID lạ trùng lặp) -> 200 OK, ignoredIds khử trùng giữ thứ tự
        String sup64 = "\uD83E\uDD5A".repeat(64);
        List<String> hundredIds = new ArrayList<>();
        hundredIds.add("unknown-first");
        hundredIds.add("egg");
        hundredIds.add(sup64);
        hundredIds.add("unknown-first");
        while (hundredIds.size() < 100) {
            hundredIds.add("salt");
        }
        String hundredPayload = objectMapper.writeValueAsString(Map.of("available", hundredIds, "limit", 1));
        mvc.perform(post("/api/public/recipes/match")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(hundredPayload))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.results.length()").value(1))
                .andExpect(jsonPath("$.ignoredIds.length()").value(2))
                .andExpect(jsonPath("$.ignoredIds[0]").value("unknown-first"))
                .andExpect(jsonPath("$.ignoredIds[1]").value(sup64));

        // Mặc định 101 ID -> 400 ProblemDetail VALIDATION_FAILED và 0 SQL query
        List<String> hundredOneIds = new ArrayList<>(Collections.nCopies(101, "egg"));
        String hundredOnePayload = objectMapper.writeValueAsString(Map.of("available", hundredOneIds));
        stats.clear();
        sqlRecorder.clear();
        mvc.perform(post("/api/public/recipes/match")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(hundredOnePayload))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"))
                .andExpect(jsonPath("$.errors[0].field").value("available"))
                .andExpect(jsonPath("$.errors[0].code").value("LIMIT_EXCEEDED"))
                .andExpect(jsonPath("$.trace").doesNotExist());
        assertThat(sqlRecorder.statements()).isEmpty();
        assertThat(stats.getPrepareStatementCount()).isZero();

        // Biên 200 Unicode code points supplementary cho q -> 200 OK
        String query200 = "\uD83C\uDF5C".repeat(200);
        mvc.perform(post("/api/public/recipes/match")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of("q", query200))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.results").isEmpty())
                .andExpect(jsonPath("$.quantityNotice").value(false));

        // Các input sai ràng buộc -> 400 VALIDATION_FAILED, 0 SQL query
        for (String invalidSemanticJson : List.of(
                "{}",
                "{\"available\":null}",
                "{\"q\":null}",
                "{\"q\":\"\"}",
                "{\"q\":\"   \\t\\n \"}",
                "{\"q\":\"" + "p".repeat(201) + "\"}",
                "{\"q\":\"\",\"available\":[\"egg\"]}",
                "{\"q\":\"" + "p".repeat(201) + "\",\"available\":[\"egg\"]}",
                "{\"available\":[\"\"]}",
                "{\"available\":[\"   \"]}",
                "{\"available\":[\"egg\",null]}",
                "{\"available\":[\"" + "a".repeat(65) + "\"]}",
                "{\"available\":[\"egg\"],\"cuisineId\":\"\"}",
                "{\"available\":[\"egg\"],\"cuisineId\":\"   \"}",
                "{\"available\":[\"egg\"],\"cuisineId\":\"" + "c".repeat(65) + "\"}",
                "{\"available\":[\"egg\"],\"limit\":0}",
                "{\"available\":[\"egg\"],\"limit\":-1}",
                "{\"available\":[\"egg\"],\"limit\":51}")) {
            sqlRecorder.clear();
            mvc.perform(post("/api/public/recipes/match")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(invalidSemanticJson))
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"))
                    .andExpect(jsonPath("$.trace").doesNotExist());
            assertThat(sqlRecorder.statements()).as(invalidSemanticJson).isEmpty();
        }

        // Các input sai cú pháp/kiểu JSON nghiêm ngặt -> 400 BAD_REQUEST ProblemDetail, không lộ trace, 0 SQL
        for (String badJson : List.of(
                "",
                "{bad",
                "[]",
                "{\"available\":\"egg\"}",
                "{\"available\":[123]}",
                "{\"available\":[\"egg\"],\"cuisineId\":123}",
                "{\"available\":[\"egg\"],\"cuisineId\":[\"vietnamese\"]}",
                "{\"available\":[\"egg\"],\"limit\":\"10\"}",
                "{\"available\":[\"egg\"],\"limit\":1.5}",
                "{\"available\":[\"egg\"],\"limit\":true}",
                "{\"q\":123}",
                "{\"q\":true}",
                "{\"q\":[\"phở\"]}")) {
            sqlRecorder.clear();
            mvc.perform(post("/api/public/recipes/match")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(badJson))
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.code").value("BAD_REQUEST"))
                    .andExpect(jsonPath("$.trace").doesNotExist());
            assertThat(sqlRecorder.statements()).as(badJson).isEmpty();
        }

        // SEC-20 & SEC-30: chỉ đúng POST /api/public/recipes/match được miễn CSRF; method khác và /api/admin/** bị chặn 4xx trước controller (0 SQL).
        // Dưới baseline T02, CsrfFilter sendError(403) giữ 403 trên MockMvc nhưng qua Tomcat /error dispatch thành 401 (bàn giao T13 chuẩn hóa 401/403 ProblemDetail).
        for (var blocked : List.of(
                delete("/api/public/recipes/match"),
                post("/api/admin/recipes/match")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"available\":[]}"),
                get("/api/admin/recipes/match"))) {
            stats.clear();
            sqlRecorder.clear();
            int blockedStatus = mvc.perform(blocked)
                    .andExpect(status().is4xxClientError())
                    .andReturn()
                    .getResponse()
                    .getStatus();
            assertThat(blockedStatus).isIn(401, 403);
            assertThat(sqlRecorder.statements()).isEmpty();
            assertThat(stats.getPrepareStatementCount()).isZero();
        }
        stats.clear();
        sqlRecorder.clear();
        mvc.perform(get("/api/public/recipes/match")).andExpect(status().is4xxClientError());
        assertThat(sqlRecorder.statements()).isEmpty();
        assertThat(stats.getPrepareStatementCount()).isZero();
    }

    @Test
    void queryCountStaysFixedAtMostThreeSqlWithoutNPlusOneAsRecipesAndIngredientsScale() throws Exception {
        Statistics stats = emf.unwrap(SessionFactory.class).getStatistics();
        stats.setStatisticsEnabled(true);

        // 1. DB trống -> <= 3 SQL
        stats.clear();
        sqlRecorder.clear();
        mvc.perform(post("/api/public/recipes/match")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"available\":[]}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.results").isEmpty());
        assertThat(sqlRecorder.statements()).hasSizeLessThanOrEqualTo(3);
        assertThat(stats.getPrepareStatementCount()).isLessThanOrEqualTo(3);

        // 2. Seed 4 cuisines, 25 ingredients (có aliases), 40 món approved (mỗi món 6 dòng nguyên liệu + 3 bước) + 5 món draft
        for (int c = 1; c <= 4; c++) {
            jdbc.update(
                    "INSERT INTO cuisine (id, name_vi, name_en) VALUES (?, ?, ?)",
                    "c-" + c,
                    "Ẩm thực " + c,
                    "Cuisine " + c);
        }
        for (int i = 1; i <= 25; i++) {
            String ingId = "ing-%02d".formatted(i);
            jdbc.update(
                    "INSERT INTO ingredient (id, name_vi, name_en, default_available) VALUES (?, ?, ?, FALSE)",
                    ingId,
                    "Nguyên liệu " + i,
                    "Ingredient " + i);
            jdbc.update("INSERT INTO ingredient_alias (ingredient_id, alias) VALUES (?, ?)", ingId, "alias-" + i);
        }
        for (int r = 1; r <= 45; r++) {
            String rid = "rec-%02d".formatted(r);
            String status = r <= 40 ? "approved" : "draft";
            String cid = "c-" + ((r % 4) + 1);
            jdbc.update(
                    "INSERT INTO recipe (id, title, language, cuisine_id, servings, status) VALUES (?, ?, 'vi', ?, 2, ?)",
                    rid,
                    "Món thử %02d".formatted(r),
                    cid,
                    status);
            for (int pos = 1; pos <= 6; pos++) {
                String ingId = "ing-%02d".formatted(((r + pos) % 25) + 1);
                String role = pos <= 2 ? "main" : "secondary";
                jdbc.update(
                        "INSERT INTO recipe_ingredient (recipe_id, position, ingredient_id, amount_text, unit_id, role, optional) VALUES (?, ?, ?, '100g', NULL, ?, FALSE)",
                        rid,
                        pos,
                        ingId,
                        role);
            }
            for (int step = 0; step < 3; step++) {
                jdbc.update(
                        "INSERT INTO recipe_step (recipe_id, position, content) VALUES (?, ?, ?)",
                        rid,
                        step,
                        "Bước " + step);
            }
        }

        // Không lọc cuisine (40 món approved, nhiều nhóm thiếu + ignoredIds) -> đúng 3 SQL cố định, không chạm recipe_step/ingredient_alias/unit/audit_log
        stats.clear();
        sqlRecorder.clear();
        mvc.perform(post("/api/public/recipes/match")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"available\":[\"unknown-x\"]}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.results.length()").value(40))
                .andExpect(jsonPath("$.results[0].group").value(3))
                .andExpect(jsonPath("$.results[0].groupLabel").value(">=6"))
                .andExpect(jsonPath("$.results[0].missingTotal").value(6))
                .andExpect(jsonPath("$.results[0].missingMain.length()").value(2))
                .andExpect(jsonPath("$.results[0].missingSecondary.length()").value(4))
                .andExpect(jsonPath("$.ignoredIds[0]").value("unknown-x"));
        int sqlCount40 = sqlRecorder.statements().size();
        assertThat(sqlCount40).isEqualTo(3);
        assertThat(stats.getPrepareStatementCount()).isEqualTo(3);
        assertThat(sqlRecorder.statements())
                .noneMatch(sql -> {
                    String lower = sql.toLowerCase(Locale.ROOT);
                    return lower.contains("recipe_step")
                            || lower.contains("ingredient_alias")
                            || lower.contains("audit_log");
                });
        assertSinglePositionOrderKey(sqlRecorder.statements());

        // Có lọc cuisine -> cũng đúng 3 SQL cố định
        stats.clear();
        sqlRecorder.clear();
        mvc.perform(post("/api/public/recipes/match")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"available\":[\"ing-01\",\"unknown-y\"],\"cuisineId\":\"c-1\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.results.length()").value(10))
                .andExpect(jsonPath("$.ignoredIds[0]").value("unknown-y"));
        assertThat(sqlRecorder.statements()).hasSize(sqlCount40).hasSizeLessThanOrEqualTo(3);
        assertThat(stats.getPrepareStatementCount()).isEqualTo(3);
        assertSinglePositionOrderKey(sqlRecorder.statements());
    }

    @Test
    void nameSearchAndCombinedNameKitchenEnforceQ19RulesExcludeHiddenStatesAndStayIndependentOfInsertOrder()
            throws Exception {
        seedBaseCatalog();
        Statistics stats = emf.unwrap(SessionFactory.class).getStatistics();
        stats.setStatisticsEnabled(true);

        record SeedIng(String id, String role, boolean optional) {}
        record SeedRecipe(
                String id,
                String title,
                String cuisineId,
                String status,
                List<SeedIng> ingredients) {}

        String nfdPhoBoTitle = "  Pho\u031B\u0309\t\tbo\u0300  ";
        List<SeedRecipe> fixture = List.of(
                new SeedRecipe(
                        "pho-contains-z",
                        "Mì xào phở",
                        "vietnamese",
                        "approved",
                        List.of(new SeedIng("egg", "main", false))),
                new SeedRecipe(
                        "pho-contains-a",
                        "Bánh phở trộn",
                        "vietnamese",
                        "approved",
                        List.of(
                                new SeedIng("egg", "main", false),
                                new SeedIng("fish-sauce", "secondary", false))),
                new SeedRecipe(
                        "pho-prefix-z",
                        "Phở bò",
                        "vietnamese",
                        "approved",
                        List.of(
                                new SeedIng("pork", "main", false),
                                new SeedIng("garlic", "secondary", false))),
                new SeedRecipe(
                        "pho-prefix-a",
                        nfdPhoBoTitle,
                        "vietnamese",
                        "approved",
                        List.of(new SeedIng("scallion", "secondary", false))),
                new SeedRecipe(
                        "pho-kr",
                        "Phở cay Hàn",
                        "korean",
                        "approved",
                        List.of(
                                new SeedIng("pork", "main", false),
                                new SeedIng("scallion", "secondary", false),
                                new SeedIng("garlic", "secondary", false),
                                new SeedIng("pepper", "secondary", false))),
                new SeedRecipe(
                        "pho-exact",
                        "Phở",
                        "vietnamese",
                        "approved",
                        List.of(
                                new SeedIng("pork", "main", false),
                                new SeedIng("scallion", "secondary", false),
                                new SeedIng("garlic", "secondary", false),
                                new SeedIng("pepper", "secondary", false),
                                new SeedIng("coriander", "secondary", false),
                                new SeedIng("tomato", "main", false))),
                new SeedRecipe(
                        "non-pho-ready",
                        "Trứng chiên hành",
                        "vietnamese",
                        "approved",
                        List.of(new SeedIng("egg", "main", false))),
                new SeedRecipe(
                        "hidden-draft-pho",
                        "Phở",
                        "vietnamese",
                        "draft",
                        List.of(new SeedIng("egg", "main", false))),
                new SeedRecipe(
                        "hidden-withdrawn-pho-bo",
                        "Phở bò",
                        "vietnamese",
                        "withdrawn",
                        List.of(new SeedIng("egg", "main", false))));

        Runnable insertForward = () -> {
            for (SeedRecipe r : fixture) {
                jdbc.update(
                        "INSERT INTO recipe (id, title, language, cuisine_id, servings, status, review_notes) VALUES (?, ?, 'vi', ?, 2, ?, ?)",
                        r.id(),
                        r.title(),
                        r.cuisineId(),
                        r.status(),
                        "approved".equals(r.status()) ? null : "HIDDEN_NOTE_" + r.id());
                int pos = 1;
                for (SeedIng ing : r.ingredients()) {
                    jdbc.update(
                            "INSERT INTO recipe_ingredient (recipe_id, position, ingredient_id, amount_text, unit_id, role, optional) VALUES (?, ?, ?, '1', NULL, ?, ?)",
                            r.id(),
                            pos++,
                            ing.id(),
                            ing.role(),
                            ing.optional());
                }
            }
        };

        insertForward.run();

        // 1. Chỉ tên (NFC query): exact -> prefix -> contains -> normalizedTitle -> ID; không suy diễn mức thiếu; <= 2 SQL không chạm recipe_ingredient
        stats.clear();
        sqlRecorder.clear();
        String nfcNameOnlyBody = mvc.perform(post("/api/public/recipes/match")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"q\":\"  PH\\u1EDE  \"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.quantityNotice").value(false))
                .andExpect(jsonPath("$.ignoredIds").isEmpty())
                .andExpect(jsonPath("$.results.length()").value(6))
                .andExpect(jsonPath("$.results[0].id").value("pho-exact"))
                .andExpect(jsonPath("$.results[0].group").value((Object) null))
                .andExpect(jsonPath("$.results[0].groupLabel").value((Object) null))
                .andExpect(jsonPath("$.results[0].missingTotal").value((Object) null))
                .andExpect(jsonPath("$.results[0].missingMain").isEmpty())
                .andExpect(jsonPath("$.results[0].missingSecondary").isEmpty())
                .andExpect(jsonPath("$.results[1].id").value("pho-prefix-a"))
                .andExpect(jsonPath("$.results[1].title").value(nfdPhoBoTitle))
                .andExpect(jsonPath("$.results[2].id").value("pho-prefix-z"))
                .andExpect(jsonPath("$.results[3].id").value("pho-kr"))
                .andExpect(jsonPath("$.results[4].id").value("pho-contains-a"))
                .andExpect(jsonPath("$.results[5].id").value("pho-contains-z"))
                .andReturn()
                .getResponse()
                .getContentAsString();
        assertThat(sqlRecorder.statements()).hasSizeLessThanOrEqualTo(2);
        assertThat(sqlRecorder.statements())
                .noneMatch(sql -> sql.toLowerCase(Locale.ROOT).contains("recipe_ingredient"));
        assertThat(nfcNameOnlyBody).doesNotContain("hidden-draft-pho", "hidden-withdrawn-pho-bo", "HIDDEN_NOTE_");

        // 2. Chiều ngược NFD query ("pho\u031B\u0309") trả y hệt kết quả NFC
        String nfdNameOnlyBody = mvc.perform(post("/api/public/recipes/match")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"q\":\"pho\\u031B\\u0309\"}"))
                .andExpect(status().isOk())
                .andReturn()
                .getResponse()
                .getContentAsString();
        assertThat(nfdNameOnlyBody).isEqualTo(nfcNameOnlyBody);

        // 3. Khoảng trắng & giữ dấu: "  PHỞ   BÒ  " khớp cả title NFC lẫn title NFD có tab; "phởbò" và "pho" trả rỗng []
        mvc.perform(post("/api/public/recipes/match")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"q\":\"  PH\\u1EDE   B\\u00D2  \"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.results.length()").value(2))
                .andExpect(jsonPath("$.results[0].id").value("pho-prefix-a"))
                .andExpect(jsonPath("$.results[1].id").value("pho-prefix-z"));

        for (String nonMatchingQ : List.of("phởbò", "pho", "pho bo")) {
            mvc.perform(post("/api/public/recipes/match")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(objectMapper.writeValueAsString(Map.of("q", nonMatchingQ))))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.results").isEmpty())
                    .andExpect(jsonPath("$.quantityNotice").value(false));
        }

        // 4. Tên + bếp (tắt Nước mắm): lọc tên "phở" trước (loại non-pho-ready), rồi xếp đúng nhóm thiếu T07 (không ưu tiên exact "Phở" ở group 3 lên trước contains/prefix ít thiếu hơn)
        stats.clear();
        sqlRecorder.clear();
        String combinedWithoutFishSauce = mvc.perform(post("/api/public/recipes/match")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"q\":\"phở\",\"available\":[\"egg\",\"salt\",\"sugar\",\"cooking-oil\"]}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.quantityNotice").value(true))
                .andExpect(jsonPath("$.results.length()").value(6))
                // Group 0: pho-contains-z ("Mì xào phở", chỉ cần egg)
                .andExpect(jsonPath("$.results[0].id").value("pho-contains-z"))
                .andExpect(jsonPath("$.results[0].group").value(0))
                .andExpect(jsonPath("$.results[0].missingTotal").value(0))
                // Group 1, 0 chính thiếu, 1 phụ thiếu: "Bánh phở trộn" (thiếu fish-sauce) < "phở bò" (pho-prefix-a, thiếu scallion)
                .andExpect(jsonPath("$.results[1].id").value("pho-contains-a"))
                .andExpect(jsonPath("$.results[1].group").value(1))
                .andExpect(jsonPath("$.results[1].missingSecondary[0].id").value("fish-sauce"))
                .andExpect(jsonPath("$.results[2].id").value("pho-prefix-a"))
                .andExpect(jsonPath("$.results[2].group").value(1))
                .andExpect(jsonPath("$.results[2].missingSecondary[0].id").value("scallion"))
                // Group 1, 1 chính thiếu + 1 phụ thiếu: pho-prefix-z
                .andExpect(jsonPath("$.results[3].id").value("pho-prefix-z"))
                .andExpect(jsonPath("$.results[3].group").value(1))
                .andExpect(jsonPath("$.results[3].missingTotal").value(2))
                // Group 2 (thiếu 4): pho-kr
                .andExpect(jsonPath("$.results[4].id").value("pho-kr"))
                .andExpect(jsonPath("$.results[4].group").value(2))
                // Group 3 (thiếu 6): pho-exact đứng cuối dù khớp chính xác tên "Phở"
                .andExpect(jsonPath("$.results[5].id").value("pho-exact"))
                .andExpect(jsonPath("$.results[5].group").value(3))
                .andReturn()
                .getResponse()
                .getContentAsString();
        assertThat(sqlRecorder.statements()).hasSizeLessThanOrEqualTo(3);

        // 5. Đảo ngược thứ tự INSERT trong PostgreSQL vẫn trả byte-for-byte cùng kết quả cho cả Chỉ tên và Tên + bếp
        jdbc.execute("TRUNCATE TABLE recipe_step, recipe_ingredient, recipe RESTART IDENTITY CASCADE");
        List<SeedRecipe> reversedFixture = new ArrayList<>(fixture);
        Collections.reverse(reversedFixture);
        for (SeedRecipe r : reversedFixture) {
            jdbc.update(
                    "INSERT INTO recipe (id, title, language, cuisine_id, servings, status) VALUES (?, ?, 'vi', ?, 2, ?)",
                    r.id(),
                    r.title(),
                    r.cuisineId(),
                    r.status());
            int pos = 1;
            for (SeedIng ing : r.ingredients()) {
                jdbc.update(
                        "INSERT INTO recipe_ingredient (recipe_id, position, ingredient_id, amount_text, unit_id, role, optional) VALUES (?, ?, ?, '1', NULL, ?, ?)",
                        r.id(),
                        pos++,
                        ing.id(),
                        ing.role(),
                        ing.optional());
            }
        }

        String reversedNameOnlyBody = mvc.perform(post("/api/public/recipes/match")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"q\":\"  PH\\u1EDE  \"}"))
                .andExpect(status().isOk())
                .andReturn()
                .getResponse()
                .getContentAsString();
        assertThat(reversedNameOnlyBody).isEqualTo(nfcNameOnlyBody);

        String reversedCombinedBody = mvc.perform(post("/api/public/recipes/match")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"q\":\"phở\",\"available\":[\"egg\",\"salt\",\"sugar\",\"cooking-oil\"]}"))
                .andExpect(status().isOk())
                .andReturn()
                .getResponse()
                .getContentAsString();
        assertThat(reversedCombinedBody).isEqualTo(combinedWithoutFishSauce);
    }

    private static void assertSinglePositionOrderKey(List<String> statements) {
        String recipeSql = statements.stream()
                .map(s -> s.toLowerCase(Locale.ROOT))
                .filter(s -> s.contains("from recipe "))
                .findFirst()
                .orElseThrow();
        String orderBy = recipeSql.substring(recipeSql.indexOf("order by"));
        assertThat(orderBy).contains("position");
        assertThat(orderBy.indexOf("position")).isEqualTo(orderBy.lastIndexOf("position"));
    }

    private static List<String> fieldNames(JsonNode node) {
        List<String> names = new ArrayList<>();
        node.fieldNames().forEachRemaining(names::add);
        return names;
    }
}
