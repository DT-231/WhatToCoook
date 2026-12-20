package com.whattocook.catalog;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.user;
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
import com.whattocook.importer.JsonImportService;
import jakarta.servlet.http.Cookie;
import java.lang.reflect.Proxy;
import java.sql.Connection;
import java.util.List;
import java.util.Locale;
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
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;

@AutoConfigureMockMvc
@Import(CatalogAdminControllerIT.SqlHookConfig.class)
class CatalogAdminControllerIT extends AbstractPostgresIT {

    static final class SqlHook {
        private final List<String> statements = new CopyOnWriteArrayList<>();
        private final AtomicReference<Consumer<String>> beforePrepare = new AtomicReference<>();

        void clear() {
            statements.clear();
        }

        void setBeforePrepare(Consumer<String> hook) {
            beforePrepare.set(hook);
        }

        void clearBeforePrepare() {
            beforePrepare.set(null);
        }

        void record(String sql) {
            if (sql != null) {
                String trimmed = sql.trim();
                statements.add(trimmed);
                Consumer<String> hook = beforePrepare.get();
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
    static class SqlHookConfig {
        @Bean
        @Role(BeanDefinition.ROLE_INFRASTRUCTURE)
        static SqlHook catalogAdminSqlHook() {
            return new SqlHook();
        }

        @Bean
        static BeanPostProcessor catalogAdminDataSourcePostProcessor(SqlHook catalogAdminSqlHook) {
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
                                    return wrapConnection(conn, catalogAdminSqlHook);
                                }
                                return result;
                            });
                }

