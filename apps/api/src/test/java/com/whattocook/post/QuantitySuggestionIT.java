package com.whattocook.post;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.whattocook.AbstractPostgresIT;
import com.whattocook.catalog.CatalogRepositories.UnitRepository;
import com.whattocook.member.MemberAccount;
import com.whattocook.member.MemberAccountRepository;
import com.whattocook.member.MemberFollowRepository;
import jakarta.persistence.EntityManager;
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
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.http.HttpHeaders;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.web.ErrorResponseException;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
class QuantitySuggestionIT extends AbstractPostgresIT {

    private static final String MEMBER_PW = "aaaaaaaaaaaaaaaa";

    private static final List<String> CHECKED_TABLES = List.of(
            "quantity_suggestion",
            "post",
            "recipe_step",
            "recipe_ingredient",
            "recipe",
            "ingredient_alias",
            "ingredient",
            "unit",
            "cuisine",
            "member_follow",
            "member_account");

    @LocalServerPort int port;
    @Autowired JdbcTemplate jdbc;
    @Autowired NamedParameterJdbcTemplate namedJdbc;
    @Autowired ObjectMapper json;
    @Autowired MemberAccountRepository members;
    @Autowired PasswordEncoder encoder;
    @Autowired PostRepository postRepo;
    @Autowired MemberFollowRepository followRepo;
    @Autowired UnitRepository unitRepo;
    @Autowired EntityManager entityManager;
    @Autowired PlatformTransactionManager txManager;
    @Autowired QuantitySuggestionService service;
    @Autowired QuantitySuggestionRateLimiter limiter;
    @Autowired PostService postService;

    private final Map<String, List<Map<String, Object>>> baseline = new LinkedHashMap<>();
    private String suffix;
    private String cuisineId;
    private String unitG;
    private String unitTbsp;
    private String ingTomato;
    private String ingSalt;
    private long authorId;
    private long submitterA;
    private long submitterB;

    record Session(HttpClient client, String token, boolean member) {}

    @BeforeEach
    void setupBaselineAndFixtures() {
        for (String table : CHECKED_TABLES) {
            baseline.put(table, jdbc.queryForList("SELECT * FROM " + table));
        }
        suffix = UUID.randomUUID().toString().substring(0, 8);
        cuisineId = "t40c-cui-" + suffix;
        unitG = "t40c-g-" + suffix;
        unitTbsp = "t40c-tbsp-" + suffix;
        ingTomato = "t40c-tom-" + suffix;
        ingSalt = "t40c-salt-" + suffix;

        jdbc.update("INSERT INTO cuisine (id, name_vi, name_en) VALUES (?, ?, ?)",
                cuisineId, "Việt " + suffix, "Vietnamese " + suffix);
        jdbc.update("INSERT INTO unit (id, name_vi, name_en) VALUES (?, ?, ?), (?, ?, ?)",
                unitG, "Gram " + suffix, "Gram " + suffix,
                unitTbsp, "Muỗng " + suffix, "Tbsp " + suffix);
        jdbc.update("INSERT INTO ingredient (id, name_vi, name_en, default_available) VALUES (?, ?, ?, FALSE), (?, ?, ?, FALSE)",
                ingTomato, "Cà chua " + suffix, "Tomato " + suffix,
                ingSalt, "Muối " + suffix, "Salt " + suffix);

        authorId = createMember(true, "Author " + suffix);
        submitterA = createMember(true, "SubA " + suffix);
        submitterB = createMember(true, "SubB " + suffix);
    }

    @AfterEach
    void restoreBaseline() {
        var origQsIds = baseline.get("quantity_suggestion").stream().map(r -> r.get("id")).toList();
        for (Object id : jdbc.queryForList("SELECT id FROM quantity_suggestion", Object.class)) {
            if (!origQsIds.contains(id)) {
                jdbc.update("DELETE FROM quantity_suggestion WHERE id = ?", id);
            }
        }
        var origPostIds = baseline.get("post").stream().map(r -> r.get("id")).toList();
        for (Object id : jdbc.queryForList("SELECT id FROM post", Object.class)) {
            if (!origPostIds.contains(id)) {
                jdbc.update("DELETE FROM post WHERE id = ?", id);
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
                jdbc.update("DELETE FROM member_follow WHERE follower_id = ? OR followee_id = ?", id, id);
                jdbc.update("DELETE FROM member_account WHERE id = ?", id);
            }
        }

        for (String table : CHECKED_TABLES) {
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
        return members.saveAndFlush(account).getId();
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
                session, "POST", "/api/auth/login", Map.of("username", "admin", "password", DEFAULT_IT_LOGIN_VALUE));
        assertThat(login.statusCode()).as(login.body()).isEqualTo(200);
        return session;
    }

    private JsonNode createPostWithTwoLineRecipe(Session author, String visibility) throws Exception {
        Map<String, Object> body = Map.of(
                "body", "Công thức mẫu " + suffix,
                "visibility", visibility,
                "recipe", Map.of(
                        "title", "Canh cà " + suffix,
                        "language", "vi",
                        "cuisineId", cuisineId,
                        "servings", 2,
                        "source", Map.of("title", "Sổ tay", "url", "https://example.com/r-" + suffix),
                        "ingredients", List.of(
                                Map.of("ingredientId", ingTomato, "amountText", "200", "unitId", unitG, "role", "main", "optional", false),
                                Map.of("ingredientId", ingSalt, "amountText", "Vừa ăn", "role", "secondary", "optional", true)),
                        "steps", List.of("Bước 1 nấu", "Bước 2 nêm")));
        HttpResponse<String> res = send(author, "POST", "/api/member/posts", body);
        assertThat(res.statusCode()).as(res.body()).isEqualTo(201);
        return json.readTree(res.body());
    }

