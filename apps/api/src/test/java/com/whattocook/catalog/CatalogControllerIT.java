package com.whattocook.catalog;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.whattocook.AbstractPostgresIT;
import jakarta.persistence.EntityManagerFactory;
import java.lang.reflect.Proxy;
import java.sql.Connection;
import java.util.List;
import java.util.Locale;
import java.util.Set;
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
import org.springframework.http.HttpHeaders;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.json.JsonCompareMode;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;

@AutoConfigureMockMvc
@Import(CatalogControllerIT.SqlCountConfig.class)
class CatalogControllerIT extends AbstractPostgresIT {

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
        static SqlRecorder sqlRecorder() {
            return new SqlRecorder();
        }

        @Bean
        static BeanPostProcessor dataSourceSqlCountingPostProcessor(SqlRecorder recorder) {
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
                                    return wrapConnection(conn, recorder);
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

    @Test
    void emptyAndPartiallyEmptyCatalogTablesWorkWithinTwoSqlQueries() throws Exception {
        Statistics stats = emf.unwrap(SessionFactory.class).getStatistics();
        stats.setStatisticsEnabled(true);

        // 1. Cả 4 bảng danh mục đều rỗng -> vẫn <= 2 SQL, trả đủ mảng rỗng và header cache/ETag
        stats.clear();
        sqlRecorder.clear();
        MvcResult emptyRes = mvc.perform(get("/api/public/catalog"))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "public, max-age=300"))
                .andExpect(header().exists(HttpHeaders.ETAG))
                .andExpect(content().json("{\"ingredients\":[],\"units\":[],\"cuisines\":[]}", JsonCompareMode.STRICT))
                .andReturn();

        assertThat(emptyRes.getResponse().getHeaderValues(HttpHeaders.ETAG)).hasSize(1);
        assertThat(emptyRes.getResponse().getHeaderValues(HttpHeaders.CACHE_CONTROL))
                .containsExactly("public, max-age=300");
        assertThat(sqlRecorder.statements()).hasSizeLessThanOrEqualTo(2);
        assertThat(stats.getPrepareStatementCount()).isLessThanOrEqualTo(2);

