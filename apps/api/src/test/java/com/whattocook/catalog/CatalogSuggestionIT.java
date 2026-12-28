package com.whattocook.catalog;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.whattocook.AbstractPostgresIT;
import com.whattocook.audit.AuditService;
import com.whattocook.catalog.CatalogRepositories.IngredientRepository;
import com.whattocook.catalog.CatalogRepositories.UnitRepository;
import com.whattocook.member.MemberAccount;
import com.whattocook.member.MemberAccountRepository;
import java.net.CookieManager;
import java.net.CookiePolicy;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.ErrorResponseException;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
class CatalogSuggestionIT extends AbstractPostgresIT {

    private static final String MEMBER_PW = "suggestion-test-password-15";

    private static final List<String> DELETE_ORDER = List.of(
            "catalog_suggestion",
            "audit_log",
            "recipe_step",
            "recipe_ingredient",
            "recipe",
            "ingredient_alias",
            "ingredient",
            "unit",
            "cuisine",
            "member_account");

    @LocalServerPort int port;
    @Autowired JdbcTemplate jdbc;
    @Autowired NamedParameterJdbcTemplate namedJdbc;
    @Autowired ObjectMapper json;
    @Autowired MemberAccountRepository members;
    @Autowired PasswordEncoder encoder;
    @Autowired CatalogSuggestionService service;
    @Autowired CatalogSuggestionRateLimiter limiter;
    @Autowired CatalogAdminService catalogAdmin;
    @Autowired IngredientRepository ingredientRepo;
    @Autowired UnitRepository unitRepo;
    @Autowired CatalogValidator catalogValidator;
    @Autowired AuditService auditService;
    @Autowired PlatformTransactionManager txManager;

    private final Map<String, List<Map<String, Object>>> baseline = new LinkedHashMap<>();
    private final List<String> ownedIngredients = new ArrayList<>();
    private final List<String> ownedUnits = new ArrayList<>();
    private final List<String> ownedCuisines = new ArrayList<>();
    private final List<String> ownedRecipes = new ArrayList<>();
    private final List<Long> ownedMembers = new ArrayList<>();
    private String baseIngId;
    private String baseUnitId;
    private String baseCuisineId;
    private String baseRecipeId;
    private long memberA;
    private long memberB;

    record Session(HttpClient client, String token, boolean member) {}

    @BeforeEach
    void setupBaselineAndFixtures() {
        ownedIngredients.clear();
        ownedUnits.clear();
        ownedCuisines.clear();
        ownedRecipes.clear();
        ownedMembers.clear();
        for (String table : DELETE_ORDER) {
            baseline.put(table, jdbc.queryForList("SELECT * FROM " + table));
        }
        String suffix = UUID.randomUUID().toString().substring(0, 8);
        baseCuisineId = "t40-cui-" + suffix;
        baseUnitId = "t40-unit-" + suffix;
        baseIngId = "t40-ing-" + suffix;
        baseRecipeId = "t40-rec-" + suffix;

        jdbc.update("INSERT INTO cuisine (id, name_vi, name_en) VALUES (?, ?, ?)",
                baseCuisineId, "Việt " + suffix, "Vietnamese " + suffix);
        ownedCuisines.add(baseCuisineId);

        jdbc.update("INSERT INTO unit (id, name_vi, name_en) VALUES (?, ?, ?)",
                baseUnitId, "Chén " + suffix, "Cup " + suffix);
        ownedUnits.add(baseUnitId);

        jdbc.update("INSERT INTO ingredient (id, name_vi, name_en, default_available) VALUES (?, ?, ?, FALSE)",
                baseIngId, "Cà chua " + suffix, "Tomato " + suffix);
        ownedIngredients.add(baseIngId);
        jdbc.update("INSERT INTO ingredient_alias (ingredient_id, alias) VALUES (?, ?)",
                baseIngId, "Trái cà " + suffix);

        jdbc.update(
                "INSERT INTO recipe (id, title, language, cuisine_id, servings, status) VALUES (?, ?, 'vi', ?, 2, 'approved')",
                baseRecipeId, "Canh cà " + suffix, baseCuisineId);
        ownedRecipes.add(baseRecipeId);
        jdbc.update(
                "INSERT INTO recipe_ingredient (recipe_id, position, ingredient_id, amount_text, unit_id, role, optional) VALUES (?, 0, ?, '2', ?, 'main', FALSE)",
                baseRecipeId, baseIngId, baseUnitId);
        jdbc.update(
                "INSERT INTO recipe_step (recipe_id, position, content) VALUES (?, 0, 'Nấu chín')",
                baseRecipeId);

        memberA = createMember(true, "Member A " + suffix);
        memberB = createMember(true, "Member B " + suffix);
    }

    @AfterEach
    void restoreBaseline() {
        for (String table : List.of("catalog_suggestion", "audit_log")) {
            var origIds = baseline.get(table).stream().map(r -> r.get("id")).toList();
            for (Object id : jdbc.queryForList("SELECT id FROM " + table, Object.class)) {
                if (!origIds.contains(id)) {
                    jdbc.update("DELETE FROM " + table + " WHERE id = ?", id);
                }
            }
        }
        var origRecipeIds = baseline.get("recipe").stream().map(r -> r.get("id")).toList();
        for (String id : jdbc.queryForList("SELECT id FROM recipe", String.class)) {
            if (!origRecipeIds.contains(id)) {
                jdbc.update("DELETE FROM recipe WHERE id = ?", id);
            }
        }
        var origIngIds = baseline.get("ingredient").stream().map(r -> r.get("id")).toList();
        for (String id : jdbc.queryForList("SELECT id FROM ingredient", String.class)) {
            if (!origIngIds.contains(id)) {
                jdbc.update("DELETE FROM ingredient_alias WHERE ingredient_id = ?", id);
                jdbc.update("DELETE FROM ingredient WHERE id = ?", id);
            }
        }
        var origUnitIds = baseline.get("unit").stream().map(r -> r.get("id")).toList();
        for (String id : jdbc.queryForList("SELECT id FROM unit", String.class)) {
            if (!origUnitIds.contains(id)) {
                jdbc.update("DELETE FROM unit WHERE id = ?", id);
            }
        }
        var origCuisineIds = baseline.get("cuisine").stream().map(r -> r.get("id")).toList();
        for (String id : jdbc.queryForList("SELECT id FROM cuisine", String.class)) {
            if (!origCuisineIds.contains(id)) {
                jdbc.update("DELETE FROM cuisine WHERE id = ?", id);
            }
        }
        var origMemberIds = baseline.get("member_account").stream().map(r -> r.get("id")).toList();
        for (Object id : jdbc.queryForList("SELECT id FROM member_account", Object.class)) {
            if (!origMemberIds.contains(id)) {
                jdbc.update("DELETE FROM member_account WHERE id = ?", id);
            }
        }

        for (String table : DELETE_ORDER) {
            assertThat(jdbc.queryForList("SELECT * FROM " + table))
                    .as("baseline restored for %s", table)
                    .containsExactlyInAnyOrderElementsOf(baseline.get(table));
        }
    }