    private Map<String, Object> suggestBody(
            int position, String ingId, String baseAmt, String baseUnit, int servings, String amt, String unit) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("position", position);
        m.put("ingredientId", ingId);
        m.put("baseAmountText", baseAmt);
        m.put("baseUnitId", baseUnit);
        m.put("servings", servings);
        m.put("amountText", amt);
        m.put("unitId", unit);
        return m;
    }

    @Test
    void ac1SubmitValidationVisibilityStaleDuplicateAndParallelIdempotency() throws Exception {
        Session author = loginMember(authorId);
        Session subA = loginMember(submitterA);
        Session subB = loginMember(submitterB);

        JsonNode pubPost = createPostWithTwoLineRecipe(author, "public");
        long pubId = pubPost.get("id").asLong();
        JsonNode privPost = createPostWithTwoLineRecipe(author, "private");
        long privId = privPost.get("id").asLong();
        JsonNode friendsPost = createPostWithTwoLineRecipe(author, "friends");
        long friendsId = friendsPost.get("id").asLong();

        HttpResponse<String> noRecipeRes = send(author, "POST", "/api/member/posts",
                Map.of("body", "Không có công thức " + suffix, "visibility", "public"));
        assertThat(noRecipeRes.statusCode()).isEqualTo(201);
        long noRecipeId = json.readTree(noRecipeRes.body()).get("id").asLong();

        // Hidden & deleted posts
        JsonNode hiddenPost = createPostWithTwoLineRecipe(author, "public");
        long hiddenId = hiddenPost.get("id").asLong();
        jdbc.update("UPDATE post SET status = 'hidden' WHERE id = ?", hiddenId);
        JsonNode deletedPost = createPostWithTwoLineRecipe(author, "public");
        long deletedId = deletedPost.get("id").asLong();
        assertThat(send(author, "DELETE", "/api/member/posts/" + deletedId,
                Map.of("version", deletedPost.get("version").asLong())).statusCode()).isEqualTo(204);

        Map<String, Object> validPayload = suggestBody(0, ingTomato, "200", unitG, 2, "300", unitTbsp);

        // Uniform 404 for nonexistent, private, non-mutual friends, hidden, deleted
        for (long unreachableId : List.of(Long.MAX_VALUE, privId, friendsId, hiddenId, deletedId)) {
            HttpResponse<String> r = send(subA, "POST",
                    "/api/member/posts/" + unreachableId + "/quantity-suggestions", validPayload);
            assertThat(r.statusCode()).as("post %s", unreachableId).isEqualTo(404);
            assertThat(json.readTree(r.body()).get("code").asText()).isEqualTo("NOT_FOUND");
        }

        // Mutual friends post -> viewable, so 400 RECIPE_NOT_PUBLIC
        jdbc.update("INSERT INTO member_follow (follower_id, followee_id) VALUES (?, ?), (?, ?)",
                authorId, submitterA, submitterA, authorId);
        HttpResponse<String> friendsErr = send(subA, "POST",
                "/api/member/posts/" + friendsId + "/quantity-suggestions", validPayload);
        assertThat(friendsErr.statusCode()).isEqualTo(400);
        assertThat(json.readTree(friendsErr.body()).get("code").asText()).isEqualTo("RECIPE_NOT_PUBLIC");

        // No recipe or missing position -> 400 TARGET_NOT_FOUND
        assertThat(json.readTree(send(subA, "POST",
                "/api/member/posts/" + noRecipeId + "/quantity-suggestions", validPayload).body())
                .get("code").asText()).isEqualTo("TARGET_NOT_FOUND");
        assertThat(json.readTree(send(subA, "POST",
                "/api/member/posts/" + pubId + "/quantity-suggestions",
                suggestBody(5, ingTomato, "200", unitG, 2, "300", unitG)).body())
                .get("code").asText()).isEqualTo("TARGET_NOT_FOUND");

        // Author suggesting on own post -> 400 CANNOT_SUGGEST_OWN
        HttpResponse<String> ownErr = send(author, "POST",
                "/api/member/posts/" + pubId + "/quantity-suggestions", validPayload);
        assertThat(ownErr.statusCode()).isEqualTo(400);
        assertThat(json.readTree(ownErr.body()).get("code").asText()).isEqualTo("CANNOT_SUGGEST_OWN");

        // Stale snapshot checks: servings mismatch, baseUnitId mismatch, baseAmountText mismatch, ingredientId mismatch -> 409 STALE + current
        for (Map<String, Object> stalePayload : List.of(
                suggestBody(0, ingTomato, "200", unitG, 4, "300", unitG),
                suggestBody(0, ingTomato, "200", unitTbsp, 2, "300", unitG),
                suggestBody(0, ingTomato, "200", null, 2, "300", unitG),
                suggestBody(0, ingTomato, "199", unitG, 2, "300", unitG),
                suggestBody(0, ingSalt, "200", unitG, 2, "300", unitG))) {
            HttpResponse<String> staleRes = send(subA, "POST",
                    "/api/member/posts/" + pubId + "/quantity-suggestions", stalePayload);
            assertThat(staleRes.statusCode()).isEqualTo(409);
            JsonNode staleJson = json.readTree(staleRes.body());
            assertThat(staleJson.get("code").asText()).isEqualTo("STALE");
            assertThat(staleJson.get("current").get("servings").asInt()).isEqualTo(2);
            assertThat(staleJson.get("current").get("amountText").asText()).isEqualTo("200");
            assertThat(staleJson.get("current").get("unit").get("id").asText()).isEqualTo(unitG);
        }

        // Validation errors on amountText / unitId / unknown field -> 400, no row inserted
        for (Map<String, Object> bad : List.of(
                suggestBody(0, ingTomato, "200", unitG, 2, "   ", unitG),
                suggestBody(0, ingTomato, "200", unitG, 2, "a".repeat(101), unitG),
                suggestBody(0, ingTomato, "200", unitG, 2, "0", unitG),
                suggestBody(0, ingTomato, "200", unitG, 2, "-1", unitG),
                suggestBody(0, ingTomato, "200", unitG, 2, "2\u0007", unitG),
                suggestBody(0, ingTomato, "200", unitG, 2, "300", "no-such-unit"),
                Map.<String, Object>of("position", 0, "ingredientId", ingTomato, "baseAmountText", "200",
                        "baseUnitId", unitG, "servings", 2, "amountText", "300", "unitId", unitG, "extra", 1))) {
            HttpResponse<String> badRes = send(subA, "POST",
                    "/api/member/posts/" + pubId + "/quantity-suggestions", bad);
            assertThat(badRes.statusCode()).as("bad payload %s -> %s", bad, badRes.body()).isEqualTo(400);
        }

        // NO_CHANGE -> 400
        HttpResponse<String> noChange = send(subA, "POST",
                "/api/member/posts/" + pubId + "/quantity-suggestions",
                suggestBody(0, ingTomato, "200", unitG, 2, "  200  ", unitG));
        assertThat(noChange.statusCode()).isEqualTo(400);
        assertThat(json.readTree(noChange.body()).get("code").asText()).isEqualTo("NO_CHANGE");
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM quantity_suggestion WHERE post_id = ?", Integer.class, pubId))
                .isZero();

        // Valid submit -> 201 {id, status: "open"}, recipe unchanged
        HttpResponse<String> created = send(subA, "POST",
                "/api/member/posts/" + pubId + "/quantity-suggestions", validPayload);
        assertThat(created.statusCode()).isEqualTo(201);
        assertThat(created.headers().firstValue(HttpHeaders.CACHE_CONTROL)).contains("no-store");
        JsonNode createdJson = json.readTree(created.body());
        long s1 = createdJson.get("id").asLong();
        assertThat(createdJson.get("status").asText()).isEqualTo("open");
        assertThat(jdbc.queryForObject(
                "SELECT amount_text FROM recipe_ingredient WHERE recipe_id = ? AND position = 0",
                String.class, pubPost.get("recipe").get("id").asText())).isEqualTo("200");

        // Same value again -> 200 idempotent
        HttpResponse<String> dup = send(subA, "POST",
                "/api/member/posts/" + pubId + "/quantity-suggestions", validPayload);
        assertThat(dup.statusCode()).isEqualTo(200);
        assertThat(json.readTree(dup.body()).get("id").asLong()).isEqualTo(s1);

        // Different value while open -> 409 ALREADY_OPEN + openSuggestion
        HttpResponse<String> alreadyOpen = send(subA, "POST",
                "/api/member/posts/" + pubId + "/quantity-suggestions",
                suggestBody(0, ingTomato, "200", unitG, 2, "350", unitG));
        assertThat(alreadyOpen.statusCode()).isEqualTo(409);
        JsonNode alreadyJson = json.readTree(alreadyOpen.body());
        assertThat(alreadyJson.get("code").asText()).isEqualTo("ALREADY_OPEN");
        assertThat(alreadyJson.get("openSuggestion").get("id").asLong()).isEqualTo(s1);

        // Parallel duplicate submits by subB on line 1 (null baseUnitId -> unitG) -> one 201, one 200, zero 500
        Map<String, Object> line1Payload = suggestBody(1, ingSalt, "Vừa ăn", null, 2, "1", unitG);
        var pool = Executors.newFixedThreadPool(2);
        try {
            CountDownLatch ready = new CountDownLatch(2);
            CountDownLatch go = new CountDownLatch(1);
            Callable<HttpResponse<String>> call = () -> {
                ready.countDown();
                go.await(5, TimeUnit.SECONDS);
                return send(subB, "POST", "/api/member/posts/" + pubId + "/quantity-suggestions", line1Payload);
            };
            Future<HttpResponse<String>> f1 = pool.submit(call);
            Future<HttpResponse<String>> f2 = pool.submit(call);
            assertThat(ready.await(5, TimeUnit.SECONDS)).isTrue();
            go.countDown();
            List<Integer> codes = List.of(f1.get(10, TimeUnit.SECONDS).statusCode(), f2.get(10, TimeUnit.SECONDS).statusCode());
            assertThat(codes).containsExactlyInAnyOrder(201, 200);
        } finally {
            pool.shutdownNow();
        }
    }

    @Test
    void ac2Ac3Ac4AcceptRejectCascadeVersionsStaleCommitAndHiddenPost() throws Exception {
        Session author = loginMember(authorId);
        Session subA = loginMember(submitterA);
        Session subB = loginMember(submitterB);

        JsonNode postNode = createPostWithTwoLineRecipe(author, "public");
        long postId = postNode.get("id").asLong();
        String recipeId = postNode.get("recipe").get("id").asText();
        long postVersionBefore = postNode.get("version").asLong();
        long recipeVersionBefore = jdbc.queryForObject("SELECT version FROM recipe WHERE id = ?", Long.class, recipeId);

        // subA & subB suggest identical value on line 0; a third member suggests different value on line 0; subA suggests on line 1
        long subCId = createMember(true, "SubC " + suffix);
        Session subC = loginMember(subCId);

        long sSame1 = json.readTree(send(subA, "POST", "/api/member/posts/" + postId + "/quantity-suggestions",
                suggestBody(0, ingTomato, "200", unitG, 2, "250", unitTbsp)).body()).get("id").asLong();
        long sSame2 = json.readTree(send(subB, "POST", "/api/member/posts/" + postId + "/quantity-suggestions",
                suggestBody(0, ingTomato, "200", unitG, 2, "250", unitTbsp)).body()).get("id").asLong();
        long sDiff = json.readTree(send(subC, "POST", "/api/member/posts/" + postId + "/quantity-suggestions",
                suggestBody(0, ingTomato, "200", unitG, 2, "300", unitG)).body()).get("id").asLong();
        long sLine1 = json.readTree(send(subA, "POST", "/api/member/posts/" + postId + "/quantity-suggestions",
                suggestBody(1, ingSalt, "Vừa ăn", null, 2, "0.5", unitTbsp)).body()).get("id").asLong();

        // Non-author (submitter or other member) cannot view incoming/{id} or decide -> 404
        assertThat(send(subA, "GET", "/api/member/quantity-suggestions/incoming/" + sSame1, null).statusCode()).isEqualTo(404);
        assertThat(send(subA, "POST", "/api/member/quantity-suggestions/incoming/" + sSame1 + "/decision",
                Map.of("decision", "accept")).statusCode()).isEqualTo(404);
        assertThat(send(subC, "POST", "/api/member/quantity-suggestions/incoming/" + sSame1 + "/decision",
                Map.of("decision", "reject", "note", "no")).statusCode()).isEqualTo(404);

        // accept with note -> 400
        assertThat(send(author, "POST", "/api/member/quantity-suggestions/incoming/" + sSame1 + "/decision",
                Map.of("decision", "accept", "note", "lưu ý")).statusCode()).isEqualTo(400);

        // Hide post -> incoming lists with postHidden=true, recipeTitle=null, current=null; accept -> 409 POST_HIDDEN (stays open); reject works
        jdbc.update("UPDATE post SET status = 'hidden' WHERE id = ?", postId);
        JsonNode hiddenList = json.readTree(send(author, "GET", "/api/member/quantity-suggestions/incoming", null).body());
        assertThat(hiddenList.get("items").get(0).get("postHidden").asBoolean()).isTrue();
        assertThat(hiddenList.get("items").get(0).get("recipeTitle").isNull()).isTrue();
        JsonNode hiddenDetail = json.readTree(send(author, "GET", "/api/member/quantity-suggestions/incoming/" + sSame1, null).body());
        assertThat(hiddenDetail.get("postHidden").asBoolean()).isTrue();
        assertThat(hiddenDetail.get("current").isNull()).isTrue();

        HttpResponse<String> acceptHidden = send(author, "POST",
                "/api/member/quantity-suggestions/incoming/" + sSame1 + "/decision",
                Map.of("decision", "accept"));
        assertThat(acceptHidden.statusCode()).isEqualTo(409);
        assertThat(json.readTree(acceptHidden.body()).get("code").asText()).isEqualTo("POST_HIDDEN");
        assertThat(jdbc.queryForObject("SELECT status FROM quantity_suggestion WHERE id = ?", String.class, sSame1))
                .isEqualTo("open");

        // Reject sLine1 while hidden -> 200, recipe unchanged, submitter sees rejected + note
        HttpResponse<String> rejectRes = send(author, "POST",
                "/api/member/quantity-suggestions/incoming/" + sLine1 + "/decision",
                Map.of("decision", "reject", "note", "Muối tùy khẩu vị"));
        assertThat(rejectRes.statusCode()).isEqualTo(200);
        assertThat(json.readTree(rejectRes.body()).get("status").asText()).isEqualTo("rejected");
        JsonNode myAfterReject = json.readTree(send(subA, "GET", "/api/member/quantity-suggestions", null).body());
        JsonNode rejectedItem = myAfterReject.get("items").get(0);
        assertThat(rejectedItem.get("id").asLong()).isEqualTo(sLine1);
        assertThat(rejectedItem.get("status").asText()).isEqualTo("rejected");
        assertThat(rejectedItem.get("decisionNote").asText()).isEqualTo("Muối tùy khẩu vị");
        assertThat(rejectedItem.get("postAvailable").asBoolean()).isFalse();
        assertThat(rejectedItem.get("recipeTitle").isNull()).isTrue();

        // Unhide post -> accept sSame1 -> 200; cascade sSame2=accepted, sDiff=obsolete; versions++ ; stale edit tab -> 409 STALE_VERSION
        jdbc.update("UPDATE post SET status = 'published' WHERE id = ?", postId);
        HttpResponse<String> acceptRes = send(author, "POST",
                "/api/member/quantity-suggestions/incoming/" + sSame1 + "/decision",
                Map.of("decision", "accept"));
        assertThat(acceptRes.statusCode()).isEqualTo(200);
        assertThat(json.readTree(acceptRes.body()).get("status").asText()).isEqualTo("accepted");

        // Verify ONLY line 0 amount_text & unit_id changed; line 1, role, optional, servings, steps untouched
        List<Map<String, Object>> lines = jdbc.queryForList(
                "SELECT position, ingredient_id, amount_text, unit_id, role, optional FROM recipe_ingredient WHERE recipe_id = ? ORDER BY position",
                recipeId);
        assertThat(lines).hasSize(2);
        assertThat(lines.get(0)).containsEntry("amount_text", "250").containsEntry("unit_id", unitTbsp)
                .containsEntry("role", "main").containsEntry("optional", false);
        assertThat(lines.get(1)).containsEntry("amount_text", "Vừa ăn").containsEntry("unit_id", null)
                .containsEntry("role", "secondary").containsEntry("optional", true);

        // Both post.version and recipe.version incremented
        long postVersionAfter = jdbc.queryForObject("SELECT version FROM post WHERE id = ?", Long.class, postId);
        long recipeVersionAfter = jdbc.queryForObject("SELECT version FROM recipe WHERE id = ?", Long.class, recipeId);
        assertThat(postVersionAfter).isEqualTo(postVersionBefore + 1);
        assertThat(recipeVersionAfter).isEqualTo(recipeVersionBefore + 1);

        // Older edit tab with postVersionBefore receives 409 STALE_VERSION and cannot overwrite accepted quantity
        HttpResponse<String> staleTabEdit = send(author, "PUT", "/api/member/posts/" + postId,
                Map.of("body", "Sửa đè", "visibility", "public", "version", postVersionBefore));
        assertThat(staleTabEdit.statusCode()).isEqualTo(409);
        assertThat(json.readTree(staleTabEdit.body()).get("code").asText()).isEqualTo("STALE_VERSION");

        // Cascade check
        assertThat(jdbc.queryForObject("SELECT status FROM quantity_suggestion WHERE id = ?", String.class, sSame2))
                .isEqualTo("accepted");
        assertThat(jdbc.queryForObject("SELECT status FROM quantity_suggestion WHERE id = ?", String.class, sDiff))
                .isEqualTo("obsolete");

        // Already decided -> 409 ALREADY_DECIDED
        HttpResponse<String> alreadyDecided = send(author, "POST",
                "/api/member/quantity-suggestions/incoming/" + sSame2 + "/decision",
                Map.of("decision", "reject"));
        assertThat(alreadyDecided.statusCode()).isEqualTo(409);
        assertThat(json.readTree(alreadyDecided.body()).get("code").asText()).isEqualTo("ALREADY_DECIDED");

        // STALE on accept when recipe changed directly (simulating out-of-band/stale state) -> commits obsolete + returns 409 STALE
        long sStale = json.readTree(send(subA, "POST", "/api/member/posts/" + postId + "/quantity-suggestions",
                suggestBody(0, ingTomato, "250", unitTbsp, 2, "400", unitG)).body()).get("id").asLong();
        jdbc.update("UPDATE recipe SET servings = 4 WHERE id = ?", recipeId);
        HttpResponse<String> staleAccept = send(author, "POST",
                "/api/member/quantity-suggestions/incoming/" + sStale + "/decision",
                Map.of("decision", "accept"));
        assertThat(staleAccept.statusCode()).isEqualTo(409);
        assertThat(json.readTree(staleAccept.body()).get("code").asText()).isEqualTo("STALE");
        assertThat(jdbc.queryForObject("SELECT status FROM quantity_suggestion WHERE id = ?", String.class, sStale))
                .isEqualTo("obsolete");
        assertThat(jdbc.queryForObject("SELECT resolved_at IS NOT NULL FROM quantity_suggestion WHERE id = ?", Boolean.class, sStale))
                .isTrue();
    }

    @Test
    void ac4RealConcurrencyAcceptAcceptAcceptRejectAndAcceptUpdatePost() throws Exception {
        Session author = loginMember(authorId);
        Session subA = loginMember(submitterA);
        Session subB = loginMember(submitterB);
        var pool = Executors.newFixedThreadPool(2);
        try {
            // 1. accept vs accept on the same suggestion
            JsonNode p1 = createPostWithTwoLineRecipe(author, "public");
            long p1Id = p1.get("id").asLong();
            long s1 = json.readTree(send(subA, "POST", "/api/member/posts/" + p1Id + "/quantity-suggestions",
                    suggestBody(0, ingTomato, "200", unitG, 2, "250", unitG)).body()).get("id").asLong();
            List<Integer> aaCodes = runPair(pool,
                    () -> send(author, "POST", "/api/member/quantity-suggestions/incoming/" + s1 + "/decision",
                            Map.of("decision", "accept")).statusCode(),
                    () -> send(author, "POST", "/api/member/quantity-suggestions/incoming/" + s1 + "/decision",
                            Map.of("decision", "accept")).statusCode());
            assertThat(aaCodes).containsExactlyInAnyOrder(200, 409);

            // 2. accept vs accept on two DIFFERENT lines of the same recipe -> both 200, neither lost!
            JsonNode p1b = createPostWithTwoLineRecipe(author, "public");
            long p1bId = p1b.get("id").asLong();
            String rec1bId = p1b.get("recipe").get("id").asText();
            long sLine0 = json.readTree(send(subA, "POST", "/api/member/posts/" + p1bId + "/quantity-suggestions",
                    suggestBody(0, ingTomato, "200", unitG, 2, "280", unitG)).body()).get("id").asLong();
            long sLine1 = json.readTree(send(subB, "POST", "/api/member/posts/" + p1bId + "/quantity-suggestions",
                    suggestBody(1, ingSalt, "Vừa ăn", null, 2, "1", unitTbsp)).body()).get("id").asLong();
            List<Integer> diffLineCodes = runPair(pool,
                    () -> send(author, "POST", "/api/member/quantity-suggestions/incoming/" + sLine0 + "/decision",
                            Map.of("decision", "accept")).statusCode(),
                    () -> send(author, "POST", "/api/member/quantity-suggestions/incoming/" + sLine1 + "/decision",
                            Map.of("decision", "accept")).statusCode());
            assertThat(diffLineCodes).containsExactly(200, 200);
            assertThat(jdbc.queryForObject(
                    "SELECT amount_text FROM recipe_ingredient WHERE recipe_id = ? AND position = 0",
                    String.class, rec1bId)).isEqualTo("280");
            assertThat(jdbc.queryForObject(
                    "SELECT amount_text FROM recipe_ingredient WHERE recipe_id = ? AND position = 1",
                    String.class, rec1bId)).isEqualTo("1");

            // 3. accept vs reject on same suggestion
            JsonNode p2 = createPostWithTwoLineRecipe(author, "public");
            long p2Id = p2.get("id").asLong();
            long s2 = json.readTree(send(subA, "POST", "/api/member/posts/" + p2Id + "/quantity-suggestions",
                    suggestBody(0, ingTomato, "200", unitG, 2, "260", unitG)).body()).get("id").asLong();
            List<Integer> arCodes = runPair(pool,
                    () -> send(author, "POST", "/api/member/quantity-suggestions/incoming/" + s2 + "/decision",
                            Map.of("decision", "accept")).statusCode(),
                    () -> send(author, "POST", "/api/member/quantity-suggestions/incoming/" + s2 + "/decision",
                            Map.of("decision", "reject", "note", "Không đổi")).statusCode());
            assertThat(arCodes).containsExactlyInAnyOrder(200, 409);

            // 4. accept vs updatePost (same stale version) -> one succeeds (200), the loser gets 409 (STALE_VERSION or ALREADY_DECIDED/STALE)
            JsonNode p3 = createPostWithTwoLineRecipe(author, "public");
            long p3Id = p3.get("id").asLong();
            long p3Ver = p3.get("version").asLong();
            String rec3Id = p3.get("recipe").get("id").asText();
            long s3 = json.readTree(send(subA, "POST", "/api/member/posts/" + p3Id + "/quantity-suggestions",
                    suggestBody(0, ingTomato, "200", unitG, 2, "275", unitG)).body()).get("id").asLong();
            Map<String, Object> editPayload = Map.of(
                    "body", "Sửa đồng thời",
                    "visibility", "public",
                    "version", p3Ver,
                    "recipe", Map.of(
                            "title", "Canh sửa",
                            "language", "vi",
                            "cuisineId", cuisineId,
                            "servings", 4,
                            "ingredients", List.of(
                                    Map.of("ingredientId", ingTomato, "amountText", "500", "unitId", unitG, "role", "main", "optional", false)),
                            "steps", List.of("Nấu")));
            List<Integer> auCodes = runPair(pool,
                    () -> send(author, "POST", "/api/member/quantity-suggestions/incoming/" + s3 + "/decision",
                            Map.of("decision", "accept")).statusCode(),
                    () -> send(author, "PUT", "/api/member/posts/" + p3Id, editPayload).statusCode());
            assertThat(auCodes).containsExactlyInAnyOrder(200, 409);
            String finalStatus = jdbc.queryForObject("SELECT status FROM quantity_suggestion WHERE id = ?", String.class, s3);
            String finalAmount = jdbc.queryForObject(
                    "SELECT amount_text FROM recipe_ingredient WHERE recipe_id = ? AND position = 0",
                    String.class, rec3Id);
            if ("accepted".equals(finalStatus)) {
                assertThat(finalAmount).isEqualTo("275");
            } else {
                assertThat(finalStatus).isEqualTo("obsolete");
                assertThat(finalAmount).isEqualTo("500");
            }
        } finally {
            pool.shutdownNow();
        }
    }

    private static <T> List<T> runPair(
            java.util.concurrent.ExecutorService pool, Callable<T> c1, Callable<T> c2) throws Exception {
        CountDownLatch ready = new CountDownLatch(2);
        CountDownLatch go = new CountDownLatch(1);
        Callable<T> w1 = () -> {
            ready.countDown();
            go.await(5, TimeUnit.SECONDS);
            return c1.call();
        };
        Callable<T> w2 = () -> {
            ready.countDown();
            go.await(5, TimeUnit.SECONDS);
            return c2.call();
        };
        Future<T> f1 = pool.submit(w1);
        Future<T> f2 = pool.submit(w2);
        assertThat(ready.await(5, TimeUnit.SECONDS)).isTrue();
        go.countDown();
        return List.of(f1.get(15, TimeUnit.SECONDS), f2.get(15, TimeUnit.SECONDS));
    }

    @Test
    void ac5UpdatePostRemoveRecipeDeletePostAndDeleteAuthorTriggerLifecycle() throws Exception {
        Session author = loginMember(authorId);
        Session subA = loginMember(submitterA);

        // 1. Text-only / title / steps / video / visibility / role / optional / other-line changes keep suggestion OPEN
        JsonNode p1 = createPostWithTwoLineRecipe(author, "public");
        long p1Id = p1.get("id").asLong();
        long sKeep = json.readTree(send(subA, "POST", "/api/member/posts/" + p1Id + "/quantity-suggestions",
                suggestBody(0, ingTomato, "200", unitG, 2, "220", unitG)).body()).get("id").asLong();

        HttpResponse<String> textOnlyEdit = send(author, "PUT", "/api/member/posts/" + p1Id,
                Map.of("body", "Đổi chữ và quyền", "visibility", "friends", "version", p1.get("version").asLong()));
        assertThat(textOnlyEdit.statusCode()).isEqualTo(200);
        assertThat(jdbc.queryForObject("SELECT status FROM quantity_suggestion WHERE id = ?", String.class, sKeep))
                .isEqualTo("open");

        long verAfterText = json.readTree(textOnlyEdit.body()).get("version").asLong();
        HttpResponse<String> nonBreakingRecipeEdit = send(author, "PUT", "/api/member/posts/" + p1Id,
                Map.of(
                        "body", "Đổi tiêu đề, bước, role, dòng 1",
                        "visibility", "public",
                        "version", verAfterText,
                        "recipe", Map.of(
                                "title", "Tiêu đề mới",
                                "language", "vi",
                                "cuisineId", cuisineId,
                                "servings", 2,
                                "ingredients", List.of(
                                        Map.of("ingredientId", ingTomato, "amountText", "200", "unitId", unitG, "role", "secondary", "optional", true),
                                        Map.of("ingredientId", ingSalt, "amountText", "1", "unitId", unitTbsp, "role", "secondary", "optional", false)),
                                "steps", List.of("Bước mới"))));
        assertThat(nonBreakingRecipeEdit.statusCode()).isEqualTo(200);
        assertThat(jdbc.queryForObject("SELECT status FROM quantity_suggestion WHERE id = ?", String.class, sKeep))
                .isEqualTo("open");

        // Changing unitId on line 0 (even keeping amountText & ingredientId) -> obsolete
        long verBeforeUnitEdit = json.readTree(nonBreakingRecipeEdit.body()).get("version").asLong();
        HttpResponse<String> unitEdit = send(author, "PUT", "/api/member/posts/" + p1Id,
                Map.of(
                        "body", "Đổi đơn vị dòng 0",
                        "visibility", "public",
                        "version", verBeforeUnitEdit,
                        "recipe", Map.of(
                                "title", "Tiêu đề mới",
                                "language", "vi",
                                "cuisineId", cuisineId,
                                "servings", 2,
                                "ingredients", List.of(
                                        Map.of("ingredientId", ingTomato, "amountText", "200", "unitId", unitTbsp, "role", "secondary", "optional", true)),
                                "steps", List.of("Bước mới"))));
        assertThat(unitEdit.statusCode()).isEqualTo(200);
        assertThat(jdbc.queryForObject("SELECT status FROM quantity_suggestion WHERE id = ?", String.class, sKeep))
                .isEqualTo("obsolete");

        // Changing servings -> obsolete
        long verBeforeServings = json.readTree(unitEdit.body()).get("version").asLong();
        long sServ = json.readTree(send(subA, "POST", "/api/member/posts/" + p1Id + "/quantity-suggestions",
                suggestBody(0, ingTomato, "200", unitTbsp, 2, "3", unitTbsp)).body()).get("id").asLong();
        HttpResponse<String> servingsEdit = send(author, "PUT", "/api/member/posts/" + p1Id,
                Map.of(
                        "body", "Đổi khẩu phần",
                        "visibility", "public",
                        "version", verBeforeServings,
                        "recipe", Map.of(
                                "title", "Tiêu đề mới",
                                "language", "vi",
                                "cuisineId", cuisineId,
                                "servings", 4,
                                "ingredients", List.of(
                                        Map.of("ingredientId", ingTomato, "amountText", "200", "unitId", unitTbsp, "role", "main", "optional", false)),
                                "steps", List.of("Bước mới"))));
        assertThat(servingsEdit.statusCode()).isEqualTo(200);
        assertThat(jdbc.queryForObject("SELECT status FROM quantity_suggestion WHERE id = ?", String.class, sServ))
                .isEqualTo("obsolete");

        // Reordering lines -> obsolete
        long verBeforeReorder = json.readTree(servingsEdit.body()).get("version").asLong();
        long sReorder = json.readTree(send(subA, "POST", "/api/member/posts/" + p1Id + "/quantity-suggestions",
                suggestBody(0, ingTomato, "200", unitTbsp, 4, "5", unitTbsp)).body()).get("id").asLong();
        HttpResponse<String> reorderEdit = send(author, "PUT", "/api/member/posts/" + p1Id,
                Map.of(
                        "body", "Đổi thứ tự",
                        "visibility", "public",
                        "version", verBeforeReorder,
                        "recipe", Map.of(
                                "title", "Tiêu đề mới",
                                "language", "vi",
                                "cuisineId", cuisineId,
                                "servings", 4,
                                "ingredients", List.of(
                                        Map.of("ingredientId", ingSalt, "amountText", "1", "unitId", unitG, "role", "secondary", "optional", true),
                                        Map.of("ingredientId", ingTomato, "amountText", "200", "unitId", unitTbsp, "role", "main", "optional", false)),
                                "steps", List.of("Bước mới"))));
        assertThat(reorderEdit.statusCode()).isEqualTo(200);
        assertThat(jdbc.queryForObject("SELECT status FROM quantity_suggestion WHERE id = ?", String.class, sReorder))
                .isEqualTo("obsolete");

        // removeRecipe=true -> obsolete
        long verBeforeRemove = json.readTree(reorderEdit.body()).get("version").asLong();
        long sRemove = json.readTree(send(subA, "POST", "/api/member/posts/" + p1Id + "/quantity-suggestions",
                suggestBody(1, ingTomato, "200", unitTbsp, 4, "6", unitTbsp)).body()).get("id").asLong();
        HttpResponse<String> removeEdit = send(author, "PUT", "/api/member/posts/" + p1Id,
                Map.of("body", "Gỡ công thức", "visibility", "public", "removeRecipe", true, "version", verBeforeRemove));
        assertThat(removeEdit.statusCode()).isEqualTo(200);
        assertThat(jdbc.queryForObject("SELECT status FROM quantity_suggestion WHERE id = ?", String.class, sRemove))
                .isEqualTo("obsolete");

        // 2. Delete post -> trigger marks open suggestion obsolete + resolved_at
        JsonNode p2 = createPostWithTwoLineRecipe(author, "public");
        long p2Id = p2.get("id").asLong();
        long sDelPost = json.readTree(send(subA, "POST", "/api/member/posts/" + p2Id + "/quantity-suggestions",
                suggestBody(0, ingTomato, "200", unitG, 2, "210", unitG)).body()).get("id").asLong();
        assertThat(send(author, "DELETE", "/api/member/posts/" + p2Id,
                Map.of("version", p2.get("version").asLong())).statusCode()).isEqualTo(204);
        assertThat(jdbc.queryForObject("SELECT status FROM quantity_suggestion WHERE id = ?", String.class, sDelPost))
                .isEqualTo("obsolete");
        assertThat(jdbc.queryForObject("SELECT resolved_at IS NOT NULL FROM quantity_suggestion WHERE id = ?", Boolean.class, sDelPost))
                .isTrue();

        // 3. Delete author account -> V8 trigger updates post -> V14 trigger marks open suggestion obsolete + resolved_at
        JsonNode p3 = createPostWithTwoLineRecipe(author, "public");
        long p3Id = p3.get("id").asLong();
        long sDelAuthor = json.readTree(send(subA, "POST", "/api/member/posts/" + p3Id + "/quantity-suggestions",
                suggestBody(0, ingTomato, "200", unitG, 2, "215", unitG)).body()).get("id").asLong();
        jdbc.update("DELETE FROM member_account WHERE id = ?", authorId);
        assertThat(jdbc.queryForObject("SELECT status FROM quantity_suggestion WHERE id = ?", String.class, sDelAuthor))
                .isEqualTo("obsolete");
        assertThat(jdbc.queryForObject("SELECT resolved_at IS NOT NULL FROM quantity_suggestion WHERE id = ?", Boolean.class, sDelAuthor))
                .isTrue();
    }

    @Test
    void ac6PaginationIsolationDeletedSubmitterAndDeletedPostVisibility() throws Exception {
        Session author = loginMember(authorId);
        Session subA = loginMember(submitterA);
        Session subB = loginMember(submitterB);

        List<Long> createdIds = new ArrayList<>();
        for (int i = 0; i < 4; i++) {
            JsonNode post = createPostWithTwoLineRecipe(author, "public");
            long id = json.readTree(send(subA, "POST",
                    "/api/member/posts/" + post.get("id").asLong() + "/quantity-suggestions",
                    suggestBody(0, ingTomato, "200", unitG, 2, String.valueOf(210 + i), unitG)).body())
                    .get("id").asLong();
            createdIds.add(id);
        }
        jdbc.update("UPDATE quantity_suggestion SET created_at = '2026-01-01T00:00:00.123456Z' WHERE id IN (?,?,?,?)",
                createdIds.toArray());

        // My list: DESC order on timestamp tie, isolated from subB
        List<Long> mineDesc = new ArrayList<>();
        String cursor = "";
        do {
            JsonNode page = json.readTree(send(subA, "GET", "/api/member/quantity-suggestions?size=2" + cursor, null).body());
            for (JsonNode item : page.get("items")) {
                mineDesc.add(item.get("id").asLong());
                assertThat(item.get("postAvailable").asBoolean()).isTrue();
                assertThat(item.get("recipeTitle").asText()).startsWith("Canh cà");
            }
            if (page.get("nextCursor").isNull()) {
                break;
            }
            cursor = "&cursor=" + page.get("nextCursor").asText();
        } while (true);
        List<Long> expectedDesc = new ArrayList<>(createdIds);
        Collections.reverse(expectedDesc);
        assertThat(mineDesc).containsExactlyElementsOf(expectedDesc);
        assertThat(json.readTree(send(subB, "GET", "/api/member/quantity-suggestions", null).body()).get("items"))
                .isEmpty();

        // Incoming open queue: ASC order on timestamp tie, isolated from subA
        List<Long> incAsc = new ArrayList<>();
        cursor = "";
        do {
            JsonNode page = json.readTree(send(author, "GET",
                    "/api/member/quantity-suggestions/incoming?status=open&size=2" + cursor, null).body());
            for (JsonNode item : page.get("items")) {
                incAsc.add(item.get("id").asLong());
                assertThat(item.get("submitter").get("displayName").asText()).startsWith("SubA");
                assertThat(item.toString()).doesNotContain("@example.test");
            }
            if (page.get("nextCursor").isNull()) {
                break;
            }
            cursor = "&cursor=" + page.get("nextCursor").asText();
        } while (true);
        assertThat(incAsc).containsExactlyElementsOf(createdIds);
        assertThat(json.readTree(send(subA, "GET", "/api/member/quantity-suggestions/incoming", null).body()).get("items"))
                .isEmpty();

        // Delete submitterA -> submitter.displayName becomes null in author incoming queue; no email
        jdbc.update("DELETE FROM member_account WHERE id = ?", submitterA);
        JsonNode afterSubDel = json.readTree(send(author, "GET",
                "/api/member/quantity-suggestions/incoming/" + createdIds.getFirst(), null).body());
        assertThat(afterSubDel.get("submitter").get("id").isNull()).isTrue();
        assertThat(afterSubDel.get("submitter").get("displayName").isNull()).isTrue();

        // When post becomes private/hidden/deleted, subB still sees own result in mine with postAvailable=false & recipeTitle=null
        JsonNode pHidden = createPostWithTwoLineRecipe(author, "public");
        long pHiddenId = pHidden.get("id").asLong();
        long sSubB = json.readTree(send(subB, "POST", "/api/member/posts/" + pHiddenId + "/quantity-suggestions",
                suggestBody(0, ingTomato, "200", unitG, 2, "250", unitG)).body()).get("id").asLong();
        assertThat(send(author, "DELETE", "/api/member/posts/" + pHiddenId,
                Map.of("version", pHidden.get("version").asLong())).statusCode()).isEqualTo(204);
        JsonNode bMine = json.readTree(send(subB, "GET", "/api/member/quantity-suggestions", null).body());
        assertThat(bMine.get("items")).hasSize(1);
        assertThat(bMine.get("items").get(0).get("id").asLong()).isEqualTo(sSubB);
        assertThat(bMine.get("items").get(0).get("status").asText()).isEqualTo("obsolete");
        assertThat(bMine.get("items").get(0).get("postAvailable").asBoolean()).isFalse();
        assertThat(bMine.get("items").get(0).get("recipeTitle").isNull()).isTrue();
    }

    @Test
    void ac7SecurityBoundariesPublicNonLeakageMalformedBodiesAndLimiterIgnores4xx() throws Exception {
        Session author = loginMember(authorId);
        Session subA = loginMember(submitterA);
        Session admin = loginAdmin();

        JsonNode post = createPostWithTwoLineRecipe(author, "public");
        long postId = post.get("id").asLong();
        String recipeId = post.get("recipe").get("id").asText();
        long sId = json.readTree(send(subA, "POST", "/api/member/posts/" + postId + "/quantity-suggestions",
                suggestBody(0, ingTomato, "200", unitG, 2, "250", unitG)).body()).get("id").asLong();

        // Guest -> 401 (GET, or POST with CSRF token), 403 on POST without CSRF
        assertThat(send(null, "GET", "/api/member/quantity-suggestions", null).statusCode()).isEqualTo(401);
        assertThat(send(null, "GET", "/api/member/quantity-suggestions/incoming", null).statusCode()).isEqualTo(401);
        assertThat(send(null, "GET", "/api/member/quantity-suggestions/incoming/" + sId, null).statusCode()).isEqualTo(401);
        HttpClient guestClient = HttpClient.newBuilder()
                .cookieHandler(new CookieManager(null, CookiePolicy.ACCEPT_ALL))
                .build();
        String guestCsrf = json.readTree(
                send(new Session(guestClient, null, true), "GET", "/api/member/csrf", null).body()).get("token").asText();
        Session guestWithCsrf = new Session(guestClient, guestCsrf, true);
        assertThat(send(guestWithCsrf, "POST", "/api/member/posts/" + postId + "/quantity-suggestions", Map.of()).statusCode()).isEqualTo(401);
        assertThat(send(guestWithCsrf, "POST", "/api/member/quantity-suggestions/incoming/" + sId + "/decision", Map.of()).statusCode()).isEqualTo(401);
        assertThat(send(null, "POST", "/api/member/posts/" + postId + "/quantity-suggestions", Map.of()).statusCode()).isEqualTo(403);

        // Admin-only session calling member endpoints is treated as guest -> 401 UNAUTHORIZED
        long postVersionBeforeAdmin = jdbc.queryForObject("SELECT version FROM post WHERE id = ?", Long.class, postId);
        long recipeVersionBeforeAdmin = jdbc.queryForObject("SELECT version FROM recipe WHERE id = ?", Long.class, recipeId);
        int suggestionCountBeforeAdmin = jdbc.queryForObject(
                "SELECT COUNT(*) FROM quantity_suggestion WHERE post_id = ?", Integer.class, postId);

        assertThat(send(admin, "GET", "/api/member/quantity-suggestions", null).statusCode()).isEqualTo(401);
        assertThat(send(admin, "GET", "/api/member/quantity-suggestions/incoming", null).statusCode()).isEqualTo(401);
        assertThat(send(admin, "GET", "/api/member/quantity-suggestions/incoming/" + sId, null).statusCode()).isEqualTo(401);

        String adminMemberCsrf = json.readTree(
                send(new Session(admin.client(), null, true), "GET", "/api/member/csrf", null).body())
                .get("token").asText();
        Session adminWithMemberCsrf = new Session(admin.client(), adminMemberCsrf, true);

        HttpResponse<String> adminSubmit = send(adminWithMemberCsrf, "POST",
                "/api/member/posts/" + postId + "/quantity-suggestions",
                suggestBody(0, ingTomato, "200", unitG, 2, "260", unitG));
        assertThat(adminSubmit.statusCode()).isEqualTo(401);
        assertThat(json.readTree(adminSubmit.body()).get("code").asText()).isEqualTo("UNAUTHORIZED");

        HttpResponse<String> adminDecision = send(adminWithMemberCsrf, "POST",
                "/api/member/quantity-suggestions/incoming/" + sId + "/decision",
                Map.of("decision", "accept"));
        assertThat(adminDecision.statusCode()).isEqualTo(401);
        assertThat(json.readTree(adminDecision.body()).get("code").asText()).isEqualTo("UNAUTHORIZED");

        assertThat(jdbc.queryForObject("SELECT status FROM quantity_suggestion WHERE id = ?", String.class, sId))
                .isEqualTo("open");
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM quantity_suggestion WHERE post_id = ?", Integer.class, postId))
                .isEqualTo(suggestionCountBeforeAdmin);
        assertThat(jdbc.queryForObject("SELECT version FROM post WHERE id = ?", Long.class, postId))
                .isEqualTo(postVersionBeforeAdmin);
        assertThat(jdbc.queryForObject("SELECT version FROM recipe WHERE id = ?", Long.class, recipeId))
                .isEqualTo(recipeVersionBeforeAdmin);

        // Missing CSRF -> 403
        Session noCsrf = new Session(subA.client(), null, true);
        assertThat(send(noCsrf, "POST", "/api/member/posts/" + postId + "/quantity-suggestions",
                suggestBody(0, ingTomato, "200", unitG, 2, "260", unitG)).statusCode()).isEqualTo(403);

        // Query validation -> 400
        for (String q : List.of("=x", "&", "size=", "size=51", "cursor=", "size=1&size=2", "extra=1")) {
            assertThat(send(subA, "GET", "/api/member/quantity-suggestions?" + q, null).statusCode()).isEqualTo(400);
            assertThat(send(author, "GET", "/api/member/quantity-suggestions/incoming?" + q, null).statusCode()).isEqualTo(400);
        }
        assertThat(send(author, "GET", "/api/member/quantity-suggestions/incoming?status=bad", null).statusCode()).isEqualTo(400);
        String badCur = Base64.getUrlEncoder().withoutPadding()
                .encodeToString("2026-12-27T00:00:00.000000001Z|1".getBytes(StandardCharsets.UTF_8));
        assertThat(send(subA, "GET", "/api/member/quantity-suggestions?cursor=" + badCur, null).statusCode()).isEqualTo(400);
        assertThat(send(subA, "POST", "/api/member/posts/" + postId + "/quantity-suggestions?extra=1",
                suggestBody(0, ingTomato, "200", unitG, 2, "260", unitG)).statusCode()).isEqualTo(400);

        // Malformed / non-object JSON / empty / >4096B / wrong Content-Type -> never 500
        for (String path : List.of(
                "/api/member/posts/" + postId + "/quantity-suggestions",
                "/api/member/quantity-suggestions/incoming/" + sId + "/decision")) {
            Session actor = path.contains("incoming") ? author : subA;
            for (String badBody : List.of("null", "[]", "\"text\"", "42", "true", "   ", "{bad", "", "{}")) {
                HttpResponse<String> r = sendRaw(actor, "POST", path, "application/json", badBody);
                assertThat(r.statusCode()).as("%s body=%s", path, badBody).isEqualTo(400);
            }
            assertThat(sendRaw(actor, "POST", path, "text/plain", "{}").statusCode()).isEqualTo(415);
            assertThat(sendRaw(actor, "POST", path, null, "{}").statusCode()).isEqualTo(415);
            String over = "{\"x\":\"" + "a".repeat(4096) + "\"}";
            assertThat(sendRaw(actor, "POST", path, "application/json", over).statusCode()).isEqualTo(413);
        }

        // Public endpoints do NOT leak quantity suggestions, counts, or submitter
        HttpResponse<String> pubPostRes = send(null, "GET", "/api/public/posts/" + postId, null);
        assertThat(pubPostRes.statusCode()).isEqualTo(200);
        assertThat(pubPostRes.body()).doesNotContain("quantitySuggestion", "SubA", "\"250\"");
        HttpResponse<String> pubRecRes = send(null, "GET", "/api/public/recipes/" + recipeId, null);
        assertThat(pubRecRes.statusCode()).isEqualTo(200);
        assertThat(pubRecRes.body()).doesNotContain("quantitySuggestion", "SubA", "\"250\"");
        HttpResponse<String> pubFeedRes = send(null, "GET", "/api/public/feed", null);
        assertThat(pubFeedRes.statusCode()).isEqualTo(200);
        assertThat(pubFeedRes.body()).doesNotContain("quantitySuggestion", "SubA");

        // Rate limiter ignores 4xx & 200 duplicate, enforces hourly/daily/maxOpen
        var customLimiter = new QuantitySuggestionRateLimiter(Clock.systemUTC(), 1, 2, 100);
        var customService = new QuantitySuggestionService(
                postRepo, followRepo, unitRepo, namedJdbc, entityManager, txManager, customLimiter, Clock.systemUTC(), 50);
        // 404, 400 CANNOT_SUGGEST_OWN, 400 NO_CHANGE, 409 STALE, 409 ALREADY_OPEN, 200 duplicate do NOT consume bucket
        assertThatThrownBy(() -> customService.submit(submitterA, Long.MAX_VALUE,
                suggestBody(0, ingTomato, "200", unitG, 2, "250", unitG))).isInstanceOf(ErrorResponseException.class);
        assertThatThrownBy(() -> customService.submit(authorId, postId,
                suggestBody(0, ingTomato, "200", unitG, 2, "250", unitG))).isInstanceOf(ErrorResponseException.class);
        assertThatThrownBy(() -> customService.submit(submitterA, postId,
                suggestBody(0, ingTomato, "200", unitG, 2, "200", unitG))).isInstanceOf(ErrorResponseException.class);
        assertThatThrownBy(() -> customService.submit(submitterA, postId,
                suggestBody(0, ingTomato, "200", unitG, 4, "250", unitG))).isInstanceOf(ErrorResponseException.class);
        assertThatThrownBy(() -> customService.submit(submitterA, postId,
                suggestBody(0, ingTomato, "200", unitG, 2, "260", unitG))).isInstanceOf(ErrorResponseException.class);
        assertThat(customService.submit(submitterA, postId,
                suggestBody(0, ingTomato, "200", unitG, 2, "250", unitG)).created()).isFalse();

        // Now 1st valid new submission succeeds!
        assertThat(customService.submit(submitterA, postId,
                suggestBody(1, ingSalt, "Vừa ăn", null, 2, "1", unitG)).created()).isTrue();
        // 2nd distinct submission within same hour -> 429 + Retry-After
        JsonNode pExtra = createPostWithTwoLineRecipe(author, "public");
        assertThatThrownBy(() -> customService.submit(submitterA, pExtra.get("id").asLong(),
                suggestBody(0, ingTomato, "200", unitG, 2, "260", unitG)))
                .isInstanceOfSatisfying(ErrorResponseException.class, e -> {
                    assertThat(e.getStatusCode().value()).isEqualTo(429);
                    assertThat(e.getHeaders().getFirst("Retry-After")).isNotBlank();
                });
        // Advance clock 61m -> succeeds (daily=2), then 3rd fails on daily cap
        Instant t1 = Instant.now().plus(Duration.ofMinutes(61));
        ReflectionTestUtils.setField(customLimiter, "clock", Clock.fixed(t1, ZoneOffset.UTC));
        assertThat(customService.submit(submitterA, pExtra.get("id").asLong(),
                suggestBody(0, ingTomato, "200", unitG, 2, "260", unitG)).created()).isTrue();
        Instant t2 = t1.plus(Duration.ofMinutes(61));
        ReflectionTestUtils.setField(customLimiter, "clock", Clock.fixed(t2, ZoneOffset.UTC));
        assertThatThrownBy(() -> customService.submit(submitterA, pExtra.get("id").asLong(),
                suggestBody(1, ingSalt, "Vừa ăn", null, 2, "2", unitG)))
                .isInstanceOfSatisfying(ErrorResponseException.class, e ->
                        assertThat(e.getStatusCode().value()).isEqualTo(429));

        // Open cap = 50 -> 51st returns 429 TOO_MANY_OPEN_SUGGESTIONS + Retry-After
        var generousLimiter = new QuantitySuggestionRateLimiter(Clock.systemUTC(), 100, 100, 100);
        var capService = new QuantitySuggestionService(
                postRepo, followRepo, unitRepo, namedJdbc, entityManager, txManager, generousLimiter, Clock.systemUTC(), 50);
        List<Map<String, Object>> lines26 = new ArrayList<>();
        for (int i = 0; i < 26; i++) {
            lines26.add(Map.of("ingredientId", ingTomato, "amountText", "10", "unitId", unitG, "role", "main", "optional", false));
        }
        Map<String, Object> bulkPostReq = Map.of(
                "body", "Nhiều dòng " + suffix,
                "visibility", "public",
                "recipe", Map.of(
                        "title", "Nhiều dòng " + suffix,
                        "language", "vi",
                        "cuisineId", cuisineId,
                        "servings", 2,
                        "ingredients", lines26,
                        "steps", List.of("Nấu")));
        long capPost1 = json.readTree(send(author, "POST", "/api/member/posts", bulkPostReq).body()).get("id").asLong();
        long capPost2 = json.readTree(send(author, "POST", "/api/member/posts", bulkPostReq).body()).get("id").asLong();
        for (int i = 0; i < 50; i++) {
            long targetPost = i < 26 ? capPost1 : capPost2;
            int pos = i < 26 ? i : i - 26;
            assertThat(capService.submit(submitterB, targetPost,
                    suggestBody(pos, ingTomato, "10", unitG, 2, "20", unitG)).created()).isTrue();
        }
        assertThatThrownBy(() -> capService.submit(submitterB, capPost2,
                suggestBody(24, ingTomato, "10", unitG, 2, "20", unitG)))
                .isInstanceOfSatisfying(ErrorResponseException.class, e -> {
                    assertThat(e.getStatusCode().value()).isEqualTo(429);
                    assertThat(e.getBody().getProperties()).containsEntry("code", "TOO_MANY_OPEN_SUGGESTIONS");
                    assertThat(e.getHeaders().getFirst("Retry-After")).isNotBlank();
                });
    }

    @Test
    void pm02ExistingAmountWithZeroWidthJoinerCanBeSuggestedAndAcceptedAndNullByteNeverCauses500() throws Exception {
        Session author = loginMember(authorId);
        Session subA = loginMember(submitterA);

        String storedAmountWithZwj = "200\u200D";
        HttpResponse<String> postRes = send(author, "POST", "/api/member/posts", Map.of(
                "body", "Công thức có U+200D " + suffix,
                "visibility", "public",
                "recipe", Map.of(
                        "title", "Canh U+200D " + suffix,
                        "language", "vi",
                        "cuisineId", cuisineId,
                        "servings", 2,
                        "ingredients", List.of(
                                Map.of("ingredientId", ingTomato, "amountText", storedAmountWithZwj, "unitId", unitG,
                                        "role", "main", "optional", false)),
                        "steps", List.of("Bước 1"))));
        assertThat(postRes.statusCode()).as(postRes.body()).isEqualTo(201);
        JsonNode postNode = json.readTree(postRes.body());
        long postId = postNode.get("id").asLong();
        String recipeId = postNode.get("recipe").get("id").asText();

        // Snapshot type / length checks -> 400
        Map<String, Object> badTypeBase = new LinkedHashMap<>(suggestBody(0, ingTomato, "200", unitG, 2, "250", unitG));
        badTypeBase.put("baseAmountText", 123);
        assertThat(send(subA, "POST", "/api/member/posts/" + postId + "/quantity-suggestions", badTypeBase).statusCode())
                .isEqualTo(400);
        assertThat(send(subA, "POST", "/api/member/posts/" + postId + "/quantity-suggestions",
                suggestBody(0, ingTomato, "a".repeat(101), unitG, 2, "250", unitG)).statusCode())
                .isEqualTo(400);
        assertThat(send(subA, "POST", "/api/member/posts/" + postId + "/quantity-suggestions",
                suggestBody(0, "a".repeat(65), storedAmountWithZwj, unitG, 2, "250", unitG)).statusCode())
                .isEqualTo(400);

        // Snapshot mismatch (empty, blank, missing U+200D, or U+0000) -> 409 STALE (never 500)
        for (Map<String, Object> stalePayload : List.of(
                suggestBody(0, ingTomato, "", unitG, 2, "250", unitG),
                suggestBody(0, ingTomato, "   ", unitG, 2, "250", unitG),
                suggestBody(0, ingTomato, "200", unitG, 2, "250", unitG),
                suggestBody(0, ingTomato, "200\u0000", unitG, 2, "250", unitG),
                suggestBody(0, ingTomato, storedAmountWithZwj, unitG + "\u0000", 2, "250", unitG),
                suggestBody(0, ingTomato + "\u0000", storedAmountWithZwj, unitG, 2, "250", unitG))) {
            HttpResponse<String> staleRes = send(subA, "POST",
                    "/api/member/posts/" + postId + "/quantity-suggestions", stalePayload);
            assertThat(staleRes.statusCode()).as("stale payload %s -> %s", stalePayload, staleRes.body()).isEqualTo(409);
            assertThat(json.readTree(staleRes.body()).get("code").asText()).isEqualTo("STALE");
        }

        // Proposed amountText or unitId containing U+0000 -> 400 (never 500)
        assertThat(send(subA, "POST", "/api/member/posts/" + postId + "/quantity-suggestions",
                suggestBody(0, ingTomato, storedAmountWithZwj, unitG, 2, "250\u0000", unitG)).statusCode())
                .isEqualTo(400);
        assertThat(send(subA, "POST", "/api/member/posts/" + postId + "/quantity-suggestions",
                suggestBody(0, ingTomato, storedAmountWithZwj, unitG, 2, "250", unitG + "\u0000")).statusCode())
                .isEqualTo(400);

        // Exact snapshot with U+200D succeeds (201) and author can accept (200)
        HttpResponse<String> created = send(subA, "POST", "/api/member/posts/" + postId + "/quantity-suggestions",
                suggestBody(0, ingTomato, storedAmountWithZwj, unitG, 2, "250", unitTbsp));
        assertThat(created.statusCode()).as(created.body()).isEqualTo(201);
        long suggestionId = json.readTree(created.body()).get("id").asLong();

        HttpResponse<String> accepted = send(author, "POST",
                "/api/member/quantity-suggestions/incoming/" + suggestionId + "/decision",
                Map.of("decision", "accept"));
        assertThat(accepted.statusCode()).as(accepted.body()).isEqualTo(200);
        assertThat(json.readTree(accepted.body()).get("status").asText()).isEqualTo("accepted");
        assertThat(jdbc.queryForObject(
                "SELECT amount_text FROM recipe_ingredient WHERE recipe_id = ? AND position = 0",
                String.class, recipeId)).isEqualTo("250");
        assertThat(jdbc.queryForObject(
                "SELECT unit_id FROM recipe_ingredient WHERE recipe_id = ? AND position = 0",
                String.class, recipeId)).isEqualTo(unitTbsp);
    }
}