                private static Connection wrapConnection(Connection conn, SqlHook hook) {
                    return (Connection) Proxy.newProxyInstance(
                            Connection.class.getClassLoader(),
                            new Class<?>[] {Connection.class},
                            (proxy, method, args) -> {
                                String name = method.getName();
                                if (("prepareStatement".equals(name) || "prepareCall".equals(name))
                                        && args != null
                                        && args.length > 0
                                        && args[0] instanceof String sql) {
                                    hook.record(sql);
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
    @Autowired SqlHook sqlHook;
    @Autowired PlatformTransactionManager txManager;

    @BeforeEach
    void setUp() {
        sqlHook.clearBeforePrepare();
        sqlHook.clear();
        cleanAllTables();
        seedBaselineCatalog();
    }

    @AfterEach
    void tearDown() {
        sqlHook.clearBeforePrepare();
        cleanAllTables();
    }

    private void cleanAllTables() {
        jdbc.execute(
                "TRUNCATE TABLE audit_log, recipe_step, recipe_ingredient, recipe, ingredient_alias, ingredient, unit, cuisine RESTART IDENTITY CASCADE");
    }

    private void seedBaselineCatalog() {
        jdbc.update("INSERT INTO cuisine (id, name_vi, name_en) VALUES ('vietnamese', 'Việt', 'Vietnamese')");
        jdbc.update("INSERT INTO unit (id, name_vi, name_en) VALUES ('g', 'g', 'g'), ('piece', 'quả', 'piece')");
        jdbc.update(
                "INSERT INTO ingredient (id, name_vi, name_en, default_available) VALUES "
                        + "('tomato', 'Cà chua', 'Tomato', FALSE), "
                        + "('salt', 'Muối', 'Salt', TRUE)");
        jdbc.update("INSERT INTO ingredient_alias (ingredient_id, alias) VALUES ('tomato', 'trái cà')");
    }

    private Cookie fetchCsrfCookie() throws Exception {
        MvcResult res = mvc.perform(get("/api/auth/csrf"))
                .andExpect(status().isOk())
                .andReturn();
        Cookie cookie = res.getResponse().getCookie("XSRF-TOKEN");
        assertThat(cookie).isNotNull();
        return cookie;
    }

    private MockHttpSession loginAsAdmin() throws Exception {
        Cookie csrf = fetchCsrfCookie();
        MvcResult res = mvc.perform(post("/api/auth/login")
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"admin\",\"password\":\"" + DEFAULT_IT_LOGIN_VALUE + "\"}"))
                .andExpect(status().isOk())
                .andReturn();
        MockHttpSession session = (MockHttpSession) res.getRequest().getSession(false);
        assertThat(session).isNotNull();
        return session;
    }

    @Test
    void enforcesAuthRoleAndCsrfAcrossAllCatalogAdminEndpoints() throws Exception {
        for (String base : List.of("/api/admin/ingredients", "/api/admin/units", "/api/admin/cuisines")) {
            mvc.perform(get(base))
                    .andExpect(status().isUnauthorized())
                    .andExpect(jsonPath("$.code").value("UNAUTHORIZED"));

            mvc.perform(get(base).with(user("member").roles("USER")))
                    .andExpect(status().isForbidden())
                    .andExpect(jsonPath("$.code").value("FORBIDDEN"));
        }

        MockHttpSession session = loginAsAdmin();
        Cookie csrf = fetchCsrfCookie();

        // Missing CSRF token on POST / PUT / DELETE -> 403
        mvc.perform(post("/api/admin/ingredients")
                        .session(session)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{}"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("FORBIDDEN"));

        mvc.perform(put("/api/admin/units/g")
                        .session(session)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{}"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("FORBIDDEN"));

        mvc.perform(delete("/api/admin/cuisines/vietnamese")
                        .session(session)
                        .cookie(csrf))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("FORBIDDEN"));
    }

    @Test
    void ingredientCrudValidatesCollisionsReflectsImmediatelyInPublicCatalogAndTracksVersionAndDefaultWarning()
            throws Exception {
        MockHttpSession session = loginAsAdmin();
        Cookie csrf = fetchCsrfCookie();

        // Capture initial public catalog ETag
        String initialEtag = mvc.perform(get("/api/public/catalog"))
                .andExpect(status().isOk())
                .andReturn()
                .getResponse()
                .getHeader(HttpHeaders.ETAG);

        // 1. Create pork without 'heo' alias first
        mvc.perform(post("/api/admin/ingredients")
                        .session(session)
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "id": "pork",
                                  "name": { "vi": "Thịt heo", "en": "Pork" },
                                  "aliases": ["thịt lợn"],
                                  "defaultAvailable": false
                                }
                                """))
                .andExpect(status().isCreated())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.id").value("pork"))
                .andExpect(jsonPath("$.version").value(0))
                .andExpect(jsonPath("$.aliases[0]").value("thịt lợn"));

        // 2. Update aliases ONLY -> adds 'heo', bumps version 0 -> 1, case-insensitive internal duplicate handled
        mvc.perform(put("/api/admin/ingredients/pork")
                        .session(session)
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "name": { "vi": "Thịt heo", "en": "Pork" },
                                  "aliases": ["Thịt lợn", "  heo ", "HEO"],
                                  "defaultAvailable": false,
                                  "version": 0
                                }
                                """))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.version").value(1))
                .andExpect(jsonPath("$.warnings").isEmpty());

        // Immediately reflected in public catalog (new ETag) and public search for 'heo'
        mvc.perform(get("/api/public/catalog").header(HttpHeaders.IF_NONE_MATCH, initialEtag))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.ingredients[?(@.id=='pork')].aliases[*]").value(org.hamcrest.Matchers.hasItem("heo")));

        mvc.perform(get("/api/public/ingredients/search").param("q", "heo"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].id").value("pork"))
                .andExpect(jsonPath("$[0].name.vi").value("Thịt heo"))
                .andExpect(jsonPath("$[0].matchedBy").value("alias"));

        // 3. Toggle defaultAvailable -> warning returned in response, version bumps 1 -> 2
        mvc.perform(put("/api/admin/ingredients/pork")
                        .session(session)
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "name": { "vi": "Thịt heo", "en": "Pork" },
                                  "aliases": ["Thịt lợn", "heo"],
                                  "defaultAvailable": true,
                                  "version": 1
                                }
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.version").value(2))
                .andExpect(jsonPath("$.defaultAvailable").value(true))
                .andExpect(jsonPath("$.warnings.length()").value(1))
                .andExpect(jsonPath("$.warnings[0]").value(
                        org.hamcrest.Matchers.not(org.hamcrest.Matchers.containsString("defaultAvailable"))));

        // 4. Stale version -> 409 STALE_VERSION
        mvc.perform(put("/api/admin/ingredients/pork")
                        .session(session)
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "name": { "vi": "Thịt heo", "en": "Pork" },
                                  "aliases": ["heo"],
                                  "defaultAvailable": true,
                                  "version": 1
                                }
                                """))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("STALE_VERSION"));

        // 5. Alias colliding with another ingredient's normalized VI name -> 409 AMBIGUOUS_ALIAS naming conflict
        mvc.perform(put("/api/admin/ingredients/pork")
                        .session(session)
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "name": { "vi": "Thịt heo", "en": "Pork" },
                                  "aliases": ["  Ca\u0300\u00A0chua "],
                                  "defaultAvailable": true,
                                  "version": 2
                                }
                                """))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("AMBIGUOUS_ALIAS"))
                .andExpect(jsonPath("$.detail").value(org.hamcrest.Matchers.containsString("Cà chua (tomato)")))
                .andExpect(jsonPath("$.errors[0].field").value("aliases[0]"))
                .andExpect(jsonPath("$.errors[0].code").value("AMBIGUOUS_ALIAS"));

        // 6. Duplicate ID -> 409 DUPLICATE_ID
        mvc.perform(post("/api/admin/ingredients")
                        .session(session)
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "id": "pork",
                                  "name": { "vi": "Khác", "en": "Other" },
                                  "aliases": [],
                                  "defaultAvailable": false
                                }
                                """))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("DUPLICATE_ID"));

        // 7. Unit & Cuisine CRUD + stale version + list query count check (no N+1)
        mvc.perform(post("/api/admin/units")
                        .session(session)
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"id\":\"tbsp\",\"name\":{\"vi\":\"thìa canh\",\"en\":\"tablespoon\"}}"))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.version").value(0));

        mvc.perform(put("/api/admin/units/tbsp")
                        .session(session)
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":{\"vi\":\"Thìa canh\",\"en\":\"Tablespoon\"},\"version\":0}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.version").value(1));

        mvc.perform(put("/api/admin/units/tbsp")
                        .session(session)
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":{\"vi\":\"X\",\"en\":\"X\"},\"version\":0}"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("STALE_VERSION"));

        mvc.perform(post("/api/admin/cuisines")
                        .session(session)
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", csrf.getValue())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"id\":\"korean\",\"name\":{\"vi\":\"Hàn\",\"en\":\"Korean\"}}"))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.version").value(0));

        sqlHook.clear();
        mvc.perform(get("/api/admin/ingredients").param("q", "heo").session(session))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.total").value(1))
                .andExpect(jsonPath("$.items[0].id").value("pork"));
        List<String> ingSql = sqlHook.statements().stream()
                .filter(s -> !s.toLowerCase(Locale.ROOT).contains("admin_user"))
                .toList();
        assertThat(ingSql).hasSizeLessThanOrEqualTo(4);
    }

    @Test
    void t16Del01BlocksReferencedDeleteWithExactDistinctRecipeCountAcrossAllTypes() throws Exception {
        MockHttpSession session = loginAsAdmin();
        Cookie csrf = fetchCsrfCookie();

        // Seed 2 distinct recipes (one draft, one approved), with tomato appearing TWICE in recipe r-1
        jdbc.update(
                """
                INSERT INTO recipe (id, title, language, cuisine_id, servings, status, source_title, source_url, version)
                VALUES
                    ('r-1', 'Canh cà chua', 'vi', 'vietnamese', 2, 'approved', 'Src', 'https://example.com/1', 0),
                    ('r-2', 'Sốt cà chua',  'vi', 'vietnamese', 2, 'draft',    'Src', 'https://example.com/2', 0)
                """);
        jdbc.update(
                """
                INSERT INTO recipe_ingredient (recipe_id, position, ingredient_id, amount_text, unit_id, role, optional)
                VALUES
                    ('r-1', 0, 'tomato', '2', 'piece', 'main', FALSE),
                    ('r-1', 1, 'tomato', '1', 'piece', 'secondary', TRUE),
                    ('r-2', 0, 'tomato', '100', 'g', 'main', FALSE)
                """);

        // Ingredient: tomato used by 2 distinct recipes (across 3 rows) -> 409 IN_USE, recipeCount=2
        mvc.perform(delete("/api/admin/ingredients/tomato")
                        .session(session)
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", csrf.getValue()))
                .andExpect(status().isConflict())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.code").value("IN_USE"))
                .andExpect(jsonPath("$.recipeCount").value(2));

        // Unit: 'piece' used in 2 rows of 1 distinct recipe (r-1) -> recipeCount=1; 'g' used in r-2 -> recipeCount=1
        mvc.perform(delete("/api/admin/units/piece")
                        .session(session)
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", csrf.getValue()))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("IN_USE"))
                .andExpect(jsonPath("$.recipeCount").value(1));

        // Cuisine: 'vietnamese' used by 2 distinct recipes -> recipeCount=2
        mvc.perform(delete("/api/admin/cuisines/vietnamese")
                        .session(session)
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", csrf.getValue()))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("IN_USE"))
                .andExpect(jsonPath("$.recipeCount").value(2));

        // All items, aliases, recipes, links intact; zero DELETE audit records
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM ingredient WHERE id = 'tomato'", Integer.class))
                .isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM ingredient_alias WHERE ingredient_id = 'tomato'", Integer.class))
                .isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM unit WHERE id = 'piece'", Integer.class))
                .isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM cuisine WHERE id = 'vietnamese'", Integer.class))
                .isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM recipe_ingredient", Integer.class))
                .isEqualTo(3);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM audit_log WHERE action LIKE '%_DELETE'", Integer.class))
                .isEqualTo(0);
    }

    @Test
    void t16Del01DeterministicConcurrentReferenceRaceReturns409InUseAcrossAllCatalogTypes() throws Exception {
        MockHttpSession session = loginAsAdmin();
        Cookie csrf = fetchCsrfCookie();

        // Unused catalog items for deterministic race
        jdbc.update("INSERT INTO ingredient (id, name_vi, name_en, default_available) VALUES ('race-ing', 'Hành tím', 'Shallot', FALSE)");
        jdbc.update("INSERT INTO ingredient_alias (ingredient_id, alias) VALUES ('race-ing', 'hành khô')");
        jdbc.update("INSERT INTO unit (id, name_vi, name_en) VALUES ('race-unit', 'nhánh', 'sprig')");
        jdbc.update("INSERT INTO cuisine (id, name_vi, name_en) VALUES ('race-cuisine', 'Nhật', 'Japanese')");

        ExecutorService pool = Executors.newSingleThreadExecutor();
        try {
            // 1. Race on INGREDIENT delete: concurrent tx inserts recipe_ingredient referencing 'race-ing' after count==0
            runCoordinatedDeleteRace(pool, "delete from ingredient where", () -> {
                jdbc.update(
                        "INSERT INTO recipe (id, title, language, cuisine_id, servings, status, source_title, source_url, version) "
                                + "VALUES ('race-r-ing', 'Món race ing', 'vi', 'vietnamese', 2, 'draft', 'S', 'https://example.com/ri', 0)");
                jdbc.update(
                        "INSERT INTO recipe_ingredient (recipe_id, position, ingredient_id, amount_text, unit_id, role, optional) "
                                + "VALUES ('race-r-ing', 0, 'race-ing', '2', 'g', 'main', FALSE)");
            });
            mvc.perform(delete("/api/admin/ingredients/race-ing")
                            .session(session)
                            .cookie(csrf)
                            .header("X-XSRF-TOKEN", csrf.getValue()))
                    .andExpect(status().isConflict())
                    .andExpect(jsonPath("$.code").value("IN_USE"))
                    .andExpect(jsonPath("$.recipeCount").value(1));
            sqlHook.clearBeforePrepare();

            assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM ingredient WHERE id = 'race-ing'", Integer.class))
                    .isEqualTo(1);
            assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM ingredient_alias WHERE ingredient_id = 'race-ing'", Integer.class))
                    .isEqualTo(1);

            // 2. Race on UNIT delete: concurrent tx inserts recipe_ingredient referencing 'race-unit' after count==0
            runCoordinatedDeleteRace(pool, "delete from unit where", () -> {
                jdbc.update(
                        "INSERT INTO recipe (id, title, language, cuisine_id, servings, status, source_title, source_url, version) "
                                + "VALUES ('race-r-unit', 'Món race unit', 'vi', 'vietnamese', 2, 'draft', 'S', 'https://example.com/ru', 0)");
                jdbc.update(
                        "INSERT INTO recipe_ingredient (recipe_id, position, ingredient_id, amount_text, unit_id, role, optional) "
                                + "VALUES ('race-r-unit', 0, 'tomato', '1', 'race-unit', 'main', FALSE)");
            });
            mvc.perform(delete("/api/admin/units/race-unit")
                            .session(session)
                            .cookie(csrf)
                            .header("X-XSRF-TOKEN", csrf.getValue()))
                    .andExpect(status().isConflict())
                    .andExpect(jsonPath("$.code").value("IN_USE"))
                    .andExpect(jsonPath("$.recipeCount").value(1));
            sqlHook.clearBeforePrepare();

            assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM unit WHERE id = 'race-unit'", Integer.class))
                    .isEqualTo(1);

            // 3. Race on CUISINE delete: concurrent tx inserts recipe referencing 'race-cuisine' after count==0
            runCoordinatedDeleteRace(pool, "delete from cuisine where", () -> jdbc.update(
                    "INSERT INTO recipe (id, title, language, cuisine_id, servings, status, source_title, source_url, version) "
                            + "VALUES ('race-r-cuisine', 'Món race cuisine', 'vi', 'race-cuisine', 2, 'draft', 'S', 'https://example.com/rc', 0)"));
            mvc.perform(delete("/api/admin/cuisines/race-cuisine")
                            .session(session)
                            .cookie(csrf)
                            .header("X-XSRF-TOKEN", csrf.getValue()))
                    .andExpect(status().isConflict())
                    .andExpect(jsonPath("$.code").value("IN_USE"))
                    .andExpect(jsonPath("$.recipeCount").value(1));
            sqlHook.clearBeforePrepare();

            assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM cuisine WHERE id = 'race-cuisine'", Integer.class))
                    .isEqualTo(1);
            assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM audit_log WHERE action LIKE '%_DELETE'", Integer.class))
                    .isEqualTo(0);
        } finally {
            sqlHook.clearBeforePrepare();
            pool.shutdownNow();
        }
    }

    private void runCoordinatedDeleteRace(ExecutorService pool, String deleteSqlPrefix, Runnable committedInsert) {
        AtomicBoolean fired = new AtomicBoolean(false);
        sqlHook.setBeforePrepare(sql -> {
            if (sql.toLowerCase(Locale.ROOT).startsWith(deleteSqlPrefix) && fired.compareAndSet(false, true)) {
                TransactionTemplate tt = new TransactionTemplate(txManager);
                tt.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
                Future<?> f = pool.submit(() -> tt.executeWithoutResult(status -> committedInsert.run()));
                try {
                    f.get(10, TimeUnit.SECONDS);
                } catch (Exception ex) {
                    throw new RuntimeException("Race setup failed", ex);
                }
            }
        });
    }

    @Test
    void t16Del02SuccessfulDeletesWriteBeforeValueAuditAndAuditFailureRollsBackAllCatalogTypes() throws Exception {
        MockHttpSession session = loginAsAdmin();
        Cookie csrf = fetchCsrfCookie();

        // Seed unused items for rollback test AND for success test
        jdbc.update("INSERT INTO ingredient (id, name_vi, name_en, default_available) VALUES ('del-ing', 'Ngò rí', 'Cilantro', FALSE)");
        jdbc.update("INSERT INTO ingredient_alias (ingredient_id, alias) VALUES ('del-ing', 'rau mùi')");
        jdbc.update("INSERT INTO unit (id, name_vi, name_en) VALUES ('del-unit', 'bó', 'bunch')");
        jdbc.update("INSERT INTO cuisine (id, name_vi, name_en) VALUES ('del-cuisine', 'Thái', 'Thai')");

        // Part A: Audit failure MUST roll back delete (including aliases) and return 500 (never IN_USE) for ALL 3 types
        sqlHook.setBeforePrepare(sql -> {
            if (sql.toLowerCase(Locale.ROOT).contains("insert into audit_log")) {
                throw new IllegalStateException("Forced audit failure during catalog delete");
            }
        });
        try {
            mvc.perform(delete("/api/admin/ingredients/del-ing")
                            .session(session)
                            .cookie(csrf)
                            .header("X-XSRF-TOKEN", csrf.getValue()))
                    .andExpect(status().isInternalServerError())
                    .andExpect(jsonPath("$.code").value("INTERNAL_ERROR"));

            mvc.perform(delete("/api/admin/units/del-unit")
                            .session(session)
                            .cookie(csrf)
                            .header("X-XSRF-TOKEN", csrf.getValue()))
                    .andExpect(status().isInternalServerError())
                    .andExpect(jsonPath("$.code").value("INTERNAL_ERROR"));

            mvc.perform(delete("/api/admin/cuisines/del-cuisine")
                            .session(session)
                            .cookie(csrf)
                            .header("X-XSRF-TOKEN", csrf.getValue()))
                    .andExpect(status().isInternalServerError())
                    .andExpect(jsonPath("$.code").value("INTERNAL_ERROR"));
        } finally {
            sqlHook.clearBeforePrepare();
        }

        // Verify items, aliases, and zero DELETE audit rows
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM ingredient WHERE id = 'del-ing'", Integer.class))
                .isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM ingredient_alias WHERE ingredient_id = 'del-ing'", Integer.class))
                .isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM unit WHERE id = 'del-unit'", Integer.class))
                .isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM cuisine WHERE id = 'del-cuisine'", Integer.class))
                .isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM audit_log WHERE action LIKE '%_DELETE'", Integer.class))
                .isEqualTo(0);

        // Part B: Successful deletions across ALL 3 types -> 204, public catalog updated immediately, atomic audit with before-values
        String etagBeforeDelete = mvc.perform(get("/api/public/catalog"))
                .andExpect(status().isOk())
                .andReturn()
                .getResponse()
                .getHeader(HttpHeaders.ETAG);

        mvc.perform(delete("/api/admin/ingredients/del-ing")
                        .session(session)
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", csrf.getValue()))
                .andExpect(status().isNoContent())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"));

        mvc.perform(delete("/api/admin/units/del-unit")
                        .session(session)
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", csrf.getValue()))
                .andExpect(status().isNoContent());

        mvc.perform(delete("/api/admin/cuisines/del-cuisine")
                        .session(session)
                        .cookie(csrf)
                        .header("X-XSRF-TOKEN", csrf.getValue()))
                .andExpect(status().isNoContent());

        // Public catalog immediately reflects deletions and invalidates ETag
        mvc.perform(get("/api/public/catalog").header(HttpHeaders.IF_NONE_MATCH, etagBeforeDelete))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.ingredients[?(@.id=='del-ing')]").isEmpty())
                .andExpect(jsonPath("$.units[?(@.id=='del-unit')]").isEmpty())
                .andExpect(jsonPath("$.cuisines[?(@.id=='del-cuisine')]").isEmpty());

        // Verify atomic audit rows with actor, timestamp, target, and full before-values
        assertAuditBeforeSnapshot("INGREDIENT_DELETE", "ingredient", "del-ing", "Ngò rí", "rau mùi");
        assertAuditBeforeSnapshot("UNIT_DELETE", "unit", "del-unit", "bó", null);
        assertAuditBeforeSnapshot("CUISINE_DELETE", "cuisine", "del-cuisine", "Thái", null);
    }

    @Test
    void qa01SerializesConcurrentNormalizedAliasesAcrossCreatesUpdatesAndImportLock() throws Exception {
        ExecutorService pool = Executors.newFixedThreadPool(2);
        try {
            // 1. 8 concurrent POST pairs with equivalent normalized aliases (ordinary space vs NBSP/collapsing/NFD)
            for (int pair = 0; pair < 8; pair++) {
                MockHttpSession sessionA = loginAsAdmin();
                Cookie csrfA = fetchCsrfCookie();
                MockHttpSession sessionB = loginAsAdmin();
                Cookie csrfB = fetchCsrfCookie();

                String idA = "race-alias-a-" + pair;
                String idB = "race-alias-b-" + pair;
                String bodyA = """
                        {
                          "id": "%s",
                          "name": { "vi": "Nguyên liệu A%d", "en": "Ingredient A%d" },
                          "aliases": ["shared %d"],
                          "defaultAvailable": false
                        }
                        """.formatted(idA, pair, pair, pair);
                String bodyB = """
                        {
                          "id": "%s",
                          "name": { "vi": "Nguyên liệu B%d", "en": "Ingredient B%d" },
                          "aliases": ["SHARED\\u00A0%d"],
                          "defaultAvailable": false
                        }
                        """.formatted(idB, pair, pair, pair);

                CountDownLatch ready = new CountDownLatch(2);
                CountDownLatch start = new CountDownLatch(1);
                Future<MvcResult> fA = pool.submit(() -> {
                    ready.countDown();
                    assertThat(start.await(10, TimeUnit.SECONDS)).isTrue();
                    return mvc.perform(post("/api/admin/ingredients")
                                    .session(sessionA)
                                    .cookie(csrfA)
                                    .header("X-XSRF-TOKEN", csrfA.getValue())
                                    .contentType(MediaType.APPLICATION_JSON)
                                    .content(bodyA))
                            .andReturn();
                });
                Future<MvcResult> fB = pool.submit(() -> {
                    ready.countDown();
                    assertThat(start.await(10, TimeUnit.SECONDS)).isTrue();
                    return mvc.perform(post("/api/admin/ingredients")
                                    .session(sessionB)
                                    .cookie(csrfB)
                                    .header("X-XSRF-TOKEN", csrfB.getValue())
                                    .contentType(MediaType.APPLICATION_JSON)
                                    .content(bodyB))
                            .andReturn();
                });
                assertThat(ready.await(10, TimeUnit.SECONDS)).isTrue();
                start.countDown();

                MvcResult resA = fA.get(15, TimeUnit.SECONDS);
                MvcResult resB = fB.get(15, TimeUnit.SECONDS);
                int statusA = resA.getResponse().getStatus();
                int statusB = resB.getResponse().getStatus();
                assertThat(List.of(statusA, statusB)).containsExactlyInAnyOrder(201, 409);

                MvcResult loser = statusA == 409 ? resA : resB;
                String winnerId = statusA == 201 ? idA : idB;
                JsonNode errJson = objectMapper.readTree(loser.getResponse().getContentAsString());
                assertThat(errJson.get("code").asText()).isEqualTo("AMBIGUOUS_ALIAS");
                assertThat(errJson.get("detail").asText()).contains(winnerId);

                assertThat(jdbc.queryForObject(
                                "SELECT COUNT(*) FROM ingredient WHERE id IN (?, ?)", Integer.class, idA, idB))
                        .isEqualTo(1);
            }

            // 2. Concurrent POST vs PUT claiming the same normalized alias
            MockHttpSession postSess = loginAsAdmin();
            Cookie postCsrf = fetchCsrfCookie();
            MockHttpSession putSess = loginAsAdmin();
            Cookie putCsrf = fetchCsrfCookie();

            CountDownLatch readyMix = new CountDownLatch(2);
            CountDownLatch startMix = new CountDownLatch(1);
            Future<MvcResult> fPost = pool.submit(() -> {
                readyMix.countDown();
                assertThat(startMix.await(10, TimeUnit.SECONDS)).isTrue();
                return mvc.perform(post("/api/admin/ingredients")
                                .session(postSess)
                                .cookie(postCsrf)
                                .header("X-XSRF-TOKEN", postCsrf.getValue())
                                .contentType(MediaType.APPLICATION_JSON)
                                .content("""
                                        {
                                          "id": "race-mix-new",
                                          "name": { "vi": "Hẹ lá", "en": "Garlic chives" },
                                          "aliases": ["hẹ   tươi"],
                                          "defaultAvailable": false
                                        }
                                        """))
                        .andReturn();
            });
            Future<MvcResult> fPut = pool.submit(() -> {
                readyMix.countDown();
                assertThat(startMix.await(10, TimeUnit.SECONDS)).isTrue();
                return mvc.perform(put("/api/admin/ingredients/salt")
                                .session(putSess)
                                .cookie(putCsrf)
                                .header("X-XSRF-TOKEN", putCsrf.getValue())
                                .contentType(MediaType.APPLICATION_JSON)
                                .content("""
                                        {
                                          "name": { "vi": "Muối", "en": "Salt" },
                                          "aliases": ["He\u0323\u00A0tươi"],
                                          "defaultAvailable": true,
                                          "version": 0
                                        }
                                        """))
                        .andReturn();
            });
            assertThat(readyMix.await(10, TimeUnit.SECONDS)).isTrue();
            startMix.countDown();

            MvcResult postRes = fPost.get(15, TimeUnit.SECONDS);
            MvcResult putRes = fPut.get(15, TimeUnit.SECONDS);
            int sPost = postRes.getResponse().getStatus();
            int sPut = putRes.getResponse().getStatus();
            assertThat(sPost == 201 || sPut == 200).isTrue();
            assertThat(sPost == 409 || sPut == 409).isTrue();
            MvcResult mixLoser = sPost == 409 ? postRes : putRes;
            assertThat(objectMapper.readTree(mixLoser.getResponse().getContentAsString()).get("code").asText())
                    .isEqualTo("AMBIGUOUS_ALIAS");

            // 3. Concurrent PUT vs PUT on two different ingredients ('tomato' and 'salt') claiming the same alias
            Long saltVersion = jdbc.queryForObject("SELECT version FROM ingredient WHERE id = 'salt'", Long.class);
            MockHttpSession putSess1 = loginAsAdmin();
            Cookie putCsrf1 = fetchCsrfCookie();
            MockHttpSession putSess2 = loginAsAdmin();
            Cookie putCsrf2 = fetchCsrfCookie();

            CountDownLatch readyPut2 = new CountDownLatch(2);
            CountDownLatch startPut2 = new CountDownLatch(1);
            Future<MvcResult> fPutTomato = pool.submit(() -> {
                readyPut2.countDown();
                assertThat(startPut2.await(10, TimeUnit.SECONDS)).isTrue();
                return mvc.perform(put("/api/admin/ingredients/tomato")
                                .session(putSess1)
                                .cookie(putCsrf1)
                                .header("X-XSRF-TOKEN", putCsrf1.getValue())
                                .contentType(MediaType.APPLICATION_JSON)
                                .content("""
                                        {
                                          "name": { "vi": "Cà chua", "en": "Tomato" },
                                          "aliases": ["trái cà", "cà\u3000chung"],
                                          "defaultAvailable": false,
                                          "version": 0
                                        }
                                        """))
                        .andReturn();
            });
            Future<MvcResult> fPutSalt = pool.submit(() -> {
                readyPut2.countDown();
                assertThat(startPut2.await(10, TimeUnit.SECONDS)).isTrue();
                return mvc.perform(put("/api/admin/ingredients/salt")
                                .session(putSess2)
                                .cookie(putCsrf2)
                                .header("X-XSRF-TOKEN", putCsrf2.getValue())
                                .contentType(MediaType.APPLICATION_JSON)
                                .content("""
                                        {
                                          "name": { "vi": "Muối", "en": "Salt" },
                                          "aliases": ["CÀ CHUNG"],
                                          "defaultAvailable": true,
                                          "version": %d
                                        }
                                        """.formatted(saltVersion)))
                        .andReturn();
            });
            assertThat(readyPut2.await(10, TimeUnit.SECONDS)).isTrue();
            startPut2.countDown();
            MvcResult resTomato = fPutTomato.get(15, TimeUnit.SECONDS);
            MvcResult resSalt = fPutSalt.get(15, TimeUnit.SECONDS);
            assertThat(List.of(resTomato.getResponse().getStatus(), resSalt.getResponse().getStatus()))
                    .containsExactlyInAnyOrder(200, 409);

            // 4. Shared advisory lock with JsonImportService blocks admin ingredient write until import transaction commits
            CountDownLatch importLockHeld = new CountDownLatch(1);
            CountDownLatch releaseImportLock = new CountDownLatch(1);
            Future<?> importHolder = pool.submit(() -> {
                TransactionTemplate tt = new TransactionTemplate(txManager);
                tt.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
                tt.executeWithoutResult(status -> {
                    jdbc.queryForObject(
                            "SELECT CAST(pg_advisory_xact_lock(?) AS text)",
                            String.class,
                            JsonImportService.CATALOG_ADVISORY_LOCK_KEY);
                    importLockHeld.countDown();
                    try {
                        assertThat(releaseImportLock.await(10, TimeUnit.SECONDS)).isTrue();
                    } catch (InterruptedException ex) {
                        Thread.currentThread().interrupt();
                        throw new RuntimeException(ex);
                    }
                    jdbc.update(
                            "INSERT INTO ingredient (id, name_vi, name_en, default_available) VALUES ('imported-lock', 'Khóa nhập', 'Import lock', FALSE)");
                    jdbc.update(
                            "INSERT INTO ingredient_alias (ingredient_id, alias) VALUES ('imported-lock', 'alias nhập')");
                });
            });
            assertThat(importLockHeld.await(10, TimeUnit.SECONDS)).isTrue();

            MockHttpSession adminSess = loginAsAdmin();
            Cookie adminCsrf = fetchCsrfCookie();
            Future<MvcResult> adminCreate = pool.submit(() -> mvc.perform(post("/api/admin/ingredients")
                            .session(adminSess)
                            .cookie(adminCsrf)
                            .header("X-XSRF-TOKEN", adminCsrf.getValue())
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("""
                                    {
                                      "id": "admin-after-import",
                                      "name": { "vi": "Khác", "en": "Other" },
                                      "aliases": ["Alias   Nhập"],
                                      "defaultAvailable": false
                                    }
                                    """))
                    .andReturn());

            Thread.sleep(200);
            assertThat(adminCreate.isDone()).isFalse();
            releaseImportLock.countDown();
            importHolder.get(10, TimeUnit.SECONDS);

            MvcResult adminRes = adminCreate.get(10, TimeUnit.SECONDS);
            assertThat(adminRes.getResponse().getStatus()).isEqualTo(409);
            JsonNode adminErr = objectMapper.readTree(adminRes.getResponse().getContentAsString());
            assertThat(adminErr.get("code").asText()).isEqualTo("AMBIGUOUS_ALIAS");
            assertThat(adminErr.get("detail").asText()).contains("imported-lock");
        } finally {
            pool.shutdownNow();
        }
    }

    @Test
    void qa05ConcurrentUpdateVsDeleteReturns409StaleVersionPreservesUpdatedItemAndWritesNoDeleteAudit()
            throws Exception {
        MockHttpSession session = loginAsAdmin();
        Cookie csrf = fetchCsrfCookie();
        MockHttpSession putSession = loginAsAdmin();
        Cookie putCsrf = fetchCsrfCookie();

        jdbc.update("INSERT INTO unit (id, name_vi, name_en) VALUES ('upd-del-unit', 'muỗng cũ', 'old spoon')");
        jdbc.update("INSERT INTO cuisine (id, name_vi, name_en) VALUES ('upd-del-cuisine', 'Nhóm cũ', 'Old cuisine')");
        jdbc.update(
                "INSERT INTO ingredient (id, name_vi, name_en, default_available) VALUES ('upd-del-ing', 'Gia vị cũ', 'Old spice', FALSE)");
        jdbc.update("INSERT INTO ingredient_alias (ingredient_id, alias) VALUES ('upd-del-ing', 'alias cũ')");

        ExecutorService pool = Executors.newSingleThreadExecutor();
        try {
            // 1. Unit: real concurrent PUT wins before DELETE executes -> DELETE returns 409 STALE_VERSION
            runCoordinatedDeleteRace(pool, "delete from unit where", () -> {
                try {
                    mvc.perform(put("/api/admin/units/upd-del-unit")
                                    .session(putSession)
                                    .cookie(putCsrf)
                                    .header("X-XSRF-TOKEN", putCsrf.getValue())
                                    .contentType(MediaType.APPLICATION_JSON)
                                    .content("""
                                            {
                                              "name": { "vi": "muỗng mới", "en": "new spoon" },
                                              "version": 0
                                            }
                                            """))
                            .andExpect(status().isOk())
                            .andExpect(jsonPath("$.version").value(1));
                } catch (Exception ex) {
                    throw new RuntimeException(ex);
                }
            });
            mvc.perform(delete("/api/admin/units/upd-del-unit")
                            .session(session)
                            .cookie(csrf)
                            .header("X-XSRF-TOKEN", csrf.getValue()))
                    .andExpect(status().isConflict())
                    .andExpect(jsonPath("$.code").value("STALE_VERSION"));
            sqlHook.clearBeforePrepare();

            var unitRow = jdbc.queryForMap(
                    "SELECT name_vi, name_en, version FROM unit WHERE id = 'upd-del-unit'");
            assertThat(unitRow.get("name_vi")).isEqualTo("muỗng mới");
            assertThat(unitRow.get("name_en")).isEqualTo("new spoon");
            assertThat(((Number) unitRow.get("version")).longValue()).isEqualTo(1L);

            // 2. Cuisine: real concurrent PUT wins before DELETE executes -> DELETE returns 409 STALE_VERSION
            runCoordinatedDeleteRace(pool, "delete from cuisine where", () -> {
                try {
                    mvc.perform(put("/api/admin/cuisines/upd-del-cuisine")
                                    .session(putSession)
                                    .cookie(putCsrf)
                                    .header("X-XSRF-TOKEN", putCsrf.getValue())
                                    .contentType(MediaType.APPLICATION_JSON)
                                    .content("""
                                            {
                                              "name": { "vi": "Nhóm mới", "en": "New cuisine" },
                                              "version": 0
                                            }
                                            """))
                            .andExpect(status().isOk())
                            .andExpect(jsonPath("$.version").value(1));
                } catch (Exception ex) {
                    throw new RuntimeException(ex);
                }
            });
            mvc.perform(delete("/api/admin/cuisines/upd-del-cuisine")
                            .session(session)
                            .cookie(csrf)
                            .header("X-XSRF-TOKEN", csrf.getValue()))
                    .andExpect(status().isConflict())
                    .andExpect(jsonPath("$.code").value("STALE_VERSION"));
            sqlHook.clearBeforePrepare();

            var cuisineRow = jdbc.queryForMap(
                    "SELECT name_vi, name_en, version FROM cuisine WHERE id = 'upd-del-cuisine'");
            assertThat(cuisineRow.get("name_vi")).isEqualTo("Nhóm mới");
            assertThat(cuisineRow.get("name_en")).isEqualTo("New cuisine");
            assertThat(((Number) cuisineRow.get("version")).longValue()).isEqualTo(1L);

            // 3. Ingredient: concurrent version bump rolls back both ingredient and alias deletes -> 409 STALE_VERSION
            runCoordinatedDeleteRace(
                    pool,
                    "delete from ingredient where",
                    () -> jdbc.update(
                            "UPDATE ingredient SET name_vi = 'Gia vị mới', version = version + 1 WHERE id = 'upd-del-ing'"));
            mvc.perform(delete("/api/admin/ingredients/upd-del-ing")
                            .session(session)
                            .cookie(csrf)
                            .header("X-XSRF-TOKEN", csrf.getValue()))
                    .andExpect(status().isConflict())
                    .andExpect(jsonPath("$.code").value("STALE_VERSION"));
            sqlHook.clearBeforePrepare();

            var ingRow = jdbc.queryForMap(
                    "SELECT name_vi, version FROM ingredient WHERE id = 'upd-del-ing'");
            assertThat(ingRow.get("name_vi")).isEqualTo("Gia vị mới");
            assertThat(((Number) ingRow.get("version")).longValue()).isEqualTo(1L);
            assertThat(jdbc.queryForObject(
                            "SELECT COUNT(*) FROM ingredient_alias WHERE ingredient_id = 'upd-del-ing' AND alias = 'alias cũ'",
                            Integer.class))
                    .isEqualTo(1);

            assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM audit_log WHERE action LIKE '%_DELETE'", Integer.class))
                    .isEqualTo(0);
        } finally {
            sqlHook.clearBeforePrepare();
            pool.shutdownNow();
        }
    }

    private void assertAuditBeforeSnapshot(
            String action, String targetType, String targetId, String expectedNameVi, String expectedAlias)
            throws Exception {
        var row = jdbc.queryForMap(
                "SELECT actor, action, target_type, target_id, detail, created_at FROM audit_log WHERE action = ? AND target_id = ?",
                action,
                targetId);
        assertThat(row.get("actor")).isEqualTo("admin");
        assertThat(row.get("target_type")).isEqualTo(targetType);
        assertThat(row.get("created_at")).isNotNull();
        JsonNode detail = objectMapper.readTree((String) row.get("detail"));
        assertThat(detail.get("after").isNull()).isTrue();
        assertThat(detail.get("before").get("id").asText()).isEqualTo(targetId);
        assertThat(detail.get("before").get("nameVi").asText()).isEqualTo(expectedNameVi);
        if (expectedAlias != null) {
            assertThat(detail.get("before").get("aliases").toString()).contains(expectedAlias);
        }
    }
}
