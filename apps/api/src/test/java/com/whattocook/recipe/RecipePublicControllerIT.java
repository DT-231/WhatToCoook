package com.whattocook.recipe;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.whattocook.AbstractPostgresIT;
import com.whattocook.importer.ImportReport;
import com.whattocook.importer.JsonImportService;
import jakarta.persistence.EntityManagerFactory;
import java.lang.reflect.Proxy;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.Connection;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Consumer;
import javax.sql.DataSource;
import org.hibernate.SessionFactory;
import org.hibernate.stat.Statistics;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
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
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;

@AutoConfigureMockMvc
@Import(RecipePublicControllerIT.SqlCountConfig.class)
class RecipePublicControllerIT extends AbstractPostgresIT {

    static final class SqlRecorder {
        private final List<String> statements = new CopyOnWriteArrayList<>();
        private final AtomicReference<Consumer<String>> beforePrepareHook = new AtomicReference<>();

        void clear() {
            statements.clear();
        }

        void setBeforePrepareHook(Consumer<String> hook) {
            beforePrepareHook.set(hook);
        }

        void clearBeforePrepareHook() {
            beforePrepareHook.set(null);
        }

        void record(String sql) {
            if (sql != null) {
                String trimmed = sql.trim();
                statements.add(trimmed);
                Consumer<String> hook = beforePrepareHook.get();
                if (hook != null) {
                    hook.accept(trimmed);
                }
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
        static SqlRecorder recipePublicSqlRecorder() {
            return new SqlRecorder();
        }

        @Bean
        static BeanPostProcessor recipePublicDataSourceSqlCountingPostProcessor(SqlRecorder recipePublicSqlRecorder) {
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
                                    return wrapConnection(conn, recipePublicSqlRecorder);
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
    @Autowired JsonImportService jsonImportService;
    @Autowired PlatformTransactionManager txManager;

    @BeforeEach
    void resetBefore() {
        sqlRecorder.clearBeforePrepareHook();
        sqlRecorder.clear();
        cleanAllTables();
    }

    @AfterEach
    void resetAfter() {
        sqlRecorder.clearBeforePrepareHook();
        sqlRecorder.clear();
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
                    ('korean', 'Hàn', 'Korean')
                """);
        jdbc.update(
                """
                INSERT INTO unit (id, name_vi, name_en) VALUES
                    ('piece', 'quả', 'piece'),
                    ('tbsp', 'muỗng canh', 'tbsp')
                """);
        jdbc.update(
                """
                INSERT INTO ingredient (id, name_vi, name_en, default_available) VALUES
                    ('salt', 'Muối', 'Salt', TRUE),
                    ('sugar', 'Đường', 'Sugar', TRUE),
                    ('fish-sauce', 'Nước mắm', 'Fish sauce', TRUE),
                    ('cooking-oil', 'Dầu ăn', 'Cooking oil', TRUE),
                    ('egg', 'Trứng', 'Egg', FALSE),
                    ('tomato', 'Cà chua', 'Tomato', FALSE),
                    ('scallion', 'Hành lá', 'Scallion', FALSE)
                """);
    }

    @Test
    void approvedRecipeReturnsFullAllowlistedDetailPreservesPositionOrderingVerbatimAmountTextAndNoStore()
            throws Exception {
        seedBaseCatalog();

        String recipeId = "tomato-egg-nfd-ca\u0300";
        String nfdAmount = "  1/2 muô\u0303ng\u00A0+ 5–6 nhánh  ";
        jdbc.update(
                """
                INSERT INTO recipe (
                    id, title, language, cuisine_id, servings, status,
                    source_title, source_url, source_accessed_on,
                    review_notes, version, updated_at
                ) VALUES (
                    ?, 'Trứng xào cà chua', 'vi', 'vietnamese', 2, 'approved',
                    'Bếp Nhà Việt', 'https://example.com/recipes/tomato-egg', DATE '2026-12-15',
                    'STALE_INTERNAL_NOTE_MUST_NEVER_LEAK', 7, TIMESTAMPTZ '2026-12-17T08:30:45Z'
                ), (
                    'korean-steamed-egg', 'Gyeran-jjim', 'en', 'korean', 3, 'approved',
                    'Korean Home Kitchen', 'https://example.com/recipes/gyeran-jjim', NULL,
                    NULL, 2, TIMESTAMPTZ '2026-12-17T09:15:00Z'
                )
                """,
                recipeId);

        // Cố tình chèn dòng nguyên liệu ngược/lệch position (30, 1, 10) + unit NULL + amountText nguyên văn NFD/khoảng trắng
        jdbc.update(
                """
                INSERT INTO recipe_ingredient (recipe_id, position, ingredient_id, amount_text, unit_id, role, optional)
                VALUES
                    (?, 30, 'scallion', ?, NULL, 'secondary', TRUE),
                    (?, 1, 'egg', '3', 'piece', 'main', FALSE),
                    (?, 10, 'tomato', '2–3 quả vừa', 'piece', 'main', FALSE),
                    ('korean-steamed-egg', 1, 'egg', '4', 'piece', 'main', FALSE)
                """,
                recipeId,
                nfdAmount,
                recipeId,
                recipeId);

        // Cố tình chèn bước nấu ngược & cách quãng position (20, 1, 5) — kiểm không phụ thuộc @OrderColumn 0-based liên tục
        jdbc.update(
                """
                INSERT INTO recipe_step (recipe_id, position, content) VALUES
                    (?, 20, 'Rắc hành lá nếu dùng rồi tắt bếp.'),
                    (?, 1, 'Đánh tan trứng với chút muối.'),
                    (?, 5, 'Xào mềm cà chua rồi đổ trứng vào đảo đều.'),
                    ('korean-steamed-egg', 1, 'Whisk eggs with broth and steam gently.')
                """,
                recipeId,
                recipeId,
                recipeId);
        jdbc.update(
                "INSERT INTO audit_log (actor, action, target_type, target_id, detail) VALUES ('po@example.com', 'APPROVE', 'recipe', ?, 'INTERNAL_AUDIT_77')",
                recipeId);

        MvcResult res = mvc.perform(get("/api/public/recipes/{id}", recipeId))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.id").value(recipeId))
                .andExpect(jsonPath("$.title").value("Trứng xào cà chua"))
                .andExpect(jsonPath("$.language").value("vi"))
                .andExpect(jsonPath("$.servings").value(2))
                .andExpect(jsonPath("$.cuisine.id").value("vietnamese"))
                .andExpect(jsonPath("$.cuisine.name.vi").value("Việt"))
                .andExpect(jsonPath("$.cuisine.name.en").value("Vietnamese"))
                // Ingredients đúng thứ tự position ASC: 1 -> 10 -> 30
                .andExpect(jsonPath("$.ingredients.length()").value(3))
                .andExpect(jsonPath("$.ingredients[0].position").value(1))
                .andExpect(jsonPath("$.ingredients[0].ingredient.id").value("egg"))
                .andExpect(jsonPath("$.ingredients[0].ingredient.name.vi").value("Trứng"))
                .andExpect(jsonPath("$.ingredients[0].ingredient.name.en").value("Egg"))
                .andExpect(jsonPath("$.ingredients[0].amountText").value("3"))
                .andExpect(jsonPath("$.ingredients[0].unit.id").value("piece"))
                .andExpect(jsonPath("$.ingredients[0].unit.name.vi").value("quả"))
                .andExpect(jsonPath("$.ingredients[0].unit.name.en").value("piece"))
                .andExpect(jsonPath("$.ingredients[0].role").value("main"))
                .andExpect(jsonPath("$.ingredients[0].optional").value(false))
                .andExpect(jsonPath("$.ingredients[1].position").value(10))
                .andExpect(jsonPath("$.ingredients[1].ingredient.id").value("tomato"))
                .andExpect(jsonPath("$.ingredients[1].amountText").value("2–3 quả vừa"))
                .andExpect(jsonPath("$.ingredients[2].position").value(30))
                .andExpect(jsonPath("$.ingredients[2].ingredient.id").value("scallion"))
                .andExpect(jsonPath("$.ingredients[2].amountText").value(nfdAmount))
                .andExpect(jsonPath("$.ingredients[2].unit").value((Object) null))
                .andExpect(jsonPath("$.ingredients[2].role").value("secondary"))
                .andExpect(jsonPath("$.ingredients[2].optional").value(true))
                // Steps đúng thứ tự position ASC: 1 -> 5 -> 20
                .andExpect(jsonPath("$.steps.length()").value(3))
                .andExpect(jsonPath("$.steps[0].position").value(1))
                .andExpect(jsonPath("$.steps[0].content").value("Đánh tan trứng với chút muối."))
                .andExpect(jsonPath("$.steps[1].position").value(5))
                .andExpect(jsonPath("$.steps[1].content").value("Xào mềm cà chua rồi đổ trứng vào đảo đều."))
                .andExpect(jsonPath("$.steps[2].position").value(20))
                .andExpect(jsonPath("$.steps[2].content").value("Rắc hành lá nếu dùng rồi tắt bếp."))
                // Source & updatedAt
                .andExpect(jsonPath("$.source.title").value("Bếp Nhà Việt"))
                .andExpect(jsonPath("$.source.url").value("https://example.com/recipes/tomato-egg"))
                .andExpect(jsonPath("$.source.accessedOn").value("2026-12-15"))
                // AC 3: không chứa khóa nội bộ ở mọi tầng JSONPath
                .andExpect(jsonPath("$..reviewNotes").doesNotExist())
                .andExpect(jsonPath("$..status").doesNotExist())
                .andExpect(jsonPath("$..version").doesNotExist())
                .andExpect(jsonPath("$..createdAt").doesNotExist())
                .andExpect(jsonPath("$..email").doesNotExist())
                .andReturn();

        assertThat(res.getResponse().getHeaderValues(HttpHeaders.CACHE_CONTROL)).containsExactly("no-store");
        String rawBody = res.getResponse().getContentAsString();
        assertThat(rawBody).doesNotContain("STALE_INTERNAL_NOTE_MUST_NEVER_LEAK", "INTERNAL_AUDIT_77", "po@example.com");

        JsonNode root = objectMapper.readTree(rawBody);
        assertThat(Instant.parse(root.get("updatedAt").asText())).isEqualTo(Instant.parse("2026-12-17T08:30:45Z"));
        assertThat(fieldNames(root))
                .containsExactlyInAnyOrder(
                        "id", "title", "language", "servings", "cuisine", "ingredients", "steps", "source", "updatedAt");
        assertThat(fieldNames(root.get("cuisine"))).containsExactlyInAnyOrder("id", "name");
        assertThat(fieldNames(root.get("cuisine").get("name"))).containsExactlyInAnyOrder("vi", "en");
        assertThat(fieldNames(root.get("ingredients").get(0)))
                .containsExactlyInAnyOrder("position", "ingredient", "amountText", "unit", "role", "optional");
        assertThat(fieldNames(root.get("ingredients").get(0).get("ingredient")))
                .containsExactlyInAnyOrder("id", "name");
        assertThat(fieldNames(root.get("ingredients").get(0).get("unit"))).containsExactlyInAnyOrder("id", "name");
        assertThat(root.get("ingredients").get(2).get("unit").isNull()).isTrue();
        assertThat(fieldNames(root.get("steps").get(0))).containsExactlyInAnyOrder("position", "content");
        assertThat(fieldNames(root.get("source"))).containsExactlyInAnyOrder("title", "url", "accessedOn");
        assertThat(collectAllKeys(root))
                .doesNotContain("reviewNotes", "review_notes", "status", "version", "email", "createdAt", "audit");

        // Món approved có source.accessedOn = NULL vẫn trả đủ source {title, url, accessedOn: null}
        String enBody = mvc.perform(get("/api/public/recipes/korean-steamed-egg"))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.language").value("en"))
                .andExpect(jsonPath("$.source.title").value("Korean Home Kitchen"))
                .andExpect(jsonPath("$.source.url").value("https://example.com/recipes/gyeran-jjim"))
                .andReturn()
                .getResponse()
                .getContentAsString();
        assertThat(objectMapper.readTree(enBody).get("source").get("accessedOn").isNull()).isTrue();

        // Regex (?!match$) chỉ loại trừ đúng "match" (giữ 405), không chặn slug bắt đầu bằng "match" như "matcha"; ID đúng biên 64 code points trả 200
        String exact64CodePointId = "a".repeat(60) + "-\uD83E\uDD5A-z";
        assertThat(exact64CodePointId.codePointCount(0, exact64CodePointId.length()))
                .isEqualTo(RecipeValidator.MAX_ID_LENGTH);
        assertThat(exact64CodePointId.length()).isEqualTo(65);
        jdbc.update(
                """
                INSERT INTO recipe (id, title, language, cuisine_id, servings, status, source_title, source_url)
                VALUES
                    ('matcha', 'Matcha Latte', 'en', 'korean', 1, 'approved', 'Tea Notes', 'https://example.com/matcha'),
                    (?, 'Món biên 64 code points', 'vi', 'vietnamese', 1, 'approved', 'Nguồn biên', 'https://example.com/64')
                """,
                exact64CodePointId);
        jdbc.update(
                """
                INSERT INTO recipe_ingredient (recipe_id, position, ingredient_id, amount_text, unit_id, role, optional)
                VALUES
                    ('matcha', 1, 'sugar', '1', 'tbsp', 'secondary', FALSE),
                    (?, 1, 'egg', '1', 'piece', 'main', FALSE)
                """,
                exact64CodePointId);
        jdbc.update(
                """
                INSERT INTO recipe_step (recipe_id, position, content)
                VALUES
                    ('matcha', 1, 'Whisk matcha with hot water.'),
                    (?, 1, 'Luộc chín.')
                """,
                exact64CodePointId);

        mvc.perform(get("/api/public/recipes/match")).andExpect(status().isMethodNotAllowed());
        mvc.perform(get("/api/public/recipes/matcha"))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.id").value("matcha"))
                .andExpect(jsonPath("$.title").value("Matcha Latte"))
                .andExpect(jsonPath("$.ingredients.length()").value(1))
                .andExpect(jsonPath("$.steps.length()").value(1));
        mvc.perform(get("/api/public/recipes/{id}", exact64CodePointId))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.id").value(exact64CodePointId))
                .andExpect(jsonPath("$.ingredients.length()").value(1))
                .andExpect(jsonPath("$.steps.length()").value(1));
    }

    @Test
    void worksEndToEndWithJsonImportedRecipePromotedToApproved(@TempDir Path importDir) throws Exception {
        Files.writeString(
                importDir.resolve("catalog.json"),
                """
                {
                  "cuisines": [{ "id": "vietnamese", "name": { "vi": "Việt", "en": "Vietnamese" } }],
                  "units": [{ "id": "piece", "name": { "vi": "quả", "en": "piece" } }],
                  "ingredients": [
                    { "id": "salt", "name": { "vi": "Muối", "en": "Salt" }, "aliases": [], "defaultAvailable": true },
                    { "id": "sugar", "name": { "vi": "Đường", "en": "Sugar" }, "aliases": [], "defaultAvailable": true },
                    { "id": "fish-sauce", "name": { "vi": "Nước mắm", "en": "Fish sauce" }, "aliases": [], "defaultAvailable": true },
                    { "id": "cooking-oil", "name": { "vi": "Dầu ăn", "en": "Cooking oil" }, "aliases": [], "defaultAvailable": true },
                    { "id": "egg", "name": { "vi": "Trứng", "en": "Egg" }, "aliases": ["trứng gà"], "defaultAvailable": false }
                  ]
                }
                """);
        Files.writeString(
                importDir.resolve("recipes.sample.json"),
                """
                [
                  {
                    "id": "imp-omelette",
                    "title": "Trứng chiên nước mắm",
                    "language": "vi",
                    "cuisineId": "vietnamese",
                    "servings": 2,
                    "status": "draft",
                    "source": {
                      "title": "Sổ tay gia đình",
                      "url": "https://example.com/imp-omelette",
                      "accessedOn": "2026-12-16"
                    },
                    "reviewNotes": ["Chờ PO duyệt thử"],
                    "ingredients": [
                      { "ingredientId": "egg", "amountText": "3", "unitId": "piece", "role": "main", "optional": false },
                      { "ingredientId": "fish-sauce", "amountText": "Vừa khẩu vị", "unitId": null, "role": "secondary", "optional": false }
                    ],
                    "steps": ["Đánh trứng với nước mắm.", "Chiên vàng đều hai mặt."]
                  }
                ]
                """);

        ImportReport report = jsonImportService.importPath(importDir, true);
        assertThat(report.applied()).isTrue();

        // Khi còn là draft từ T05 import -> 404 NOT_FOUND và không có trong /ids
        mvc.perform(get("/api/public/recipes/imp-omelette")).andExpect(status().isNotFound());
        mvc.perform(get("/api/public/recipes/ids"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$").isEmpty());

        // Sau khi PO duyệt sang approved -> đọc được đầy đủ dòng nguyên liệu & bước đúng thứ tự 0..n-1
        jdbc.update("UPDATE recipe SET status = 'approved', review_notes = NULL WHERE id = 'imp-omelette'");

        mvc.perform(get("/api/public/recipes/imp-omelette"))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.id").value("imp-omelette"))
                .andExpect(jsonPath("$.ingredients.length()").value(2))
                .andExpect(jsonPath("$.ingredients[0].position").value(0))
                .andExpect(jsonPath("$.ingredients[0].ingredient.id").value("egg"))
                .andExpect(jsonPath("$.ingredients[1].position").value(1))
                .andExpect(jsonPath("$.ingredients[1].amountText").value("Vừa khẩu vị"))
                .andExpect(jsonPath("$.steps.length()").value(2))
                .andExpect(jsonPath("$.steps[0].position").value(0))
                .andExpect(jsonPath("$.steps[0].content").value("Đánh trứng với nước mắm."))
                .andExpect(jsonPath("$.steps[1].position").value(1))
                .andExpect(jsonPath("$.steps[1].content").value("Chiên vàng đều hai mặt."));

        mvc.perform(get("/api/public/recipes/ids"))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.length()").value(1))
                .andExpect(jsonPath("$[0].id").value("imp-omelette"))
                .andExpect(jsonPath("$[0].language").doesNotExist())
                .andExpect(jsonPath("$[0].updatedAt").doesNotExist());
    }

    @Test
    void draftWithdrawnUnknownAndInvalidIdsReturnByteForByteIdentical404NotFoundWithNoStore() throws Exception {
        seedBaseCatalog();
        jdbc.update(
                """
                INSERT INTO recipe (id, title, language, cuisine_id, servings, status, source_title, source_url, review_notes, version)
                VALUES
                    ('live-approved', 'Món đang công khai', 'vi', 'vietnamese', 2, 'approved', 'Nguồn A', 'https://example.com/a', NULL, 1),
                    ('draft-hidden', 'Món nháp ẩn', 'vi', 'vietnamese', 2, 'draft', 'Nguồn B', 'https://example.com/b', 'NOTE_DRAFT_SECRET', 4),
                    ('withdrawn-hidden', 'Món đã rút ẩn', 'en', 'korean', 2, 'withdrawn', 'Nguồn C', 'https://example.com/c', 'NOTE_WITHDRAWN_SECRET', 9)
                """);
        jdbc.update(
                """
                INSERT INTO recipe_ingredient (recipe_id, position, ingredient_id, amount_text, unit_id, role, optional)
                VALUES
                    ('live-approved', 1, 'egg', '2', 'piece', 'main', FALSE),
                    ('draft-hidden', 1, 'egg', '2', 'piece', 'main', FALSE),
                    ('withdrawn-hidden', 1, 'egg', '2', 'piece', 'main', FALSE)
                """);
        jdbc.update(
                """
                INSERT INTO recipe_step (recipe_id, position, content) VALUES
                    ('live-approved', 1, 'Bước công khai'),
                    ('draft-hidden', 1, 'Bước nháp mật'),
                    ('withdrawn-hidden', 1, 'Bước rút mật')
                """);

        String unknownBody = assert404NotFoundAndReadBody("completely-unknown-id");
        String draftBody = assert404NotFoundAndReadBody("draft-hidden");
        String withdrawnBody = assert404NotFoundAndReadBody("withdrawn-hidden");
        String blankBody = assert404NotFoundAndReadBody("   ");
        String overlongBody = assert404NotFoundAndReadBody("x".repeat(65));

        // AC 2: cùng 404 body tuyệt đối từng byte, không phản chiếu ID/slug để tránh lộ hay phân biệt
        assertThat(draftBody)
                .isEqualTo(unknownBody)
                .doesNotContain("draft-hidden", "Món nháp ẩn", "NOTE_DRAFT_SECRET", "Bước nháp mật");
        assertThat(withdrawnBody)
                .isEqualTo(unknownBody)
                .doesNotContain("withdrawn-hidden", "Món đã rút ẩn", "NOTE_WITHDRAWN_SECRET", "Bước rút mật");
        assertThat(blankBody).isEqualTo(unknownBody);
        assertThat(overlongBody).isEqualTo(unknownBody);

        // Chuyển trạng thái approved -> withdrawn: lập tức trả 404 đồng nhất và biến mất khỏi /ids
        mvc.perform(get("/api/public/recipes/live-approved")).andExpect(status().isOk());
        mvc.perform(get("/api/public/recipes/ids"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(1))
                .andExpect(jsonPath("$[0].id").value("live-approved"));

        jdbc.update("UPDATE recipe SET status = 'withdrawn', review_notes = 'PO vừa rút' WHERE id = 'live-approved'");

        String newlyWithdrawnBody = assert404NotFoundAndReadBody("live-approved");
        assertThat(newlyWithdrawnBody).isEqualTo(unknownBody);
        mvc.perform(get("/api/public/recipes/ids"))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$").isEmpty());
    }

    @Test
    void idsEndpointReturnsOnlyApprovedRecipesOrderedByIdWithNoStoreAndStrictAllowlist() throws Exception {
        // DB trống -> 200 [] + Cache-Control: no-store
        MvcResult emptyRes = mvc.perform(get("/api/public/recipes/ids"))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$").isEmpty())
                .andReturn();
        assertThat(emptyRes.getResponse().getHeaderValues(HttpHeaders.CACHE_CONTROL)).containsExactly("no-store");

        seedBaseCatalog();
        jdbc.update(
                """
                INSERT INTO recipe (id, title, language, cuisine_id, servings, status, review_notes, version, updated_at)
                VALUES
                    ('z-pho', 'Phở', 'vi', 'vietnamese', 2, 'approved', NULL, 3, TIMESTAMPTZ '2026-12-17T12:00:00Z'),
                    ('a-kimchi', 'Kimchi Soup', 'en', 'korean', 2, 'approved', NULL, 5, TIMESTAMPTZ '2026-12-16T06:00:00Z'),
                    ('m-draft', 'Món nháp', 'vi', 'vietnamese', 2, 'draft', 'DRAFT_NOTE', 1, TIMESTAMPTZ '2026-12-17T13:00:00Z'),
                    ('b-withdrawn', 'Món rút', 'en', 'korean', 2, 'withdrawn', 'WITHDRAWN_NOTE', 2, TIMESTAMPTZ '2026-12-17T14:00:00Z')
                """);

        String body = mvc.perform(get("/api/public/recipes/ids"))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.length()").value(2))
                .andExpect(jsonPath("$[0].id").value("a-kimchi"))
                .andExpect(jsonPath("$[1].id").value("z-pho"))
                .andExpect(jsonPath("$..reviewNotes").doesNotExist())
                .andExpect(jsonPath("$..status").doesNotExist())
                .andExpect(jsonPath("$..version").doesNotExist())
                .andReturn()
                .getResponse()
                .getContentAsString();

        assertThat(body).doesNotContain("m-draft", "b-withdrawn", "DRAFT_NOTE", "WITHDRAWN_NOTE");
        JsonNode arr = objectMapper.readTree(body);
        for (JsonNode item : arr) {
            assertThat(fieldNames(item)).containsExactly("id");
        }
        jdbc.update("UPDATE recipe SET status = 'withdrawn' WHERE id = 'a-kimchi'");
        mvc.perform(get("/api/public/recipes/ids"))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.length()").value(1))
                .andExpect(jsonPath("$[0].id").value("z-pho"));

        jdbc.update("DELETE FROM recipe WHERE id = 'z-pho'");
        mvc.perform(get("/api/public/recipes/ids"))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$").isEmpty());
    }

    @Test
    void detailAndIdsStayWithinSqlBudgetWithoutNPlusOneAndBlockMutatingOrAdminRequests() throws Exception {
        Statistics stats = emf.unwrap(SessionFactory.class).getStatistics();
        stats.setStatisticsEnabled(true);

        seedBaseCatalog();
        for (int u = 1; u <= 12; u++) {
            jdbc.update(
                    "INSERT INTO unit (id, name_vi, name_en) VALUES (?, ?, ?)",
                    "u-%02d".formatted(u),
                    "đơn vị " + u,
                    "unit " + u);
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

        // 1 món nhỏ (1 nguyên liệu, 1 bước) + 1 món lớn tối đa (50 nguyên liệu, 30 bước) + 38 món approved khác + 10 món draft/withdrawn
        jdbc.update(
                """
                INSERT INTO recipe (id, title, language, cuisine_id, servings, status, source_title, source_url, source_accessed_on)
                VALUES
                    ('small-approved', 'Món nhỏ', 'vi', 'vietnamese', 1, 'approved', 'Nguồn nhỏ', 'https://example.com/s', DATE '2026-12-15'),
                    ('max-approved', 'Món lớn 50x30', 'vi', 'korean', 4, 'approved', 'Nguồn lớn', 'https://example.com/l', DATE '2026-12-16'),
                    ('draft-sql-check', 'Nháp', 'vi', 'vietnamese', 2, 'draft', 'Nguồn', 'https://example.com/d', NULL),
                    ('withdrawn-sql-check', 'Rút', 'vi', 'vietnamese', 2, 'withdrawn', 'Nguồn', 'https://example.com/w', NULL)
                """);
        jdbc.update(
                "INSERT INTO recipe_ingredient (recipe_id, position, ingredient_id, amount_text, unit_id, role, optional) VALUES ('small-approved', 1, 'egg', '1', 'piece', 'main', FALSE)");
        jdbc.update("INSERT INTO recipe_step (recipe_id, position, content) VALUES ('small-approved', 1, 'Luộc trứng.')");

        for (int pos = 1; pos <= 50; pos++) {
            String ingId = "ing-%02d".formatted(((pos - 1) % 25) + 1);
            String unitId = (pos % 5 == 0) ? null : "u-%02d".formatted(((pos - 1) % 12) + 1);
            String role = (pos <= 10) ? "main" : "secondary";
            jdbc.update(
                    "INSERT INTO recipe_ingredient (recipe_id, position, ingredient_id, amount_text, unit_id, role, optional) VALUES ('max-approved', ?, ?, ?, ?, ?, ?)",
                    pos,
                    ingId,
                    pos + " phần",
                    unitId,
                    role,
                    pos % 4 == 0);
        }
        for (int step = 1; step <= 30; step++) {
            jdbc.update(
                    "INSERT INTO recipe_step (recipe_id, position, content) VALUES ('max-approved', ?, ?)",
                    step,
                    "Bước thực hiện số " + step);
        }
        for (int r = 1; r <= 46; r++) {
            String rid = "bulk-%02d".formatted(r);
            String st = r <= 38 ? "approved" : (r <= 42 ? "draft" : "withdrawn");
            jdbc.update(
                    "INSERT INTO recipe (id, title, language, cuisine_id, servings, status) VALUES (?, ?, 'vi', 'vietnamese', 2, ?)",
                    rid,
                    "Món " + r,
                    st);
        }

        // 1. Món nhỏ: đúng 3 SQL cố định
        stats.clear();
        sqlRecorder.clear();
        mvc.perform(get("/api/public/recipes/small-approved")).andExpect(status().isOk());
        int smallSqlCount = sqlRecorder.statements().size();
        assertThat(smallSqlCount).isEqualTo(3).isLessThanOrEqualTo(3);
        assertThat(stats.getPrepareStatementCount()).isEqualTo(3);

        // 2. Món lớn (50 dòng nguyên liệu + 30 bước): vẫn đúng 3 SQL cố định (không N+1, không chạm ingredient_alias/audit_log)
        stats.clear();
        sqlRecorder.clear();
        mvc.perform(get("/api/public/recipes/max-approved"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.ingredients.length()").value(50))
                .andExpect(jsonPath("$.steps.length()").value(30));
        assertThat(sqlRecorder.statements()).hasSize(smallSqlCount).hasSizeLessThanOrEqualTo(3);
        assertThat(stats.getPrepareStatementCount()).isEqualTo(3);
        assertThat(sqlRecorder.statements())
                .noneMatch(sql -> {
                    String lower = sql.toLowerCase(Locale.ROOT);
                    return lower.contains("ingredient_alias") || lower.contains("audit_log");
                });

        // 3. Unknown / draft / withdrawn: dừng ngay sau query header -> đúng 1 SQL (<= 3), không chạm recipe_ingredient hay recipe_step
        for (String nonPublicId : List.of("missing-id", "draft-sql-check", "withdrawn-sql-check")) {
            stats.clear();
            sqlRecorder.clear();
            mvc.perform(get("/api/public/recipes/{id}", nonPublicId)).andExpect(status().isNotFound());
            assertThat(sqlRecorder.statements()).as(nonPublicId).hasSize(1);
            assertThat(stats.getPrepareStatementCount()).as(nonPublicId).isEqualTo(1);
            assertThat(sqlRecorder.statements())
                    .noneMatch(sql -> {
                        String lower = sql.toLowerCase(Locale.ROOT);
                        return lower.contains("recipe_ingredient") || lower.contains("recipe_step");
                    });
        }

        // 4. ID rỗng khoảng trắng hoặc > 64 code points: chặn sớm 404 với 0 SQL; NUL byte bị StrictHttpFirewall chặn 400 với 0 SQL
        for (String fastRejectedId : List.of("   ", "z".repeat(65), "\uD83E\uDD5A".repeat(65))) {
            stats.clear();
            sqlRecorder.clear();
            mvc.perform(get("/api/public/recipes/{id}", fastRejectedId)).andExpect(status().isNotFound());
            assertThat(sqlRecorder.statements()).isEmpty();
            assertThat(stats.getPrepareStatementCount()).isZero();
        }
        stats.clear();
        sqlRecorder.clear();
        mvc.perform(get("/api/public/recipes/{id}", "bad\0id")).andExpect(status().isBadRequest());
        assertThat(sqlRecorder.statements()).isEmpty();
        assertThat(stats.getPrepareStatementCount()).isZero();

        // 5. GET /api/public/recipes/ids trên 40 món approved + 10 món không public: đúng 1 SQL
        stats.clear();
        sqlRecorder.clear();
        mvc.perform(get("/api/public/recipes/ids"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(40));
        assertThat(sqlRecorder.statements()).hasSize(1);
        assertThat(stats.getPrepareStatementCount()).isEqualTo(1);
        String idsSql = sqlRecorder.statements().getFirst().toLowerCase(Locale.ROOT);
        assertThat(idsSql).matches("select [a-z0-9_]+\\.id from recipe .*where .*\\.status=\\?.*");

        // 6. SEC-20 & SEC-30: request ghi hoặc /api/admin/** bị chặn 4xx trước controller với 0 SQL
        for (var blocked : List.of(
                post("/api/public/recipes/small-approved").contentType(MediaType.APPLICATION_JSON).content("{}"),
                put("/api/public/recipes/small-approved").contentType(MediaType.APPLICATION_JSON).content("{}"),
                delete("/api/public/recipes/small-approved"),
                post("/api/public/recipes/ids").contentType(MediaType.APPLICATION_JSON).content("{}"),
                delete("/api/public/recipes/ids"),
                get("/api/admin/recipes/small-approved"),
                get("/api/admin/recipes/ids"))) {
            stats.clear();
            sqlRecorder.clear();
            int code = mvc.perform(blocked)
                    .andExpect(status().is4xxClientError())
                    .andReturn()
                    .getResponse()
                    .getStatus();
            assertThat(code).isIn(401, 403);
            assertThat(sqlRecorder.statements()).isEmpty();
            assertThat(stats.getPrepareStatementCount()).isZero();
        }
    }

    @Test
    void concurrentEditOrWithdrawalCommittedAfterHeaderSelectCannotReturnTornDetailAndNextRequestAfterWithdrawIs404()
            throws Exception {
        seedBaseCatalog();
        String recipeId = "snapshot-consistent-recipe";
        jdbc.update(
                """
                INSERT INTO recipe (
                    id, title, language, cuisine_id, servings, status,
                    source_title, source_url, source_accessed_on, version, updated_at
                ) VALUES (
                    ?, 'Canh cà chua trứng v1', 'vi', 'vietnamese', 2, 'approved',
                    'Nguồn v1', 'https://example.com/v1', DATE '2026-12-15', 1, TIMESTAMPTZ '2026-12-17T08:00:00Z'
                )
                """,
                recipeId);
        jdbc.update(
                """
                INSERT INTO recipe_ingredient (recipe_id, position, ingredient_id, amount_text, unit_id, role, optional)
                VALUES
                    (?, 1, 'egg', '2', 'piece', 'main', FALSE),
                    (?, 2, 'tomato', '3', 'piece', 'main', FALSE)
                """,
                recipeId,
                recipeId);
        jdbc.update(
                """
                INSERT INTO recipe_step (recipe_id, position, content)
                VALUES
                    (?, 1, 'Bước v1-1: Đánh trứng.'),
                    (?, 2, 'Bước v1-2: Nấu canh cà chua.')
                """,
                recipeId,
                recipeId);

        // 1. PO commit sửa công thức ở transaction riêng ngay sau header SELECT và trước child SELECTs -> request đang chạy vẫn trả trọn vẹn bản v1
        MvcResult duringEdit = performDetailGetWithConcurrentCommitAfterHeaderSelect(recipeId, () -> {
            jdbc.update(
                    """
                    UPDATE recipe
                       SET title = 'Canh hành lá v2',
                           cuisine_id = 'korean',
                           servings = 5,
                           source_title = 'Nguồn v2',
                           source_url = 'https://example.com/v2',
                           source_accessed_on = DATE '2026-12-17',
                           version = 2,
                           updated_at = TIMESTAMPTZ '2026-12-17T11:30:00Z'
                     WHERE id = ?
                    """,
                    recipeId);
            jdbc.update("DELETE FROM recipe_ingredient WHERE recipe_id = ?", recipeId);
            jdbc.update(
                    """
                    INSERT INTO recipe_ingredient (recipe_id, position, ingredient_id, amount_text, unit_id, role, optional)
                    VALUES (?, 1, 'scallion', '9', 'tbsp', 'secondary', TRUE)
                    """,
                    recipeId);
            jdbc.update("DELETE FROM recipe_step WHERE recipe_id = ?", recipeId);
            jdbc.update(
                    "INSERT INTO recipe_step (recipe_id, position, content) VALUES (?, 1, 'Bước v2-1: Rắc hành.')",
                    recipeId);
        });

        assertThat(duringEdit.getResponse().getStatus()).isEqualTo(200);
        assertThat(duringEdit.getResponse().getHeaderValues(HttpHeaders.CACHE_CONTROL)).containsExactly("no-store");
        JsonNode v1Json = objectMapper.readTree(duringEdit.getResponse().getContentAsString(StandardCharsets.UTF_8));
        assertThat(v1Json.get("title").asText()).isEqualTo("Canh cà chua trứng v1");
        assertThat(v1Json.get("servings").asInt()).isEqualTo(2);
        assertThat(v1Json.get("cuisine").get("id").asText()).isEqualTo("vietnamese");
        assertThat(v1Json.get("source").get("title").asText()).isEqualTo("Nguồn v1");
        assertThat(Instant.parse(v1Json.get("updatedAt").asText())).isEqualTo(Instant.parse("2026-12-17T08:00:00Z"));
        assertThat(v1Json.get("ingredients")).hasSize(2);
        assertThat(v1Json.get("ingredients").get(0).get("ingredient").get("id").asText()).isEqualTo("egg");
        assertThat(v1Json.get("ingredients").get(1).get("ingredient").get("id").asText()).isEqualTo("tomato");
        assertThat(v1Json.get("steps")).hasSize(2);
        assertThat(v1Json.get("steps").get(0).get("content").asText()).isEqualTo("Bước v1-1: Đánh trứng.");
        assertThat(v1Json.get("steps").get(1).get("content").asText()).isEqualTo("Bước v1-2: Nấu canh cà chua.");

        // Request kế tiếp đọc trọn vẹn bản v2 đã commit
        mvc.perform(get("/api/public/recipes/{id}", recipeId))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.title").value("Canh hành lá v2"))
                .andExpect(jsonPath("$.servings").value(5))
                .andExpect(jsonPath("$.cuisine.id").value("korean"))
                .andExpect(jsonPath("$.ingredients.length()").value(1))
                .andExpect(jsonPath("$.ingredients[0].ingredient.id").value("scallion"))
                .andExpect(jsonPath("$.steps.length()").value(1))
                .andExpect(jsonPath("$.steps[0].content").value("Bước v2-1: Rắc hành."));

        // 2. PO commit rút món (approved -> withdrawn) ngay sau header SELECT và trước child SELECTs -> không trả 200 rỗng ingredients/steps
        MvcResult duringWithdraw = performDetailGetWithConcurrentCommitAfterHeaderSelect(
                recipeId,
                () -> jdbc.update(
                        """
                        UPDATE recipe
                           SET status = 'withdrawn',
                               review_notes = 'Ghi chú nội bộ PO vừa rút món khi đang có người đọc',
                               version = 3,
                               updated_at = TIMESTAMPTZ '2026-12-17T12:00:00Z'
                         WHERE id = ?
                        """,
                        recipeId));

        assertThat(duringWithdraw.getResponse().getStatus()).isEqualTo(200);
        assertThat(duringWithdraw.getResponse().getHeaderValues(HttpHeaders.CACHE_CONTROL)).containsExactly("no-store");
        String duringWithdrawBody = duringWithdraw.getResponse().getContentAsString(StandardCharsets.UTF_8);
        assertThat(duringWithdrawBody).doesNotContain("Ghi chú nội bộ PO vừa rút món khi đang có người đọc");
        JsonNode v2Snapshot = objectMapper.readTree(duringWithdrawBody);
        assertThat(collectAllKeys(v2Snapshot)).doesNotContain("reviewNotes", "review_notes", "status", "version");
        assertThat(v2Snapshot.get("title").asText()).isEqualTo("Canh hành lá v2");
        assertThat(v2Snapshot.get("servings").asInt()).isEqualTo(5);
        assertThat(v2Snapshot.get("ingredients")).hasSize(1);
        assertThat(v2Snapshot.get("ingredients").get(0).get("ingredient").get("id").asText()).isEqualTo("scallion");
        assertThat(v2Snapshot.get("steps")).hasSize(1);
        assertThat(v2Snapshot.get("steps").get(0).get("content").asText()).isEqualTo("Bước v2-1: Rắc hành.");

        // Request tiếp theo sau khi rút trả đúng 404 NOT_FOUND đồng nhất và biến mất khỏi /recipes/ids
        String unknown404 = assert404NotFoundAndReadBody("unknown-after-concurrent-withdrawal");
        String withdrawn404 = assert404NotFoundAndReadBody(recipeId);
        assertThat(withdrawn404)
                .isEqualTo(unknown404)
                .doesNotContain(recipeId, "Ghi chú nội bộ PO vừa rút món khi đang có người đọc");
        mvc.perform(get("/api/public/recipes/ids"))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$").isEmpty());
    }

    private MvcResult performDetailGetWithConcurrentCommitAfterHeaderSelect(
            String recipeId, Runnable concurrentMutation) throws Exception {
        Thread requestThread = Thread.currentThread();
        AtomicBoolean hooked = new AtomicBoolean(false);
        CountDownLatch headerSelected = new CountDownLatch(1);
        CountDownLatch mutationCommitted = new CountDownLatch(1);

        sqlRecorder.setBeforePrepareHook(sql -> {
            if (Thread.currentThread() == requestThread
                    && sql.toLowerCase(Locale.ROOT).contains("recipe_ingredient")
                    && hooked.compareAndSet(false, true)) {
                headerSelected.countDown();
                try {
                    assertThat(mutationCommitted.await(10, TimeUnit.SECONDS))
                            .as("Concurrent PO transaction must commit before child queries execute")
                            .isTrue();
                } catch (InterruptedException ex) {
                    Thread.currentThread().interrupt();
                    throw new IllegalStateException(ex);
                }
            }
        });

        ExecutorService writer = Executors.newSingleThreadExecutor();
        Future<?> writerFuture = writer.submit(() -> {
            try {
                assertThat(headerSelected.await(10, TimeUnit.SECONDS))
                        .as("Detail request must complete header SELECT and reach child SELECT hook")
                        .isTrue();
                TransactionTemplate separateTx = new TransactionTemplate(txManager);
                separateTx.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
                separateTx.executeWithoutResult(tx -> concurrentMutation.run());
            } catch (InterruptedException ex) {
                Thread.currentThread().interrupt();
                throw new IllegalStateException(ex);
            } finally {
                mutationCommitted.countDown();
            }
        });

        try {
            MvcResult result = mvc.perform(get("/api/public/recipes/{id}", recipeId)).andReturn();
            assertThat(hooked.get()).as("Hook between header SELECT and child SELECTs must fire").isTrue();
            writerFuture.get(10, TimeUnit.SECONDS);
            return result;
        } finally {
            sqlRecorder.clearBeforePrepareHook();
            headerSelected.countDown();
            mutationCommitted.countDown();
            writer.shutdownNow();
        }
    }

    private String assert404NotFoundAndReadBody(String id) throws Exception {
        MvcResult res = mvc.perform(get("/api/public/recipes/{id}", id))
                .andExpect(status().isNotFound())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.code").value("NOT_FOUND"))
                .andExpect(jsonPath("$.instance").value("/api/public/recipes"))
                .andExpect(jsonPath("$.trace").doesNotExist())
                .andExpect(jsonPath("$..reviewNotes").doesNotExist())
                .andExpect(jsonPath("$..version").doesNotExist())
                .andExpect(jsonPath("$..email").doesNotExist())
                .andReturn();
        assertThat(res.getResponse().getHeaderValues(HttpHeaders.CACHE_CONTROL)).containsExactly("no-store");
        JsonNode root = objectMapper.readTree(res.getResponse().getContentAsString());
        assertThat(fieldNames(root)).containsExactlyInAnyOrder("type", "title", "status", "detail", "instance", "code");
        assertThat(root.get("status").asInt()).isEqualTo(404);
        return res.getResponse().getContentAsString();
    }

    private static List<String> fieldNames(JsonNode node) {
        List<String> names = new ArrayList<>();
        node.fieldNames().forEachRemaining(names::add);
        return names;
    }

    private static Set<String> collectAllKeys(JsonNode node) {
        Set<String> keys = new LinkedHashSet<>();
        if (node == null) {
            return keys;
        }
        if (node.isObject()) {
            for (var entry : node.properties()) {
                keys.add(entry.getKey());
                keys.addAll(collectAllKeys(entry.getValue()));
            }
        } else if (node.isArray()) {
            for (JsonNode child : node) {
                keys.addAll(collectAllKeys(child));
            }
        }
        return keys;
    }
}