        // 2. Bảng unit rỗng nhưng cuisine có dữ liệu -> không bị mất dữ liệu kiểu cross-join, vẫn <= 2 SQL
        jdbc.update("INSERT INTO cuisine (id, name_vi, name_en) VALUES ('vietnamese', 'Việt', 'Vietnamese')");
        stats.clear();
        sqlRecorder.clear();
        mvc.perform(get("/api/public/catalog"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.units").isEmpty())
                .andExpect(jsonPath("$.cuisines.length()").value(1))
                .andExpect(jsonPath("$.cuisines[0].id").value("vietnamese"));
        assertThat(sqlRecorder.statements()).hasSizeLessThanOrEqualTo(2);
        assertThat(stats.getPrepareStatementCount()).isLessThanOrEqualTo(2);

        // 3. Ngược lại: unit có dữ liệu nhưng cuisine rỗng
        cleanAllTables();
        jdbc.update("INSERT INTO unit (id, name_vi, name_en) VALUES ('piece', 'quả', 'piece')");
        stats.clear();
        sqlRecorder.clear();
        mvc.perform(get("/api/public/catalog"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.units.length()").value(1))
                .andExpect(jsonPath("$.units[0].id").value("piece"))
                .andExpect(jsonPath("$.cuisines").isEmpty());
        assertThat(sqlRecorder.statements()).hasSizeLessThanOrEqualTo(2);
        assertThat(stats.getPrepareStatementCount()).isLessThanOrEqualTo(2);
    }

    @Test
    void queryCountStaysConstantAtMostTwoSqlWithoutNPlusOneAsCatalogGrows() throws Exception {
        Statistics stats = emf.unwrap(SessionFactory.class).getStatistics();
        stats.setStatisticsEnabled(true);

        for (int i = 1; i <= 30; i++) {
            String id = "ing-%02d".formatted(i);
            jdbc.update(
                    "INSERT INTO ingredient (id, name_vi, name_en, default_available) VALUES (?, ?, ?, ?)",
                    id,
                    "Nguyên liệu " + i,
                    "Ingredient " + i,
                    i <= 4);
            if (i % 3 != 0) {
                jdbc.update("INSERT INTO ingredient_alias (ingredient_id, alias) VALUES (?, ?)", id, "đồng nghĩa a " + i);
                jdbc.update("INSERT INTO ingredient_alias (ingredient_id, alias) VALUES (?, ?)", id, "đồng nghĩa b " + i);
                jdbc.update("INSERT INTO ingredient_alias (ingredient_id, alias) VALUES (?, ?)", id, "synonym c " + i);
            }
        }
        for (int u = 1; u <= 12; u++) {
            jdbc.update(
                    "INSERT INTO unit (id, name_vi, name_en) VALUES (?, ?, ?)",
                    "unit-%02d".formatted(u),
                    "đơn vị " + u,
                    "unit " + u);
        }
        for (int c = 1; c <= 6; c++) {
            jdbc.update(
                    "INSERT INTO cuisine (id, name_vi, name_en) VALUES (?, ?, ?)",
                    "cuisine-%02d".formatted(c),
                    "ẩm thực " + c,
                    "cuisine " + c);
        }

        stats.clear();
        sqlRecorder.clear();
        mvc.perform(get("/api/public/catalog"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.ingredients.length()").value(30))
                .andExpect(jsonPath("$.units.length()").value(12))
                .andExpect(jsonPath("$.cuisines.length()").value(6));

        assertThat(sqlRecorder.statements()).hasSize(2);
        assertThat(stats.getPrepareStatementCount()).isEqualTo(2);
        assertThat(sqlRecorder.statements())
                .noneMatch(sql -> sql.toLowerCase(Locale.ROOT).contains("recipe")
                        || sql.toLowerCase(Locale.ROOT).contains("audit_log"));
    }

    @Test
    void returnsStrictPublicDtoAllowlistPreservesRawNfdMetadataAndNeverLeaksDraftOrWithdrawnRecipes()
            throws Exception {
        String nfdIngId = "ca\u0300-chua-nfd";
        String nfdIngVi = "Ca\u0300   chua";
        String rawAlias = "  Tra\u0301i\u00A0ca\u0300 ";
        jdbc.update(
                "INSERT INTO ingredient (id, name_vi, name_en, default_available) VALUES (?, ?, ?, ?)",
                nfdIngId,
                nfdIngVi,
                "Tomato",
                false);
        jdbc.update("INSERT INTO ingredient_alias (ingredient_id, alias) VALUES (?, ?)", nfdIngId, rawAlias);
        jdbc.update("INSERT INTO unit (id, name_vi, name_en) VALUES ('piece', 'quả', 'piece')");
        jdbc.update("INSERT INTO cuisine (id, name_vi, name_en) VALUES ('vietnamese', 'Việt', 'Vietnamese')");

        // Gắn công thức draft + withdrawn + review_notes + audit_log tham chiếu trực tiếp tới danh mục trên
        jdbc.update(
                """
                INSERT INTO recipe (id, title, language, cuisine_id, servings, status, source_title, source_url, review_notes)
                VALUES ('SECRET-DRAFT-01', 'Món nháp bí mật', 'vi', 'vietnamese', 2, 'draft',
                        'Nguồn nội bộ', 'https://example.com/internal-draft', 'GHI_CHU_DUYET_NOI_BO_01'),
                       ('SECRET-WITHDRAWN-02', 'Món đã rút bí mật', 'vi', 'vietnamese', 2, 'withdrawn',
                        'Nguồn đã rút', 'https://example.com/withdrawn', 'GHI_CHU_RUT_NOI_BO_02')
                """);
        jdbc.update(
                """
                INSERT INTO recipe_ingredient (recipe_id, position, ingredient_id, amount_text, unit_id, role, optional)
                VALUES ('SECRET-DRAFT-01', 0, ?, '3', 'piece', 'main', FALSE),
                       ('SECRET-WITHDRAWN-02', 0, ?, '1', 'piece', 'main', FALSE)
                """,
                nfdIngId,
                nfdIngId);
        jdbc.update(
                "INSERT INTO audit_log (actor, action, target_type, target_id, detail) VALUES ('po', 'SECRET_AUDIT', 'recipe', 'SECRET-DRAFT-01', 'NOI_BO_AUDIT')");

        String rawBody = mvc.perform(get("/api/public/catalog"))
                .andExpect(status().isOk())
                .andReturn()
                .getResponse()
                .getContentAsString();

        assertThat(rawBody)
                .doesNotContain(
                        "SECRET-DRAFT-01",
                        "SECRET-WITHDRAWN-02",
                        "Món nháp bí mật",
                        "Món đã rút bí mật",
                        "GHI_CHU_DUYET_NOI_BO_01",
                        "GHI_CHU_RUT_NOI_BO_02",
                        "internal-draft",
                        "SECRET_AUDIT",
                        "NOI_BO_AUDIT");

        JsonNode root = objectMapper.readTree(rawBody);
        assertThat( iterableNames(root)).containsExactlyInAnyOrder("ingredients", "units", "cuisines");

        JsonNode ing = root.get("ingredients").get(0);
        assertThat(iterableNames(ing)).containsExactlyInAnyOrder("id", "name", "aliases", "defaultAvailable");
        assertThat(iterableNames(ing.get("name"))).containsExactlyInAnyOrder("vi", "en");
        assertThat(ing.get("id").asText()).isEqualTo(nfdIngId);
        assertThat(ing.get("name").get("vi").asText()).isEqualTo(nfdIngVi);
        assertThat(ing.get("aliases").get(0).asText()).isEqualTo(rawAlias);

        JsonNode unit = root.get("units").get(0);
        assertThat(iterableNames(unit)).containsExactlyInAnyOrder("id", "name");
        assertThat(iterableNames(unit.get("name"))).containsExactlyInAnyOrder("vi", "en");

        JsonNode cuisine = root.get("cuisines").get(0);
        assertThat(iterableNames(cuisine)).containsExactlyInAnyOrder("id", "name");
        assertThat(iterableNames(cuisine.get("name"))).containsExactlyInAnyOrder("vi", "en");
    }

    @Test
    void supportsStablePayloadEtagConditional304AndInvalidatesEtagOnEveryCatalogSectionMutation()
            throws Exception {
        jdbc.update(
                "INSERT INTO ingredient (id, name_vi, name_en, default_available) VALUES ('pork', 'Thịt heo', 'Pork', FALSE)");
        jdbc.update("INSERT INTO ingredient_alias (ingredient_id, alias) VALUES ('pork', 'heo'), ('pork', 'lợn')");
        jdbc.update("INSERT INTO unit (id, name_vi, name_en) VALUES ('g', 'g', 'g')");
        jdbc.update("INSERT INTO cuisine (id, name_vi, name_en) VALUES ('vietnamese', 'Việt', 'Vietnamese')");

        MvcResult first = mvc.perform(get("/api/public/catalog"))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "public, max-age=300"))
                .andExpect(header().doesNotExist(HttpHeaders.PRAGMA))
                .andReturn();
        String etag1 = first.getResponse().getHeader(HttpHeaders.ETAG);
        assertThat(etag1).matches("^\"[0-9a-f]{64}\"$");
        assertThat(first.getResponse().getHeaderValues(HttpHeaders.ETAG)).containsExactly(etag1);

        // Gọi lại không đổi dữ liệu -> ETag và payload ổn định tuyệt đối
        MvcResult repeat = mvc.perform(get("/api/public/catalog"))
                .andExpect(status().isOk())
                .andReturn();
        assertThat(repeat.getResponse().getHeader(HttpHeaders.ETAG)).isEqualTo(etag1);
        assertThat(repeat.getResponse().getContentAsString())
                .isEqualTo(first.getResponse().getContentAsString());

        // Conditional If-None-Match (strong, weak W/, danh sách nhiều ETag) -> 304 Not Modified, body rỗng, không lặp header
        for (String ifNoneMatch : List.of(etag1, "W/" + etag1, "\"stale\", " + etag1)) {
            MvcResult notModified = mvc.perform(
                            get("/api/public/catalog").header(HttpHeaders.IF_NONE_MATCH, ifNoneMatch))
                    .andExpect(status().isNotModified())
                    .andExpect(header().string(HttpHeaders.ETAG, etag1))
                    .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "public, max-age=300"))
                    .andExpect(content().string(""))
                    .andReturn();
            assertThat(notModified.getResponse().getHeaderValues(HttpHeaders.ETAG)).containsExactly(etag1);
            assertThat(notModified.getResponse().getHeaderValues(HttpHeaders.CACHE_CONTROL))
                    .containsExactly("public, max-age=300");
        }

        // 1. Đổi ingredient.default_available -> ETag cũ phải trả 200 OK kèm ETag mới
        jdbc.update("UPDATE ingredient SET default_available = TRUE WHERE id = 'pork'");
        String etag2 = assertEtagChanged(etag1);

        // 2. Đổi ingredient_alias -> ETag đổi
        jdbc.update("INSERT INTO ingredient_alias (ingredient_id, alias) VALUES ('pork', 'thịt lợn')");
        String etag3 = assertEtagChanged(etag2);

        // 3. Đổi unit -> ETag đổi
        jdbc.update("UPDATE unit SET name_vi = 'gam' WHERE id = 'g'");
        String etag4 = assertEtagChanged(etag3);

        // 4. Đổi cuisine -> ETag đổi
        jdbc.update("UPDATE cuisine SET name_vi = 'Việt Nam' WHERE id = 'vietnamese'");
        String etag5 = assertEtagChanged(etag4);

        assertThat(Set.of(etag1, etag2, etag3, etag4, etag5)).hasSize(5);

        // ETag mới nhất tiếp tục trả 304 chuẩn
        mvc.perform(get("/api/public/catalog").header(HttpHeaders.IF_NONE_MATCH, etag5))
                .andExpect(status().isNotModified())
                .andExpect(header().string(HttpHeaders.ETAG, etag5))
                .andExpect(content().string(""));
    }

    private String assertEtagChanged(String previousEtag) throws Exception {
        MvcResult changed = mvc.perform(
                        get("/api/public/catalog").header(HttpHeaders.IF_NONE_MATCH, previousEtag))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "public, max-age=300"))
                .andReturn();
        String nextEtag = changed.getResponse().getHeader(HttpHeaders.ETAG);
        assertThat(nextEtag).matches("^\"[0-9a-f]{64}\"$").isNotEqualTo(previousEtag);
        assertThat(changed.getResponse().getContentAsString()).isNotEmpty();
        return nextEtag;
    }

    private static List<String> iterableNames(JsonNode node) {
        List<String> names = new java.util.ArrayList<>();
        node.fieldNames().forEachRemaining(names::add);
        return names;
    }
}