    private long createMember(boolean verified, String displayName) {
        MemberAccount account = new MemberAccount(
                UUID.randomUUID() + "@example.test", displayName, "vi", Instant.now());
        if (verified) {
            account.activateWithPassword(encoder.encode(MEMBER_PW), Instant.now());
        }
        long id = members.saveAndFlush(account).getId();
        ownedMembers.add(id);
        return id;
    }

    private HttpResponse<String> send(Session session, String method, String path, Object body) throws Exception {
        String payload = body == null ? null : (body instanceof String s ? s : json.writeValueAsString(body));
        return sendRaw(session, method, path, "application/json", payload);
    }

    private HttpResponse<String> sendRaw(
            Session session, String method, String path, String contentType, String rawBody) throws Exception {
        HttpRequest.Builder builder = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + path));
        if (session != null && session.token() != null) {
            builder.header(session.member() ? "X-MEMBER-XSRF-TOKEN" : "X-XSRF-TOKEN", session.token());
        }
        if (contentType != null) {
            builder.header("Content-Type", contentType);
        }
        builder.method(
                method,
                rawBody == null ? HttpRequest.BodyPublishers.noBody() : HttpRequest.BodyPublishers.ofString(rawBody));
        HttpClient client = session == null ? HttpClient.newHttpClient() : session.client();
        return client.send(builder.build(), HttpResponse.BodyHandlers.ofString());
    }

    private Session loginMember(long memberId) throws Exception {
        HttpClient client = HttpClient.newBuilder()
                .cookieHandler(new CookieManager(null, CookiePolicy.ACCEPT_ALL))
                .build();
        HttpResponse<String> csrf = send(new Session(client, null, true), "GET", "/api/member/csrf", null);
        String token = json.readTree(csrf.body()).get("token").asText();
        Session session = new Session(client, token, true);
        String email = members.findById(memberId).orElseThrow().getEmailCanonical();
        HttpResponse<String> login = send(
                session, "POST", "/api/member/login", Map.of("email", email, "password", MEMBER_PW));
        assertThat(login.statusCode()).as(login.body()).isEqualTo(200);
        return session;
    }

    private Session loginAdmin() throws Exception {
        HttpClient client = HttpClient.newBuilder()
                .cookieHandler(new CookieManager(null, CookiePolicy.ACCEPT_ALL))
                .build();
        HttpResponse<String> csrf = send(new Session(client, null, false), "GET", "/api/auth/csrf", null);
        String token = json.readTree(csrf.body()).get("token").asText();
        Session session = new Session(client, token, false);
        HttpResponse<String> login = send(
                session,
                "POST",
                "/api/auth/login",
                Map.of("username", "admin", "password", DEFAULT_IT_LOGIN_VALUE));
        assertThat(login.statusCode()).as(login.body()).isEqualTo(200);
        return session;
    }

    @Test
    void ac1AndAc2SubmitValidationCollisionsIdempotencyAndMissingTargets() throws Exception {
        Session mA = loginMember(memberA);
        Session mB = loginMember(memberB);
        String suffix = baseIngId.substring("t40-ing-".length());

        // AC1: valid new_ingredient -> 201 open, public catalog unchanged
        String carrotVi = "Cà rốt " + suffix;
        String carrotEn = "Carrot " + suffix;
        HttpResponse<String> created = send(
                mA, "POST", "/api/member/suggestions/ingredients", Map.of("nameVi", "  " + carrotVi + "  ", "nameEn", carrotEn));
        assertThat(created.statusCode()).isEqualTo(201);
        assertThat(created.headers().firstValue("Cache-Control")).contains("no-store");
        JsonNode createdJson = json.readTree(created.body());
        long firstId = createdJson.get("id").asLong();
        assertThat(createdJson.get("status").asText()).isEqualTo("open");
        assertThat(createdJson.get("kind").asText()).isEqualTo("new_ingredient");

        String catalogBody = send(null, "GET", "/api/public/catalog", null).body();
        assertThat(catalogBody).doesNotContain(carrotVi);

        // Idempotent duplicate open by same member -> 200 same id, no new row
        HttpResponse<String> dupSame = send(
                mA, "POST", "/api/member/suggestions/ingredients",
                Map.of("nameVi", carrotVi.toLowerCase(), "nameEn", carrotEn));
        assertThat(dupSame.statusCode()).isEqualTo(200);
        assertThat(json.readTree(dupSame.body()).get("id").asLong()).isEqualTo(firstId);

        // Different member submitting same value -> 201 new row
        HttpResponse<String> otherMember = send(
                mB, "POST", "/api/member/suggestions/ingredients", Map.of("nameVi", carrotVi, "nameEn", carrotEn));
        assertThat(otherMember.statusCode()).isEqualTo(201);
        assertThat(json.readTree(otherMember.body()).get("id").asLong()).isNotEqualTo(firstId);

        // AC1: colliding with existing VI, EN, or alias -> 400 ALREADY_EXISTS + existingId only
        for (Map<String, String> colliding : List.of(
                Map.of("nameVi", "cà  chua " + suffix, "nameEn", "Unique EN " + suffix),
                Map.of("nameVi", "Unique VI " + suffix, "nameEn", "TOMATO " + suffix),
                Map.of("nameVi", "Trái   cà " + suffix, "nameEn", "Unique EN2 " + suffix))) {
            HttpResponse<String> res = send(mA, "POST", "/api/member/suggestions/ingredients", colliding);
            assertThat(res.statusCode()).as(res.body()).isEqualTo(400);
            JsonNode err = json.readTree(res.body());
            assertThat(err.get("code").asText()).isEqualTo("ALREADY_EXISTS");
            assertThat(err.get("existingId").asText()).isEqualTo(baseIngId);
            assertThat(res.body()).doesNotContain("Trái cà");
        }

        // Empty, control/format, extra field, >150 code points -> 400
        assertThat(json.readTree(send(mA, "POST", "/api/member/suggestions/ingredients",
                Map.of("nameVi", "   ", "nameEn", "Valid")).body()).get("code").asText()).isEqualTo("EMPTY_VALUE");
        assertThat(send(mA, "POST", "/api/member/suggestions/ingredients",
                Map.of("nameVi", "Bad\u200BName", "nameEn", "Valid")).statusCode()).isEqualTo(400);
        assertThat(send(mA, "POST", "/api/member/suggestions/ingredients",
                Map.of("nameVi", "Ok", "nameEn", "Ok", "extra", true)).statusCode()).isEqualTo(400);
        assertThat(send(mA, "POST", "/api/member/suggestions/ingredients",
                Map.of("nameVi", "a".repeat(151), "nameEn", "Ok")).statusCode()).isEqualTo(400);

        // AC2: rename ingredient & unit
        HttpResponse<String> renameIng = send(
                mA, "POST", "/api/member/suggestions/ingredients/" + baseIngId + "/rename",
                Map.of("lang", "vi", "value", "Cà chua bi " + suffix));
        assertThat(renameIng.statusCode()).isEqualTo(201);
        assertThat(json.readTree(renameIng.body()).get("kind").asText()).isEqualTo("rename_ingredient");

        HttpResponse<String> renameUnit = send(
                mA, "POST", "/api/member/suggestions/units/" + baseUnitId + "/rename",
                Map.of("lang", "en", "value", "Bowl " + suffix));
        assertThat(renameUnit.statusCode()).isEqualTo(201);
        assertThat(json.readTree(renameUnit.body()).get("kind").asText()).isEqualTo("rename_unit");

        // Catalog still unchanged before approval
        assertThat(ingredientRepo.findById(baseIngId).orElseThrow().getNameVi()).isEqualTo("Cà chua " + suffix);
        assertThat(unitRepo.findById(baseUnitId).orElseThrow().getNameEn()).isEqualTo("Cup " + suffix);

        // NO_CHANGE, EMPTY_VALUE, invalid lang, >100 unit, missing target 404
        assertThat(json.readTree(send(mA, "POST", "/api/member/suggestions/ingredients/" + baseIngId + "/rename",
                Map.of("lang", "vi", "value", "  CÀ  CHUA " + suffix + " ")).body()).get("code").asText())
                .isEqualTo("NO_CHANGE");
        assertThat(json.readTree(send(mA, "POST", "/api/member/suggestions/units/" + baseUnitId + "/rename",
                Map.of("lang", "en", "value", "   ")).body()).get("code").asText())
                .isEqualTo("EMPTY_VALUE");
        assertThat(send(mA, "POST", "/api/member/suggestions/units/" + baseUnitId + "/rename",
                Map.of("lang", "fr", "value", "Tasse")).statusCode()).isEqualTo(400);
        assertThat(send(mA, "POST", "/api/member/suggestions/units/" + baseUnitId + "/rename",
                Map.of("lang", "en", "value", "u".repeat(101))).statusCode()).isEqualTo(400);
        assertThat(send(mA, "POST", "/api/member/suggestions/ingredients/nonexistent-id/rename",
                Map.of("lang", "vi", "value", "Mới")).statusCode()).isEqualTo(404);
        assertThat(send(mA, "POST", "/api/member/suggestions/units/nonexistent-id/rename",
                Map.of("lang", "en", "value", "New")).statusCode()).isEqualTo(404);
    }

    @Test
    void ac3Ac4Ac5Ac6ApprovalRejectObsoleteCascadeStaleRecipeMatchingAndMemberIsolation() throws Exception {
        Session mA = loginMember(memberA);
        Session mB = loginMember(memberB);
        Session admin = loginAdmin();
        String suffix = baseIngId.substring("t40-ing-".length());

        // 1) new_ingredient: A and B submit identical; C (reuse A with another or separate) — let's test B & A identical + A different
        long sNewA = json.readTree(send(mA, "POST", "/api/member/suggestions/ingredients",
                Map.of("nameVi", "Gừng tươi " + suffix, "nameEn", "Fresh Ginger " + suffix)).body()).get("id").asLong();
        long sNewB = json.readTree(send(mB, "POST", "/api/member/suggestions/ingredients",
                Map.of("nameVi", "gừng tươi " + suffix, "nameEn", "fresh ginger " + suffix)).body()).get("id").asLong();
        long memberC = createMember(true, "Member C " + suffix);
        Session mC = loginMember(memberC);
        long sNewOtherEn = json.readTree(send(mC, "POST", "/api/member/suggestions/ingredients",
                Map.of("nameVi", "Gừng tươi " + suffix, "nameEn", "Ginger Root " + suffix)).body()).get("id").asLong();

        // Admin detail shows duplicateOpenCount=2 for sNewA and stale=false
        HttpResponse<String> detailRes = send(admin, "GET", "/api/admin/suggestions/" + sNewA, null);
        assertThat(detailRes.statusCode()).isEqualTo(200);
        JsonNode detailJson = json.readTree(detailRes.body());
        assertThat(detailJson.get("duplicateOpenCount").asLong()).isEqualTo(2);
        assertThat(detailJson.get("stale").asBoolean()).isFalse();
        assertThat(detailJson.get("submitter").get("displayName").asText()).isEqualTo("Member A " + suffix);

        // Accept sNewA -> creates ingredient (defaultAvailable=false), sNewB auto-accepted with same approvedValue, sNewOtherEn -> obsolete
        HttpResponse<String> acceptNew = send(admin, "POST", "/api/admin/suggestions/" + sNewA + "/decision",
                Map.of("decision", "accept"));
        assertThat(acceptNew.statusCode()).as(acceptNew.body()).isEqualTo(200);
        String createdIngId = json.readTree(acceptNew.body()).get("createdTargetId").asText();
        assertThat(ingredientRepo.findById(createdIngId).orElseThrow().isDefaultAvailable()).isFalse();

        // Verify sNewB is accepted with same approvedValue and sNewOtherEn is obsolete
        JsonNode bMine = json.readTree(send(mB, "GET", "/api/member/suggestions", null).body());
        assertThat(bMine.get("items").get(0).get("status").asText()).isEqualTo("accepted");
        assertThat(bMine.get("items").get(0).get("approvedValue").asText())
                .isEqualTo("Gừng tươi " + suffix + " / Fresh Ginger " + suffix);
        assertThat(bMine.get("items").get(0).get("decisionNote").isNull()).isTrue();
        assertThat(bMine.toString()).doesNotContain("admin");

        JsonNode cMine = json.readTree(send(mC, "GET", "/api/member/suggestions", null).body());
        assertThat(cMine.get("items").get(0).get("status").asText()).isEqualTo("obsolete");
        assertThat(cMine.get("items").get(0).get("approvedValue").isNull()).isTrue();

        // 2) rename_ingredient cascade + recipe link & matching preserved (AC5)
        String renamedVi = "Cà chua hữu cơ " + suffix;
        long sRen1 = json.readTree(send(mA, "POST", "/api/member/suggestions/ingredients/" + baseIngId + "/rename",
                Map.of("lang", "vi", "value", renamedVi)).body()).get("id").asLong();
        long sRen2 = json.readTree(send(mB, "POST", "/api/member/suggestions/ingredients/" + baseIngId + "/rename",
                Map.of("lang", "vi", "value", renamedVi.toLowerCase())).body()).get("id").asLong();
        long sRen3 = json.readTree(send(mC, "POST", "/api/member/suggestions/ingredients/" + baseIngId + "/rename",
                Map.of("lang", "vi", "value", "Cà chua đỏ " + suffix)).body()).get("id").asLong();

        assertThat(send(admin, "POST", "/api/admin/suggestions/" + sRen1 + "/decision",
                Map.of("decision", "accept")).statusCode()).isEqualTo(200);

        // Only VI changed, EN untouched, ID untouched
        var updatedIng = ingredientRepo.findByIdWithAliases(baseIngId).orElseThrow();
        assertThat(updatedIng.getNameVi()).isEqualTo(renamedVi);
        assertThat(updatedIng.getNameEn()).isEqualTo("Tomato " + suffix);
        assertThat(updatedIng.getVersion()).isEqualTo(1L);

        // AC5: recipe still links to baseIngId and matching still finds baseRecipeId
        assertThat(jdbc.queryForObject(
                "SELECT ingredient_id FROM recipe_ingredient WHERE recipe_id = ?", String.class, baseRecipeId))
                .isEqualTo(baseIngId);
        HttpResponse<String> matchRes = send(
                null, "POST", "/api/public/recipes/match", Map.of("available", List.of(baseIngId)));
        assertThat(matchRes.statusCode()).as(matchRes.body()).isEqualTo(200);
        assertThat(matchRes.body()).contains(baseRecipeId);
        HttpResponse<String> recipeRes = send(null, "GET", "/api/public/recipes/" + baseRecipeId, null);
        assertThat(recipeRes.statusCode()).isEqualTo(200);
        assertThat(recipeRes.body()).contains(renamedVi);

        // Check cascade results: sRen2 accepted, sRen3 obsolete; ALREADY_DECIDED 409 on sRen3
        assertThat(jdbc.queryForObject("SELECT status FROM catalog_suggestion WHERE id = ?", String.class, sRen2))
                .isEqualTo("accepted");
        assertThat(jdbc.queryForObject("SELECT status FROM catalog_suggestion WHERE id = ?", String.class, sRen3))
                .isEqualTo("obsolete");
        HttpResponse<String> alreadyDecided = send(
                admin, "POST", "/api/admin/suggestions/" + sRen3 + "/decision", Map.of("decision", "accept"));
        assertThat(alreadyDecided.statusCode()).isEqualTo(409);
        assertThat(json.readTree(alreadyDecided.body()).get("code").asText()).isEqualTo("ALREADY_DECIDED");

        // 3) rename_unit + STALE 409 (AC4, Q09)
        long sUnitStale = json.readTree(send(mA, "POST", "/api/member/suggestions/units/" + baseUnitId + "/rename",
                Map.of("lang", "vi", "value", "Bát " + suffix)).body()).get("id").asLong();
        // Admin modifies unit directly -> version bumps 0 -> 1
        var unitBefore = catalogAdmin.getUnit(baseUnitId);
        catalogAdmin.updateUnit("admin", baseUnitId, new CatalogAdminController.RefAdminRequest(
                baseUnitId, new CatalogAdminController.LocalizedNameInput("Tô " + suffix, unitBefore.name().en()), unitBefore.version()));

        JsonNode staleDetail = json.readTree(send(admin, "GET", "/api/admin/suggestions/" + sUnitStale, null).body());
        assertThat(staleDetail.get("stale").asBoolean()).isTrue();
        HttpResponse<String> staleAccept = send(
                admin, "POST", "/api/admin/suggestions/" + sUnitStale + "/decision", Map.of("decision", "accept"));
        assertThat(staleAccept.statusCode()).isEqualTo(409);
        JsonNode staleJson = json.readTree(staleAccept.body());
        assertThat(staleJson.get("code").asText()).isEqualTo("STALE");
        assertThat(staleJson.get("current").get("nameVi").asText()).isEqualTo("Tô " + suffix);
        // Suggestion stayed open; admin marks obsolete; member can re-submit!
        assertThat(send(admin, "POST", "/api/admin/suggestions/" + sUnitStale + "/obsolete", null).statusCode())
                .isEqualTo(200);
        assertThat(send(admin, "POST", "/api/admin/suggestions/" + sUnitStale + "/obsolete", null).statusCode())
                .isEqualTo(409);

        // Re-submit & accept rename_unit
        long sUnitFresh = json.readTree(send(mA, "POST", "/api/member/suggestions/units/" + baseUnitId + "/rename",
                Map.of("lang", "vi", "value", "Bát " + suffix)).body()).get("id").asLong();
        assertThat(send(admin, "POST", "/api/admin/suggestions/" + sUnitFresh + "/decision",
                Map.of("decision", "accept")).statusCode()).isEqualTo(200);
        assertThat(unitRepo.findById(baseUnitId).orElseThrow().getNameVi()).isEqualTo("Bát " + suffix);

        // 4) Late ALREADY_EXISTS 409 on new_ingredient when another ingredient with same name was added before accept
        long sLateA = json.readTree(send(mA, "POST", "/api/member/suggestions/ingredients",
                Map.of("nameVi", "Tỏi băm " + suffix, "nameEn", "Minced Garlic " + suffix)).body()).get("id").asLong();
        catalogAdmin.createIngredient("admin", new CatalogAdminController.IngredientAdminRequest(
                "t40-late-" + suffix,
                new CatalogAdminController.LocalizedNameInput("Tỏi băm " + suffix, "Minced Garlic " + suffix),
                List.of(),
                false,
                null));
        HttpResponse<String> lateConflict = send(
                admin, "POST", "/api/admin/suggestions/" + sLateA + "/decision", Map.of("decision", "accept"));
        assertThat(lateConflict.statusCode()).isEqualTo(409);
        assertThat(json.readTree(lateConflict.body()).get("code").asText()).isEqualTo("ALREADY_EXISTS");
        assertThat(json.readTree(lateConflict.body()).get("current").get("id").asText()).isEqualTo("t40-late-" + suffix);
        // Suggestion stays open; reject requires note (1..500) and affects ONLY sLateA
        assertThat(send(admin, "POST", "/api/admin/suggestions/" + sLateA + "/decision",
                Map.of("decision", "reject")).statusCode()).isEqualTo(400);
        assertThat(send(admin, "POST", "/api/admin/suggestions/" + sLateA + "/decision",
                Map.of("decision", "reject", "note", "Đã có sẵn")).statusCode()).isEqualTo(200);

        // Member A sees decisionNote ONLY on rejected item, approvedValue ONLY on accepted items
        JsonNode aList = json.readTree(send(mA, "GET", "/api/member/suggestions?size=20", null).body());
        assertThat(aList.get("items").size()).isEqualTo(5);
        for (JsonNode item : aList.get("items")) {
            String st = item.get("status").asText();
            if ("rejected".equals(st)) {
                assertThat(item.get("decisionNote").asText()).isEqualTo("Đã có sẵn");
                assertThat(item.get("approvedValue").isNull()).isTrue();
            } else if ("accepted".equals(st)) {
                assertThat(item.get("decisionNote").isNull()).isTrue();
                assertThat(item.get("approvedValue").asText()).isNotBlank();
            } else {
                assertThat(item.get("decisionNote").isNull()).isTrue();
                assertThat(item.get("approvedValue").isNull()).isTrue();
            }
        }
    }

    @Test
    void concurrentAdminDecisionsHaveSingleWinnerForAcceptAcceptAndAcceptReject() throws Exception {
        Session mA = loginMember(memberA);
        Session mB = loginMember(memberB);
        Session admin1 = loginAdmin();
        Session admin2 = loginAdmin();
        String suffix = baseIngId.substring("t40-ing-".length());

        // Case 1: two admins concurrently accept the same suggestion
        long s1 = json.readTree(send(mA, "POST", "/api/member/suggestions/ingredients",
                Map.of("nameVi", "Hành tím " + suffix, "nameEn", "Shallot " + suffix)).body()).get("id").asLong();
        try (var pool = Executors.newFixedThreadPool(2)) {
            var gate = new CountDownLatch(1);
            Callable<Integer> c1 = () -> {
                gate.await();
                return send(admin1, "POST", "/api/admin/suggestions/" + s1 + "/decision",
                        Map.of("decision", "accept")).statusCode();
            };
            Callable<Integer> c2 = () -> {
                gate.await();
                return send(admin2, "POST", "/api/admin/suggestions/" + s1 + "/decision",
                        Map.of("decision", "accept")).statusCode();
            };
            var f1 = pool.submit(c1);
            var f2 = pool.submit(c2);
            gate.countDown();
            assertThat(List.of(f1.get(20, TimeUnit.SECONDS), f2.get(20, TimeUnit.SECONDS)))
                    .containsExactlyInAnyOrder(200, 409);
        }

        // Case 2: concurrent accept vs reject on same suggestion
        long s2 = json.readTree(send(mB, "POST", "/api/member/suggestions/units/" + baseUnitId + "/rename",
                Map.of("lang", "en", "value", "Bowl Concurrency " + suffix)).body()).get("id").asLong();
        try (var pool = Executors.newFixedThreadPool(2)) {
            var gate = new CountDownLatch(1);
            Callable<Integer> acceptCall = () -> {
                gate.await();
                return send(admin1, "POST", "/api/admin/suggestions/" + s2 + "/decision",
                        Map.of("decision", "accept")).statusCode();
            };
            Callable<Integer> rejectCall = () -> {
                gate.await();
                return send(admin2, "POST", "/api/admin/suggestions/" + s2 + "/decision",
                        Map.of("decision", "reject", "note", "Không đạt")).statusCode();
            };
            var f1 = pool.submit(acceptCall);
            var f2 = pool.submit(rejectCall);
            gate.countDown();
            assertThat(List.of(f1.get(20, TimeUnit.SECONDS), f2.get(20, TimeUnit.SECONDS)))
                    .containsExactlyInAnyOrder(200, 409);
        }

        // Case 3: concurrent accept of two DIFFERENT open new_ingredient suggestions with identical names
        long s3a = json.readTree(send(mA, "POST", "/api/member/suggestions/ingredients",
                Map.of("nameVi", "Nghệ tươi " + suffix, "nameEn", "Turmeric " + suffix)).body()).get("id").asLong();
        long s3b = json.readTree(send(mB, "POST", "/api/member/suggestions/ingredients",
                Map.of("nameVi", "nghệ tươi " + suffix, "nameEn", "turmeric " + suffix)).body()).get("id").asLong();
        try (var pool = Executors.newFixedThreadPool(2)) {
            var gate = new CountDownLatch(1);
            Callable<Integer> c1 = () -> {
                gate.await();
                return send(admin1, "POST", "/api/admin/suggestions/" + s3a + "/decision",
                        Map.of("decision", "accept")).statusCode();
            };
            Callable<Integer> c2 = () -> {
                gate.await();
                return send(admin2, "POST", "/api/admin/suggestions/" + s3b + "/decision",
                        Map.of("decision", "accept")).statusCode();
            };
            var f1 = pool.submit(c1);
            var f2 = pool.submit(c2);
            gate.countDown();
            assertThat(List.of(f1.get(20, TimeUnit.SECONDS), f2.get(20, TimeUnit.SECONDS)))
                    .containsExactlyInAnyOrder(200, 409);
        }
    }

    @Test
    void auditFailureRollsBackCatalogMutationAndSuggestionState() throws Exception {
        Session mA = loginMember(memberA);
        Session mB = loginMember(memberB);
        long memberC = createMember(true, "Member C Rollback");
        Session mC = loginMember(memberC);
        Session admin = loginAdmin();
        String suffix = baseIngId.substring("t40-ing-".length());

        // 1) new_ingredient: fail specifically on SUGGESTION_ACCEPT audit AFTER ingredient + cascade updates
        String newVi = "Nghệ rollback " + suffix;
        String newEn = "Turmeric rollback " + suffix;
        long sNewMain = submitAndGetId(mA, "/api/member/suggestions/ingredients",
                Map.of("nameVi", newVi, "nameEn", newEn));
        long sNewCascadeAccept = submitAndGetId(mB, "/api/member/suggestions/ingredients",
                Map.of("nameVi", newVi.toLowerCase(), "nameEn", newEn.toLowerCase()));
        long sNewCascadeObsolete = submitAndGetId(mC, "/api/member/suggestions/ingredients",
                Map.of("nameVi", newVi, "nameEn", "Different En " + suffix));

        assertAuditAcceptFailureRollsBackEverything(
                admin,
                sNewMain,
                List.of(sNewMain, sNewCascadeAccept, sNewCascadeObsolete),
                "EXISTS (SELECT 1 FROM ingredient WHERE name_vi = '" + newVi + "') "
                        + "AND (SELECT status FROM catalog_suggestion WHERE id = " + sNewMain + ") = 'accepted' "
                        + "AND (SELECT status FROM catalog_suggestion WHERE id = " + sNewCascadeAccept + ") = 'accepted' "
                        + "AND (SELECT status FROM catalog_suggestion WHERE id = " + sNewCascadeObsolete + ") = 'obsolete'");
        assertThat(jdbc.queryForObject(
                "SELECT COUNT(*) FROM ingredient WHERE name_vi = ? OR name_en = ?",
                Integer.class, newVi, newEn)).isZero();

        // 2) rename_ingredient: fail specifically on SUGGESTION_ACCEPT audit AFTER rename + version bump + cascade updates
        String renIngVi = "Cà rollback " + suffix;
        long sIngMain = submitAndGetId(mA, "/api/member/suggestions/ingredients/" + baseIngId + "/rename",
                Map.of("lang", "vi", "value", renIngVi));
        long sIngCascadeAccept = submitAndGetId(mB, "/api/member/suggestions/ingredients/" + baseIngId + "/rename",
                Map.of("lang", "vi", "value", renIngVi.toLowerCase()));
        long sIngCascadeObsolete = submitAndGetId(mC, "/api/member/suggestions/ingredients/" + baseIngId + "/rename",
                Map.of("lang", "vi", "value", "Cà khác " + suffix));

        assertAuditAcceptFailureRollsBackEverything(
                admin,
                sIngMain,
                List.of(sIngMain, sIngCascadeAccept, sIngCascadeObsolete),
                "EXISTS (SELECT 1 FROM ingredient WHERE id = '" + baseIngId + "' AND name_vi = '" + renIngVi
                        + "' AND version = 1) "
                        + "AND (SELECT status FROM catalog_suggestion WHERE id = " + sIngMain + ") = 'accepted' "
                        + "AND (SELECT status FROM catalog_suggestion WHERE id = " + sIngCascadeAccept + ") = 'accepted' "
                        + "AND (SELECT status FROM catalog_suggestion WHERE id = " + sIngCascadeObsolete + ") = 'obsolete'");
        var ingAfter = ingredientRepo.findById(baseIngId).orElseThrow();
        assertThat(ingAfter.getNameVi()).isEqualTo("Cà chua " + suffix);
        assertThat(ingAfter.getNameEn()).isEqualTo("Tomato " + suffix);
        assertThat(ingAfter.getVersion()).isEqualTo(0L);

        // 3) rename_unit: fail specifically on SUGGESTION_ACCEPT audit AFTER unit rename + version bump + cascade updates
        String renUnitEn = "Goblet rollback " + suffix;
        long sUnitMain = submitAndGetId(mA, "/api/member/suggestions/units/" + baseUnitId + "/rename",
                Map.of("lang", "en", "value", renUnitEn));
        long sUnitCascadeAccept = submitAndGetId(mB, "/api/member/suggestions/units/" + baseUnitId + "/rename",
                Map.of("lang", "en", "value", renUnitEn.toLowerCase()));
        long sUnitCascadeObsolete = submitAndGetId(mC, "/api/member/suggestions/units/" + baseUnitId + "/rename",
                Map.of("lang", "en", "value", "Mug rollback " + suffix));

        assertAuditAcceptFailureRollsBackEverything(
                admin,
                sUnitMain,
                List.of(sUnitMain, sUnitCascadeAccept, sUnitCascadeObsolete),
                "EXISTS (SELECT 1 FROM unit WHERE id = '" + baseUnitId + "' AND name_en = '" + renUnitEn
                        + "' AND version = 1) "
                        + "AND (SELECT status FROM catalog_suggestion WHERE id = " + sUnitMain + ") = 'accepted' "
                        + "AND (SELECT status FROM catalog_suggestion WHERE id = " + sUnitCascadeAccept + ") = 'accepted' "
                        + "AND (SELECT status FROM catalog_suggestion WHERE id = " + sUnitCascadeObsolete + ") = 'obsolete'");
        var unitAfter = unitRepo.findById(baseUnitId).orElseThrow();
        assertThat(unitAfter.getNameVi()).isEqualTo("Chén " + suffix);
        assertThat(unitAfter.getNameEn()).isEqualTo("Cup " + suffix);
        assertThat(unitAfter.getVersion()).isEqualTo(0L);
    }

    private long submitAndGetId(Session memberSession, String path, Map<String, Object> body) throws Exception {
        HttpResponse<String> res = send(memberSession, "POST", path, body);
        assertThat(res.statusCode()).as(res.body()).isEqualTo(201);
        return json.readTree(res.body()).get("id").asLong();
    }

    private void assertAuditAcceptFailureRollsBackEverything(
            Session admin, long mainSuggestionId, List<Long> allSuggestionIds, String inTxConditionSql)
            throws Exception {
        long auditCountBefore = jdbc.queryForObject("SELECT COUNT(*) FROM audit_log", Long.class);
        jdbc.execute(
                """
                CREATE OR REPLACE FUNCTION fn_t40_fail_accept_audit() RETURNS trigger AS $$
                BEGIN
                    IF NEW.action = 'SUGGESTION_ACCEPT' AND (%s) THEN
                        RAISE EXCEPTION 't40_forced_suggestion_accept_audit_failure';
                    END IF;
                    RETURN NEW;
                END;
                $$ LANGUAGE plpgsql
                """.formatted(inTxConditionSql));
        jdbc.execute(
                """
                CREATE TRIGGER trg_t40_fail_accept_audit
                BEFORE INSERT ON audit_log
                FOR EACH ROW
                EXECUTE FUNCTION fn_t40_fail_accept_audit()
                """);
        try {
            HttpResponse<String> res = send(
                    admin,
                    "POST",
                    "/api/admin/suggestions/" + mainSuggestionId + "/decision",
                    Map.of("decision", "accept"));
            assertThat(res.statusCode()).as("SUGGESTION_ACCEPT audit must fail and return 500: %s", res.body())
                    .isEqualTo(500);

            for (long id : allSuggestionIds) {
                Map<String, Object> row = jdbc.queryForMap(
                        "SELECT status, approved_value, resolved_by, resolved_at FROM catalog_suggestion WHERE id = ?",
                        id);
                assertThat(row.get("status")).isEqualTo("open");
                assertThat(row.get("approved_value")).isNull();
                assertThat(row.get("resolved_by")).isNull();
                assertThat(row.get("resolved_at")).isNull();
            }
            assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM audit_log", Long.class))
                    .isEqualTo(auditCountBefore);
        } finally {
            jdbc.execute("DROP TRIGGER IF EXISTS trg_t40_fail_accept_audit ON audit_log");
            jdbc.execute("DROP FUNCTION IF EXISTS fn_t40_fail_accept_audit()");
        }
    }

    @Test
    void rateLimiterAndOpenCapIgnoreValidationErrorsAnd404AndIdempotency() throws Exception {
        var customLimiter = new CatalogSuggestionRateLimiter(Clock.systemUTC(), 1, 2, 100);
        var customService = new CatalogSuggestionService(
                namedJdbc, ingredientRepo, unitRepo, catalogValidator, catalogAdmin,
                auditService, customLimiter, json, 50);
        var tx = new TransactionTemplate(txManager);

        // 400 and 404 do not consume bucket
        assertThatThrownBy(() -> tx.execute(t -> customService.submitNewIngredient(
                memberA, Map.of("nameVi", "  ", "nameEn", "Ok")))).isInstanceOf(ErrorResponseException.class);
        assertThatThrownBy(() -> tx.execute(t -> customService.submitRename(
                memberA, CatalogSuggestionService.KIND_RENAME_UNIT, "missing-unit", Map.of("lang", "vi", "value", "Mới"))))
                .isInstanceOf(ErrorResponseException.class);

        String suffix = baseIngId.substring("t40-ing-".length());
        var first = tx.execute(t -> customService.submitNewIngredient(
                memberA, Map.of("nameVi", "T1 " + suffix, "nameEn", "T1 " + suffix)));
        assertThat(first.created()).isTrue();
        // Idempotent duplicate does not consume bucket
        var dup = tx.execute(t -> customService.submitNewIngredient(
                memberA, Map.of("nameVi", "t1 " + suffix, "nameEn", "T1 " + suffix)));
        assertThat(dup.created()).isFalse();

        // 2nd distinct suggestion within the same hour -> 429 + Retry-After
        assertThatThrownBy(() -> tx.execute(t -> customService.submitNewIngredient(
                memberA, Map.of("nameVi", "T2 " + suffix, "nameEn", "T2 " + suffix))))
                .isInstanceOfSatisfying(ErrorResponseException.class, e -> {
                    assertThat(e.getStatusCode().value()).isEqualTo(429);
                    assertThat(e.getHeaders().getFirst("Retry-After")).isNotBlank();
                });

        // Advance clock by 61 minutes -> 2nd succeeds, then 3rd fails on daily cap = 2
        Instant t1 = Instant.now().plus(Duration.ofMinutes(61));
        ReflectionTestUtils.setField(customLimiter, "clock", Clock.fixed(t1, ZoneOffset.UTC));
        assertThat(tx.execute(t -> customService.submitNewIngredient(
                memberA, Map.of("nameVi", "T2 " + suffix, "nameEn", "T2 " + suffix))).created()).isTrue();

        Instant t2 = t1.plus(Duration.ofMinutes(61));
        ReflectionTestUtils.setField(customLimiter, "clock", Clock.fixed(t2, ZoneOffset.UTC));
        assertThatThrownBy(() -> tx.execute(t -> customService.submitNewIngredient(
                memberA, Map.of("nameVi", "T3 " + suffix, "nameEn", "T3 " + suffix))))
                .isInstanceOfSatisfying(ErrorResponseException.class, e -> {
                    assertThat(e.getStatusCode().value()).isEqualTo(429);
                    assertThat(e.getHeaders().getFirst("Retry-After")).isNotBlank();
                });

        // Open cap = 50 on memberB
        var generousLimiter = new CatalogSuggestionRateLimiter(Clock.systemUTC(), 100, 100, 100);
        var capService = new CatalogSuggestionService(
                namedJdbc, ingredientRepo, unitRepo, catalogValidator, catalogAdmin,
                auditService, generousLimiter, json, 50);
        for (int i = 0; i < 50; i++) {
            int idx = i;
            assertThat(tx.execute(t -> capService.submitNewIngredient(
                    memberB, Map.of("nameVi", "Cap " + idx + " " + suffix, "nameEn", "Cap " + idx + " " + suffix))).created())
                    .isTrue();
        }
        assertThatThrownBy(() -> tx.execute(t -> capService.submitNewIngredient(
                memberB, Map.of("nameVi", "Cap 51 " + suffix, "nameEn", "Cap 51 " + suffix))))
                .isInstanceOfSatisfying(ErrorResponseException.class, e -> {
                    assertThat(e.getStatusCode().value()).isEqualTo(429);
                    assertThat(e.getBody().getProperties()).containsEntry("code", "TOO_MANY_OPEN_SUGGESTIONS");
                    assertThat(e.getHeaders().getFirst("Retry-After")).isNotBlank();
                });
    }

    @Test
    void keysetPaginationHandlesExactTimestampTiesAndBothQueueDirections() throws Exception {
        Session mA = loginMember(memberA);
        Session admin = loginAdmin();
        String suffix = baseIngId.substring("t40-ing-".length());

        List<Long> openIds = new ArrayList<>();
        for (int i = 0; i < 5; i++) {
            long id = json.readTree(send(mA, "POST", "/api/member/suggestions/ingredients",
                    Map.of("nameVi", "Tie " + i + " " + suffix, "nameEn", "Tie " + i + " " + suffix)).body())
                    .get("id").asLong();
            openIds.add(id);
        }
        jdbc.update(
                "UPDATE catalog_suggestion SET created_at = '2021-01-01T00:00:00.123456Z' WHERE id IN (?,?,?,?,?)",
                openIds.toArray());

        // Member list: DESC order (newest id first on tie)
        List<Long> memberCollected = new ArrayList<>();
        String cursor = "";
        int pages = 0;
        do {
            JsonNode page = json.readTree(
                    send(mA, "GET", "/api/member/suggestions?size=2" + cursor, null).body());
            for (JsonNode item : page.get("items")) {
                long id = item.get("id").asLong();
                if (openIds.contains(id)) {
                    memberCollected.add(id);
                }
            }
            if (page.get("nextCursor").isNull()) {
                break;
            }
            cursor = "&cursor=" + page.get("nextCursor").asText();
            assertThat(++pages).isLessThan(100);
        } while (true);
        List<Long> expectedDesc = new ArrayList<>(openIds);
        Collections.reverse(expectedDesc);
        assertThat(memberCollected).containsExactlyElementsOf(expectedDesc);

        // Admin open queue: ASC order (oldest id first on tie)
        List<Long> adminOpenCollected = new ArrayList<>();
        cursor = "";
        pages = 0;
        do {
            JsonNode page = json.readTree(
                    send(admin, "GET", "/api/admin/suggestions?status=open&kind=new_ingredient&size=2" + cursor, null).body());
            for (JsonNode item : page.get("items")) {
                long id = item.get("id").asLong();
                if (openIds.contains(id)) {
                    adminOpenCollected.add(id);
                }
            }
            if (page.get("nextCursor").isNull()) {
                break;
            }
            cursor = "&cursor=" + page.get("nextCursor").asText();
            assertThat(++pages).isLessThan(100);
        } while (true);
        assertThat(adminOpenCollected).containsExactlyElementsOf(openIds);
    }

    @Test
    void memberDeletionPreservesSuggestionWithDeletedAccountLabelAndRejectsUnverifiedMember() throws Exception {
        long unverifiedId = createMember(false, "Pending User");
        assertThatThrownBy(() -> service.submitNewIngredient(
                unverifiedId, Map.of("nameVi", "Test", "nameEn", "Test")))
                .isInstanceOfSatisfying(ErrorResponseException.class, e ->
                        assertThat(e.getStatusCode().value()).isEqualTo(401));

        Session mA = loginMember(memberA);
        Session admin = loginAdmin();
        String suffix = baseIngId.substring("t40-ing-".length());
        long sId = json.readTree(send(mA, "POST", "/api/member/suggestions/ingredients",
                Map.of("nameVi", "Hành lá " + suffix, "nameEn", "Scallion " + suffix)).body()).get("id").asLong();

        jdbc.update("DELETE FROM member_account WHERE id = ?", memberA);

        HttpResponse<String> detail = send(admin, "GET", "/api/admin/suggestions/" + sId, null);
        assertThat(detail.statusCode()).isEqualTo(200);
        JsonNode detailJson = json.readTree(detail.body());
        assertThat(detailJson.get("submitter").get("id").isNull()).isTrue();
        assertThat(detailJson.get("submitter").get("displayName").asText()).isEqualTo("tài khoản đã xóa");
    }

    @Test
    void ac7SecurityBoundariesRawQueriesPayloadLimitsAndStrictJson() throws Exception {
        Session mA = loginMember(memberA);
        Session admin = loginAdmin();

        // Guest -> 401
        assertThat(send(null, "GET", "/api/member/suggestions", null).statusCode()).isEqualTo(401);
        assertThat(send(null, "GET", "/api/admin/suggestions", null).statusCode()).isEqualTo(401);
        assertThat(send(null, "GET", "/api/admin/suggestions/1", null).statusCode()).isEqualTo(401);

        // Member calling admin routes -> 401/403
        assertThat(send(mA, "GET", "/api/admin/suggestions", null).statusCode()).isIn(401, 403);
        assertThat(send(mA, "POST", "/api/admin/suggestions/1/obsolete", null).statusCode()).isIn(401, 403);

        // Admin calling member routes -> 401/403
        assertThat(send(admin, "GET", "/api/member/suggestions", null).statusCode()).isIn(401, 403);

        // Missing CSRF on POST -> 403
        Session mNoCsrf = new Session(mA.client(), null, true);
        assertThat(send(mNoCsrf, "POST", "/api/member/suggestions/ingredients",
                Map.of("nameVi", "A", "nameEn", "B")).statusCode()).isEqualTo(403);
        Session adminNoCsrf = new Session(admin.client(), null, false);
        assertThat(send(adminNoCsrf, "POST", "/api/admin/suggestions/1/obsolete", null).statusCode()).isEqualTo(403);

        // Raw query validation on GET & POST
        for (String q : List.of("=x", "&", "size=", "size=51", "cursor=", "size=1&size=2", "extra=1")) {
            assertThat(send(mA, "GET", "/api/member/suggestions?" + q, null).statusCode()).isEqualTo(400);
            assertThat(send(admin, "GET", "/api/admin/suggestions?" + q, null).statusCode()).isEqualTo(400);
        }
        for (String q : List.of("status=bad", "kind=bad", "status=open&status=open")) {
            assertThat(send(admin, "GET", "/api/admin/suggestions?" + q, null).statusCode()).isEqualTo(400);
        }
        String badCur = Base64.getUrlEncoder().withoutPadding()
                .encodeToString("2026-12-27T00:00:00.000000001Z|1".getBytes(StandardCharsets.UTF_8));
        assertThat(send(mA, "GET", "/api/member/suggestions?cursor=" + badCur, null).statusCode()).isEqualTo(400);
        assertThat(send(admin, "GET", "/api/admin/suggestions?cursor=" + badCur, null).statusCode()).isEqualTo(400);
        assertThat(send(mA, "POST", "/api/member/suggestions/ingredients?extra=1",
                Map.of("nameVi", "A", "nameEn", "B")).statusCode()).isEqualTo(400);

        // Body size > 4096 -> 413, duplicate JSON key / trailing tokens -> 400, non-JSON Content-Type -> 415
        String over = "{\"nameVi\":\"" + "x".repeat(4090) + "\",\"nameEn\":\"y\"}";
        assertThat(sendRaw(mA, "POST", "/api/member/suggestions/ingredients", "application/json", over).statusCode())
                .isEqualTo(413);
        assertThat(sendRaw(mA, "POST", "/api/member/suggestions/ingredients", "application/json",
                "{\"nameVi\":\"a\",\"nameVi\":\"b\",\"nameEn\":\"c\"}").statusCode()).isEqualTo(400);
        assertThat(sendRaw(mA, "POST", "/api/member/suggestions/ingredients", "application/json",
                "{\"nameVi\":\"a\",\"nameEn\":\"c\"} trailing").statusCode()).isEqualTo(400);
        assertThat(sendRaw(mA, "POST", "/api/member/suggestions/ingredients", "text/plain",
                "{\"nameVi\":\"a\",\"nameEn\":\"c\"}").statusCode()).isEqualTo(415);
    }

    @Test
    void allEndpointsRejectMalformedBodiesAndWrongContentTypesWithout500() throws Exception {
        Session mA = loginMember(memberA);
        Session admin = loginAdmin();
        String suffix = baseIngId.substring("t40-ing-".length());
        long openId = submitAndGetId(mA, "/api/member/suggestions/ingredients",
                Map.of("nameVi", "Ớt hiểm " + suffix, "nameEn", "Bird Eye Chili " + suffix));
        long missingId = Long.MAX_VALUE;

        List<String> postPaths = List.of(
                "/api/member/suggestions/ingredients",
                "/api/member/suggestions/ingredients/" + baseIngId + "/rename",
                "/api/member/suggestions/units/" + baseUnitId + "/rename",
                "/api/admin/suggestions/" + openId + "/decision",
                "/api/admin/suggestions/" + openId + "/obsolete");

        for (String path : postPaths) {
            Session actor = path.startsWith("/api/admin/") ? admin : mA;
            boolean isObsolete = path.endsWith("/obsolete");

            for (String nonObjectJson : List.of("null", "[]", "\"text\"", "42", "true", "   ", "{bad")) {
                HttpResponse<String> res = sendRaw(actor, "POST", path, "application/json", nonObjectJson);
                assertThat(res.statusCode())
                        .as("POST %s with body %s -> %s", path, nonObjectJson, res.body())
                        .isEqualTo(400);
            }

            HttpResponse<String> emptyBody = sendRaw(actor, "POST", path, "application/json", "");
            assertThat(emptyBody.statusCode())
                    .as("POST %s with empty body -> %s", path, emptyBody.body())
                    .isEqualTo(isObsolete ? 200 : 400);
            if (isObsolete) {
                // Re-create a fresh open suggestion for subsequent obsolete checks
                openId = submitAndGetId(mA, "/api/member/suggestions/ingredients",
                        Map.of("nameVi", "Ớt hiểm 2 " + suffix, "nameEn", "Bird Eye Chili 2 " + suffix));
                path = "/api/admin/suggestions/" + openId + "/obsolete";
            }

            HttpResponse<String> emptyObj = sendRaw(actor, "POST", path, "application/json", "{}");
            assertThat(emptyObj.statusCode())
                    .as("POST %s with {} -> %s", path, emptyObj.body())
                    .isEqualTo(isObsolete ? 200 : 400);
            if (isObsolete) {
                openId = submitAndGetId(mA, "/api/member/suggestions/ingredients",
                        Map.of("nameVi", "Ớt hiểm 3 " + suffix, "nameEn", "Bird Eye Chili 3 " + suffix));
                path = "/api/admin/suggestions/" + openId + "/obsolete";
            }

            for (String wrongCt : List.of("text/plain", "application/xml")) {
                HttpResponse<String> wrongCtRes = sendRaw(actor, "POST", path, wrongCt, "{}");
                assertThat(wrongCtRes.statusCode())
                        .as("POST %s with %s -> %s", path, wrongCt, wrongCtRes.body())
                        .isEqualTo(415);
            }
            HttpResponse<String> noCtBodyRes = sendRaw(actor, "POST", path, null, "{}");
            assertThat(noCtBodyRes.statusCode())
                    .as("POST %s with missing Content-Type -> %s", path, noCtBodyRes.body())
                    .isEqualTo(415);
        }

        // Obsolete with extra field -> 400 and stays open; null on missing id -> 400; no body on missing id -> 404
        assertThat(sendRaw(admin, "POST", "/api/admin/suggestions/" + openId + "/obsolete",
                "application/json", "{\"note\":\"nope\"}").statusCode()).isEqualTo(400);
        assertThat(sendRaw(admin, "POST", "/api/admin/suggestions/" + openId + "/obsolete",
                "application/json", "null").statusCode()).isEqualTo(400);
        assertThat(jdbc.queryForObject("SELECT status FROM catalog_suggestion WHERE id = ?", String.class, openId))
                .isEqualTo("open");
        assertThat(sendRaw(admin, "POST", "/api/admin/suggestions/" + missingId + "/obsolete",
                "application/json", "null").statusCode()).isEqualTo(400);
        assertThat(sendRaw(admin, "POST", "/api/admin/suggestions/" + missingId + "/obsolete",
                null, null).statusCode()).isEqualTo(404);
        assertThat(sendRaw(admin, "POST", "/api/admin/suggestions/" + openId + "/obsolete",
                null, null).statusCode()).isEqualTo(200);

        // GET endpoints never 500 even with unexpected Content-Type
        assertThat(sendRaw(mA, "GET", "/api/member/suggestions", "text/plain", null).statusCode()).isEqualTo(200);
        assertThat(sendRaw(admin, "GET", "/api/admin/suggestions", "text/plain", null).statusCode()).isEqualTo(200);
        assertThat(sendRaw(admin, "GET", "/api/admin/suggestions/" + openId, "text/plain", null).statusCode())
                .isEqualTo(200);
    }
}
