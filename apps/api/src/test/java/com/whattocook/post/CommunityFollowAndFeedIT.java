package com.whattocook.post;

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
import com.whattocook.member.MemberAccount;
import com.whattocook.member.MemberAccountRepository;
import com.whattocook.member.MemberFollowRateLimiter;
import com.whattocook.post.CommunityPostIT.AdjustableClock;
import com.whattocook.post.CommunityPostIT.SqlRecorder;
import jakarta.servlet.http.Cookie;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

@AutoConfigureMockMvc
@Import({
    CommunityPostIT.AdjustableClockConfig.class,
    CommunityPostIT.SqlRecorderConfig.class
})
class CommunityFollowAndFeedIT extends AbstractPostgresIT {

    private static final String PASSWORD = "safe-passphrase-12345";

    record MemberSession(long memberId, Cookie sessionCookie, Cookie xsrfCookie, String xsrfToken) {}

    @Autowired MockMvc mvc;
    @Autowired JdbcTemplate jdbc;
    @Autowired ObjectMapper objectMapper;
    @Autowired MemberAccountRepository memberAccountRepository;
    @Autowired PasswordEncoder passwordEncoder;
    @Autowired AdjustableClock clock;
    @Autowired PostRateLimiter postRateLimiter;
    @Autowired MemberFollowRateLimiter followRateLimiter;
    @Autowired PostValidator postValidator;
    @Autowired SqlRecorder sqlRecorder;
    @org.springframework.test.context.bean.override.mockito.MockitoSpyBean
    org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate reactionJdbc;

    @MockitoBean JavaMailSender javaMailSender;

    @BeforeEach
    void setUp() {
        cleanAllTables();
        seedCatalog();
        clock.advance(Duration.ofHours(2));
        postRateLimiter.purgeExpired();
        followRateLimiter.purgeExpired();
        sqlRecorder.clear();
    }

    @AfterEach
    void tearDown() {
        cleanAllTables();
    }

    private void cleanAllTables() {
        jdbc.execute(
                "TRUNCATE TABLE post, member_follow, member_action_token, member_rate_limit_event, member_account, recipe_view_dedupe, recipe_view_daily, audit_log, recipe_step, recipe_ingredient, recipe, ingredient_alias, ingredient, unit, cuisine RESTART IDENTITY CASCADE");
    }

    private void seedCatalog() {
        jdbc.update(
                """
                INSERT INTO cuisine (id, name_vi, name_en) VALUES
                    ('vietnamese', 'Việt', 'Vietnamese'),
                    ('korean', 'Hàn', 'Korean')
                """);
        jdbc.update("INSERT INTO unit (id, name_vi, name_en) VALUES ('g', 'gam', 'g')");
        jdbc.update(
                """
                INSERT INTO ingredient (id, name_vi, name_en, default_available) VALUES
                    ('beef', 'Thịt bò', 'Beef', FALSE)
                """);
    }

    private MemberSession createAndLoginMember(String email, String displayName) throws Exception {
        Instant now = clock.instant();
        MemberAccount account = new MemberAccount(email, displayName, "vi", now);
        account.activateWithPassword(passwordEncoder.encode(PASSWORD), now);
        MemberAccount saved = memberAccountRepository.saveAndFlush(account);
        return loginExistingMember(saved.getId(), email);
    }

    private MemberSession loginExistingMember(long memberId, String email) throws Exception {
        MvcResult csrfResult = mvc.perform(get("/api/member/csrf"))
                .andExpect(status().isOk())
                .andReturn();
        Cookie xsrfCookie = csrfResult.getResponse().getCookie("WTC_MEMBER_XSRF");
        String xsrfToken = objectMapper.readTree(csrfResult.getResponse().getContentAsString())
                .get("token").asText();

        String loginPayload = objectMapper.writeValueAsString(Map.of("email", email, "password", PASSWORD));
        MvcResult loginResult = mvc.perform(post("/api/member/login")
                        .cookie(xsrfCookie)
                        .header("X-MEMBER-XSRF-TOKEN", xsrfToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(loginPayload))
                .andExpect(status().isOk())
                .andReturn();

        Cookie sessionCookie = loginResult.getResponse().getCookie("WTC_MEMBER_SESSION");
        return new MemberSession(memberId, sessionCookie, xsrfCookie, xsrfToken);
    }

    private long createUnverifiedMember(String email, String displayName) {
        MemberAccount account = new MemberAccount(email, displayName, "vi", clock.instant());
        return memberAccountRepository.saveAndFlush(account).getId();
    }

    private long createPost(
            MemberSession author, String body, String visibility, String recipeTitle, String videoUrl)
            throws Exception {
        Map<String, Object> payload = new java.util.HashMap<>();
        payload.put("body", body);
        payload.put("visibility", visibility);
        if (recipeTitle != null) {
            payload.put("recipe", Map.of(
                    "title", recipeTitle,
                    "language", "vi",
                    "cuisineId", "vietnamese",
                    "servings", 2,
                    "ingredients", List.of(Map.of(
                            "ingredientId", "beef",
                            "amountText", "200",
                            "unitId", "g",
                            "role", "main",
                            "optional", false)),
                    "steps", List.of("Nấu chín.")));
        }
        if (videoUrl != null) {
            payload.put("video", Map.of("url", videoUrl));
        }
        MvcResult res = mvc.perform(post("/api/member/posts")
                        .cookie(author.sessionCookie(), author.xsrfCookie())
                        .header("X-MEMBER-XSRF-TOKEN", author.xsrfToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(payload)))
                .andExpect(status().isCreated())
                .andReturn();
        return objectMapper.readTree(res.getResponse().getContentAsString()).get("id").asLong();
    }

    @Test
    void ac1AndAc2FollowIdempotentConcurrentUniform404RelationAndRateLimit() throws Exception {
        MemberSession alice = createAndLoginMember("alice@example.com", "Alice");
        MemberSession bob = createAndLoginMember("bob@example.com", "Bob");
        MemberSession privateOnly = createAndLoginMember("priv@example.com", "PrivOnly");
        MemberSession friendsOnly = createAndLoginMember("friends@example.com", "FriendsOnly");
        MemberSession hiddenOnly = createAndLoginMember("hidden@example.com", "HiddenOnly");
        MemberSession deletedAuthor = createAndLoginMember("del@example.com", "DeletedAuthor");
        long unverifiedId = createUnverifiedMember("unverified@example.com", "Unverified");

        createPost(bob, "Bob public post", "public", null, null);
        createPost(privateOnly, "Only private", "private", null, null);
        createPost(friendsOnly, "Only friends", "friends", null, null);
        long hiddenPostId = createPost(hiddenOnly, "Will hide", "public", null, null);
        jdbc.update("UPDATE post SET status = 'hidden', hidden_reason = 'test' WHERE id = ?", hiddenPostId);

        long delPostId = createPost(deletedAuthor, "Will delete account", "public", null, null);
        assertThat(delPostId).isPositive();
        mvc.perform(post("/api/member/account/delete")
                        .cookie(deletedAuthor.sessionCookie(), deletedAuthor.xsrfCookie())
                        .header("X-MEMBER-XSRF-TOKEN", deletedAuthor.xsrfToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"password\":\"" + PASSWORD + "\"}"))
                .andExpect(status().isOk());

        // Security chain boundaries: GET không session -> 401; PUT/DELETE có CSRF nhưng không session -> 401; có session thiếu CSRF -> 403; ROLE_ADMIN -> 403
        mvc.perform(get("/api/member/feed")).andExpect(status().isUnauthorized());
        mvc.perform(put("/api/member/members/{id}/follow", bob.memberId())
                        .cookie(alice.xsrfCookie())
                        .header("X-MEMBER-XSRF-TOKEN", alice.xsrfToken()))
                .andExpect(status().isUnauthorized());
        mvc.perform(delete("/api/member/members/{id}/follow", bob.memberId())
                        .cookie(alice.xsrfCookie())
                        .header("X-MEMBER-XSRF-TOKEN", alice.xsrfToken()))
                .andExpect(status().isUnauthorized());
        mvc.perform(get("/api/member/members/{id}/relation", bob.memberId()).with(user("admin").roles("ADMIN")))
                .andExpect(status().isForbidden());
        mvc.perform(put("/api/member/members/{id}/follow", bob.memberId()).cookie(alice.sessionCookie()))
                .andExpect(status().isForbidden());
        mvc.perform(delete("/api/member/members/{id}/follow", bob.memberId()).cookie(alice.sessionCookie()))
                .andExpect(status().isForbidden());
        // Deleted account session mất quyền ngay
        mvc.perform(get("/api/member/feed").cookie(deletedAuthor.sessionCookie()))
                .andExpect(status().isUnauthorized());

        // Chính chủ chưa có bài công khai (chỉ có private) vẫn xem được /api/member/members/{myId}/posts
        MvcResult privOnlyOwnRes = mvc.perform(get("/api/member/members/{id}/posts", privateOnly.memberId())
                        .cookie(privateOnly.sessionCookie()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(1))
                .andExpect(jsonPath("$.items[0].visibility").value("private"))
                .andReturn();
        assertThat(extractIds(objectMapper.readTree(privOnlyOwnRes.getResponse().getContentAsString()).get("items")))
                .hasSize(1);

        // Self-follow -> 400 CANNOT_FOLLOW_SELF (không tốn quota)
        mvc.perform(put("/api/member/members/{id}/follow", alice.memberId())
                        .cookie(alice.sessionCookie(), alice.xsrfCookie())
                        .header("X-MEMBER-XSRF-TOKEN", alice.xsrfToken()))
                .andExpect(status().isBadRequest())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.code").value("CANNOT_FOLLOW_SELF"));

        // 404 đồng nhất so byte cho mọi mục tiêu không hợp lệ (không tồn tại / chưa xác minh / chưa có bài công khai / đã xóa)
        byte[] member404Bytes = mvc.perform(put("/api/member/members/{id}/follow", 999999L)
                        .cookie(alice.sessionCookie(), alice.xsrfCookie())
                        .header("X-MEMBER-XSRF-TOKEN", alice.xsrfToken()))
                .andExpect(status().isNotFound())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.code").value("NOT_FOUND"))
                .andReturn().getResponse().getContentAsByteArray();

        for (String badTarget : List.of(
                "not-a-number",
                "0",
                String.valueOf(unverifiedId),
                String.valueOf(privateOnly.memberId()),
                String.valueOf(friendsOnly.memberId()),
                String.valueOf(hiddenOnly.memberId()),
                String.valueOf(deletedAuthor.memberId()))) {
            byte[] putFollow404 = mvc.perform(put("/api/member/members/{id}/follow", badTarget)
                            .cookie(alice.sessionCookie(), alice.xsrfCookie())
                            .header("X-MEMBER-XSRF-TOKEN", alice.xsrfToken()))
                    .andExpect(status().isNotFound())
                    .andReturn().getResponse().getContentAsByteArray();
            assertThat(putFollow404).isEqualTo(member404Bytes);

            byte[] rel404 = mvc.perform(get("/api/member/members/{id}/relation", badTarget)
                            .cookie(alice.sessionCookie()))
                    .andExpect(status().isNotFound())
                    .andReturn().getResponse().getContentAsByteArray();
            assertThat(rel404).isEqualTo(member404Bytes);
        }

        // Public profile 404 đồng nhất so byte & allowlist khi có bài công khai
        byte[] public404Bytes = mvc.perform(get("/api/public/members/{id}", 999999L))
                .andExpect(status().isNotFound())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.code").value("NOT_FOUND"))
                .andReturn().getResponse().getContentAsByteArray();

        for (String badTarget : List.of(
                "not-a-number",
                "0",
                String.valueOf(unverifiedId),
                String.valueOf(privateOnly.memberId()),
                String.valueOf(friendsOnly.memberId()),
                String.valueOf(hiddenOnly.memberId()),
                String.valueOf(deletedAuthor.memberId()))) {
            assertThat(mvc.perform(get("/api/public/members/{id}", badTarget))
                    .andExpect(status().isNotFound())
                    .andReturn().getResponse().getContentAsByteArray())
                    .isEqualTo(public404Bytes);
            assertThat(mvc.perform(get("/api/public/members/{id}/posts", badTarget))
                    .andExpect(status().isNotFound())
                    .andReturn().getResponse().getContentAsByteArray())
                    .isEqualTo(public404Bytes);
        }

        mvc.perform(get("/api/public/members/{id}", bob.memberId()))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.id").value(bob.memberId()))
                .andExpect(jsonPath("$.displayName").value("Bob"))
                .andExpect(jsonPath("$.publicPostCount").value(1))
                .andExpect(jsonPath("$.email").doesNotExist())
                .andExpect(jsonPath("$.createdAt").doesNotExist())
                .andExpect(jsonPath("$.followerCount").doesNotExist())
                .andExpect(jsonPath("$.followingCount").doesNotExist())
                .andExpect(jsonPath("$.verified").doesNotExist());

        // Follow đồng thời song song (4 luồng cùng PUT) -> tất cả 204, đúng 1 hàng
        ExecutorService pool = Executors.newFixedThreadPool(4);
        try {
            CountDownLatch gate = new CountDownLatch(1);
            List<Future<Integer>> futures = new ArrayList<>();
            for (int i = 0; i < 4; i++) {
                futures.add(pool.submit(() -> {
                    gate.await();
                    return mvc.perform(put("/api/member/members/{id}/follow", bob.memberId())
                                    .cookie(alice.sessionCookie(), alice.xsrfCookie())
                                    .header("X-MEMBER-XSRF-TOKEN", alice.xsrfToken()))
                            .andReturn().getResponse().getStatus();
                }));
            }
            gate.countDown();
            for (Future<Integer> f : futures) {
                assertThat(f.get(10, TimeUnit.SECONDS)).isEqualTo(204);
            }
        } finally {
            pool.shutdownNow();
        }
        assertThat(jdbc.queryForObject(
                "SELECT COUNT(*) FROM member_follow WHERE follower_id = ? AND followee_id = ?",
                Integer.class,
                alice.memberId(),
                bob.memberId())).isEqualTo(1);

        // Relation: chính chủ (chỉ có private) -> vẫn 404 đồng nhất, không đổi quy tắc 404
        assertThat(mvc.perform(get("/api/member/members/{id}/relation", privateOnly.memberId())
                        .cookie(privateOnly.sessionCookie()))
                .andExpect(status().isNotFound())
                .andReturn().getResponse().getContentAsByteArray())
                .isEqualTo(member404Bytes);

        // Relation: chính chủ (đã có bài public) -> self=true, các cờ khác false
        mvc.perform(get("/api/member/members/{id}/relation", bob.memberId()).cookie(bob.sessionCookie()))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.following").value(false))
                .andExpect(jsonPath("$.followedBy").value(false))
                .andExpect(jsonPath("$.mutual").value(false))
                .andExpect(jsonPath("$.self").value(true));

        // Relation: Alice -> Bob (1 chiều)
        mvc.perform(get("/api/member/members/{id}/relation", bob.memberId()).cookie(alice.sessionCookie()))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.following").value(true))
                .andExpect(jsonPath("$.followedBy").value(false))
                .andExpect(jsonPath("$.mutual").value(false))
                .andExpect(jsonPath("$.self").value(false));

        // Bob -> Alice (thành mutual) -> Bob thấy alice có bài public trước để follow lại
        createPost(alice, "Alice public post", "public", null, null);
        mvc.perform(put("/api/member/members/{id}/follow", alice.memberId())
                        .cookie(bob.sessionCookie(), bob.xsrfCookie())
                        .header("X-MEMBER-XSRF-TOKEN", bob.xsrfToken()))
                .andExpect(status().isNoContent());

        mvc.perform(get("/api/member/members/{id}/relation", bob.memberId()).cookie(alice.sessionCookie()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.following").value(true))
                .andExpect(jsonPath("$.followedBy").value(true))
                .andExpect(jsonPath("$.mutual").value(true))
                .andExpect(jsonPath("$.self").value(false));

        // Unfollow 1 chiều -> mất mutual NGAY lập tức; unfollow lặp/không tồn tại vẫn 204
        mvc.perform(delete("/api/member/members/{id}/follow", alice.memberId())
                        .cookie(bob.sessionCookie(), bob.xsrfCookie())
                        .header("X-MEMBER-XSRF-TOKEN", bob.xsrfToken()))
                .andExpect(status().isNoContent());

        mvc.perform(get("/api/member/members/{id}/relation", bob.memberId()).cookie(alice.sessionCookie()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.following").value(true))
                .andExpect(jsonPath("$.followedBy").value(false))
                .andExpect(jsonPath("$.mutual").value(false));

        // Unfollow cả khi không tồn tại hay mục tiêu không tồn tại -> luôn 204
        mvc.perform(delete("/api/member/members/{id}/follow", 999999L)
                        .cookie(bob.sessionCookie(), bob.xsrfCookie())
                        .header("X-MEMBER-XSRF-TOKEN", bob.xsrfToken()))
                .andExpect(status().isNoContent());

        // Rate limit follow/unfollow (60/h): đã dùng 2 lượt của Bob (1 follow + 2 unfollow = 3 lượt).
        // Gửi thêm 10 lần lỗi 400/404 không tiêu thụ quota.
        for (int i = 0; i < 10; i++) {
            mvc.perform(put("/api/member/members/{id}/follow", bob.memberId())
                            .cookie(bob.sessionCookie(), bob.xsrfCookie())
                            .header("X-MEMBER-XSRF-TOKEN", bob.xsrfToken()))
                    .andExpect(status().isBadRequest());
            mvc.perform(put("/api/member/members/{id}/follow", 999999L)
                            .cookie(bob.sessionCookie(), bob.xsrfCookie())
                            .header("X-MEMBER-XSRF-TOKEN", bob.xsrfToken()))
                    .andExpect(status().isNotFound());
        }
        // Bob còn 57 lượt hợp lệ nữa -> 57 lần thành công (tổng 60), lần thứ 61 -> 429 + Retry-After
        for (int i = 0; i < 57; i++) {
            mvc.perform(put("/api/member/members/{id}/follow", alice.memberId())
                            .cookie(bob.sessionCookie(), bob.xsrfCookie())
                            .header("X-MEMBER-XSRF-TOKEN", bob.xsrfToken()))
                    .andExpect(status().isNoContent());
        }
        mvc.perform(put("/api/member/members/{id}/follow", alice.memberId())
                        .cookie(bob.sessionCookie(), bob.xsrfCookie())
                        .header("X-MEMBER-XSRF-TOKEN", bob.xsrfToken()))
                .andExpect(status().isTooManyRequests())
                .andExpect(header().exists(HttpHeaders.RETRY_AFTER))
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.code").value("TOO_MANY_REQUESTS"));
    }

    @Test
    void ac3Ac4Ac7MatrixRolesVisibilitiesAllowlistExcerptAndNoRecipeOrViewLeak() throws Exception {
        MemberSession author = createAndLoginMember("author@example.com", "Chef Author");
        MemberSession mutual = createAndLoginMember("mutual@example.com", "Mutual Friend");
        MemberSession oneWay = createAndLoginMember("oneway@example.com", "OneWay Follower");
        MemberSession stranger = createAndLoginMember("stranger@example.com", "Stranger");

        String longBodyWithEmojiAndHtml =
                "<script>alert(1)</script> " + "a".repeat(252) + "\uD83C\uDF5C\uD83C\uDF5C extra-tail-beyond-280";
        long pubId = createPost(
                author, longBodyWithEmojiAndHtml, "public", "Phở bò", "https://youtu.be/dQw4w9WgXcQ");
        long friendsId = createPost(
                author, "Bạn bè xem được", "friends", "Bún chả", "https://www.tiktok.com/@chef/video/123456");
        long privId = createPost(author, "Chỉ mình tôi", "private", "Bí mật riêng", null);
        long hiddenId = createPost(author, "Nội dung bị ẩn", "public", "Món bị ẩn", null);
        long deletedId = createPost(author, "Đã xóa", "public", "Món đã xóa", null);
        long withdrawnRecipePostId = createPost(author, "Tắt công thức", "public", "Sẽ rút", null);

        // Bài của chính mutual (public) để kiểm tra KHÔNG xuất hiện trong /api/member/feed của chính mutual
        long mutualOwnPostId = createPost(mutual, "Bài của chính mutual", "public", null, null);
        // Bài của stranger để kiểm tra không lọt /api/member/feed của mutual
        long strangerPostId = createPost(stranger, "Bài người lạ", "public", null, null);

        // Thiết lập quan hệ: mutual <-> author (2 chiều); oneWay -> author (1 chiều)
        mvc.perform(put("/api/member/members/{id}/follow", author.memberId())
                        .cookie(mutual.sessionCookie(), mutual.xsrfCookie())
                        .header("X-MEMBER-XSRF-TOKEN", mutual.xsrfToken()))
                .andExpect(status().isNoContent());
        mvc.perform(put("/api/member/members/{id}/follow", mutual.memberId())
                        .cookie(author.sessionCookie(), author.xsrfCookie())
                        .header("X-MEMBER-XSRF-TOKEN", author.xsrfToken()))
                .andExpect(status().isNoContent());
        mvc.perform(put("/api/member/members/{id}/follow", author.memberId())
                        .cookie(oneWay.sessionCookie(), oneWay.xsrfCookie())
                        .header("X-MEMBER-XSRF-TOKEN", oneWay.xsrfToken()))
                .andExpect(status().isNoContent());

        // Đánh dấu hidden, deleted, và removeRecipe
        String friendsRecipeId = jdbc.queryForObject("SELECT recipe_id FROM post WHERE id = ?", String.class, friendsId);
        String hiddenRecipeId = jdbc.queryForObject("SELECT recipe_id FROM post WHERE id = ?", String.class, hiddenId);
        String deletedRecipeId = jdbc.queryForObject("SELECT recipe_id FROM post WHERE id = ?", String.class, deletedId);
        String privRecipeId = jdbc.queryForObject("SELECT recipe_id FROM post WHERE id = ?", String.class, privId);

        jdbc.update("UPDATE post SET status = 'hidden', hidden_reason = 'Lý do nội bộ' WHERE id = ?", hiddenId);
        jdbc.update("UPDATE post SET status = 'deleted' WHERE id = ?", deletedId);
        mvc.perform(put("/api/member/posts/{id}", withdrawnRecipePostId)
                        .cookie(author.sessionCookie(), author.xsrfCookie())
                        .header("X-MEMBER-XSRF-TOKEN", author.xsrfToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"body\":\"Đã tắt công thức\",\"visibility\":\"public\",\"removeRecipe\":true,\"version\":0}"))
                .andExpect(status().isOk());

        // 1. Khám phá (/api/public/feed) & Public member posts: chỉ public+published, allowlist DTO chặt
        MvcResult pubFeedRes = mvc.perform(get("/api/public/feed"))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andReturn();
        JsonNode pubFeedItems = objectMapper.readTree(pubFeedRes.getResponse().getContentAsString()).get("items");
        List<Long> pubFeedIds = extractIds(pubFeedItems);
        assertThat(pubFeedIds).containsExactlyInAnyOrder(strangerPostId, mutualOwnPostId, withdrawnRecipePostId, pubId);
        assertThat(pubFeedIds).doesNotContain(friendsId, privId, hiddenId, deletedId);

        // Kiểm tra từng field allowlist trên item đầu tiên có recipe & video
        JsonNode pubItem = findItemById(pubFeedItems, pubId);
        assertThat(pubItem.get("author").get("id").asLong()).isEqualTo(author.memberId());
        assertThat(pubItem.get("author").get("displayName").asText()).isEqualTo("Chef Author");
        String excerpt = pubItem.get("excerpt").asText();
        assertThat(excerpt.codePointCount(0, excerpt.length())).isEqualTo(280);
        assertThat(Character.isHighSurrogate(excerpt.charAt(excerpt.length() - 1))).isFalse();
        assertThat(excerpt).startsWith("<script>alert(1)</script> ");
        assertThat(pubItem.get("hasRecipe").asBoolean()).isTrue();
        assertThat(pubItem.get("recipe").get("title").asText()).isEqualTo("Phở bò");
        assertThat(pubItem.get("recipe").get("cuisine").get("id").asText()).isEqualTo("vietnamese");
        assertThat(pubItem.get("video").get("provider").asText()).isEqualTo("youtube");
        // Cấm rò rỉ các trường không nằm trong allowlist
        assertThat(pubItem.has("visibility")).isFalse();
        assertThat(pubItem.has("status")).isFalse();
        assertThat(pubItem.has("body")).isFalse();
        assertThat(pubItem.has("hiddenReason")).isFalse();
        assertThat(pubItem.has("version")).isFalse();
        assertThat(pubItem.has("email")).isFalse();
        assertThat(pubItem.get("video").has("videoId")).isFalse();
        assertThat(pubItem.get("video").has("sourceUrl")).isFalse();
        assertThat(pubItem.get("video").has("embeddable")).isFalse();

        // Bài đã removeRecipe -> hasRecipe=false, recipe=null
        JsonNode withdrawnItem = findItemById(pubFeedItems, withdrawnRecipePostId);
        assertThat(withdrawnItem.get("hasRecipe").asBoolean()).isFalse();
        assertThat(withdrawnItem.get("recipe").isNull()).isTrue();

        // Public member posts của author
        MvcResult pubMemberPosts = mvc.perform(get("/api/public/members/{id}/posts", author.memberId()))
                .andExpect(status().isOk())
                .andReturn();
        assertThat(extractIds(objectMapper.readTree(pubMemberPosts.getResponse().getContentAsString()).get("items")))
                .containsExactly(withdrawnRecipePostId, pubId);

        // 2. Ma trận quyền qua /api/member/feed và /api/member/members/{id}/posts
        // Stranger: không follow ai -> feed rỗng; xem profile author chỉ thấy public
        mvc.perform(get("/api/member/feed").cookie(stranger.sessionCookie()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items").isEmpty())
                .andExpect(jsonPath("$.hasMore").value(false));
        MvcResult strangerProfile = mvc.perform(get("/api/member/members/{id}/posts", author.memberId())
                        .cookie(stranger.sessionCookie()))
                .andExpect(status().isOk()).andReturn();
        assertThat(extractIds(objectMapper.readTree(strangerProfile.getResponse().getContentAsString()).get("items")))
                .containsExactly(withdrawnRecipePostId, pubId);

        // 1-way follower: feed và profile author chỉ thấy public (KHÔNG thấy friends/private/hidden/deleted)
        MvcResult oneWayFeed = mvc.perform(get("/api/member/feed").cookie(oneWay.sessionCookie()))
                .andExpect(status().isOk()).andReturn();
        assertThat(extractIds(objectMapper.readTree(oneWayFeed.getResponse().getContentAsString()).get("items")))
                .containsExactly(withdrawnRecipePostId, pubId);
        MvcResult oneWayProfile = mvc.perform(get("/api/member/members/{id}/posts", author.memberId())
                        .cookie(oneWay.sessionCookie()))
                .andExpect(status().isOk()).andReturn();
        assertThat(extractIds(objectMapper.readTree(oneWayProfile.getResponse().getContentAsString()).get("items")))
                .containsExactly(withdrawnRecipePostId, pubId);

        // Mutual friend: feed thấy public + friends của author (KHÔNG thấy bài của chính mutual, private, hidden, deleted)
        MvcResult mutualFeed = mvc.perform(get("/api/member/feed").cookie(mutual.sessionCookie()))
                .andExpect(status().isOk()).andReturn();
        JsonNode mutualItems = objectMapper.readTree(mutualFeed.getResponse().getContentAsString()).get("items");
        assertThat(extractIds(mutualItems)).containsExactly(withdrawnRecipePostId, friendsId, pubId);
        JsonNode mutualFriendPost = findItemById(mutualItems, friendsId);
        assertThat(mutualFriendPost.get("visibility").asText()).isEqualTo("friends");
        assertThat(mutualFriendPost.get("video").get("provider").asText()).isEqualTo("tiktok");
        assertThat(mutualFriendPost.get("video").has("sourceUrl")).isFalse();

        // Mutual xem profile author thấy public + friends
        MvcResult mutualProfile = mvc.perform(get("/api/member/members/{id}/posts", author.memberId())
                        .cookie(mutual.sessionCookie()))
                .andExpect(status().isOk()).andReturn();
        assertThat(extractIds(objectMapper.readTree(mutualProfile.getResponse().getContentAsString()).get("items")))
                .containsExactly(withdrawnRecipePostId, friendsId, pubId);

        // Chính chủ xem profile của mình: thấy public + friends + private + hidden (chỉ thông báo), KHÔNG thấy deleted
        MvcResult ownProfile = mvc.perform(get("/api/member/members/{id}/posts", author.memberId())
                        .cookie(author.sessionCookie()))
                .andExpect(status().isOk()).andReturn();
        JsonNode ownItems = objectMapper.readTree(ownProfile.getResponse().getContentAsString()).get("items");
        assertThat(extractIds(ownItems)).containsExactly(withdrawnRecipePostId, hiddenId, privId, friendsId, pubId);
        JsonNode ownHidden = findItemById(ownItems, hiddenId);
        assertThat(ownHidden.get("status").asText()).isEqualTo("hidden");
        assertThat(ownHidden.get("hiddenNotice").asText()).isEqualTo(PostService.HIDDEN_NOTICE_TEXT);
        assertThat(ownHidden.get("excerpt").isNull()).isTrue();
        assertThat(ownHidden.get("hasRecipe").asBoolean()).isFalse();
        assertThat(ownHidden.get("recipe").isNull()).isTrue();
        assertThat(ownHidden.get("video").isNull()).isTrue();
        assertThat(ownHidden.has("hiddenReason")).isFalse();

        // Unfollow 1 chiều trong lúc đang đọc feed -> bài friends biến mất ngay ở request kế tiếp!
        mvc.perform(delete("/api/member/members/{id}/follow", mutual.memberId())
                        .cookie(author.sessionCookie(), author.xsrfCookie())
                        .header("X-MEMBER-XSRF-TOKEN", author.xsrfToken()))
                .andExpect(status().isNoContent());

        MvcResult afterUnfollowFeed = mvc.perform(get("/api/member/feed").cookie(mutual.sessionCookie()))
                .andExpect(status().isOk()).andReturn();
        assertThat(extractIds(objectMapper.readTree(afterUnfollowFeed.getResponse().getContentAsString()).get("items")))
                .containsExactly(withdrawnRecipePostId, pubId);

        MvcResult afterUnfollowProfile = mvc.perform(get("/api/member/members/{id}/posts", author.memberId())
                        .cookie(mutual.sessionCookie()))
                .andExpect(status().isOk()).andReturn();
        assertThat(extractIds(objectMapper.readTree(afterUnfollowProfile.getResponse().getContentAsString()).get("items")))
                .containsExactly(withdrawnRecipePostId, pubId);

        // Target chỉ còn bài friends (0 bài public) nhưng đang mutual -> mutual vẫn xem được qua /api/member/members/{id}/posts, stranger/1-way vẫn 404
        MemberSession mutualFriendsOnly = createAndLoginMember("mfo@example.com", "MutualFriendsOnly");
        long mfoPub = createPost(mutualFriendsOnly, "Tạm public để follow", "public", null, null);
        long mfoFriends = createPost(mutualFriendsOnly, "Chỉ bạn bè thôi", "friends", null, null);
        mvc.perform(put("/api/member/members/{id}/follow", mutualFriendsOnly.memberId())
                        .cookie(mutual.sessionCookie(), mutual.xsrfCookie())
                        .header("X-MEMBER-XSRF-TOKEN", mutual.xsrfToken()))
                .andExpect(status().isNoContent());
        mvc.perform(put("/api/member/members/{id}/follow", mutual.memberId())
                        .cookie(mutualFriendsOnly.sessionCookie(), mutualFriendsOnly.xsrfCookie())
                        .header("X-MEMBER-XSRF-TOKEN", mutualFriendsOnly.xsrfToken()))
                .andExpect(status().isNoContent());
        jdbc.update("UPDATE post SET visibility = 'private' WHERE id = ?", mfoPub);
        MvcResult mfoMutualProfile = mvc.perform(get("/api/member/members/{id}/posts", mutualFriendsOnly.memberId())
                        .cookie(mutual.sessionCookie()))
                .andExpect(status().isOk())
                .andReturn();
        assertThat(extractIds(objectMapper.readTree(mfoMutualProfile.getResponse().getContentAsString()).get("items")))
                .containsExactly(mfoFriends);
        mvc.perform(get("/api/member/members/{id}/posts", mutualFriendsOnly.memberId())
                        .cookie(stranger.sessionCookie()))
                .andExpect(status().isNotFound());

        // Hồi quy rò rỉ recipe + không gọi recordPublicView
        for (String blockedRecipeId : List.of(friendsRecipeId, privRecipeId, hiddenRecipeId, deletedRecipeId)) {
            mvc.perform(get("/api/public/recipes/{id}", blockedRecipeId)).andExpect(status().isNotFound());
        }
        mvc.perform(get("/api/public/recipes/ids"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(1));
        mvc.perform(post("/api/public/recipes/match")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"q\":\"Bún\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.results.length()").value(0));
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM recipe_view_daily", Integer.class)).isZero();
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM recipe_view_dedupe", Integer.class)).isZero();
    }

    @Test
    void ac5Ac6FilterBeforeLimitKeysetStabilityTieBreakerAndBadCursorSizeEdges() throws Exception {
        MemberSession author = createAndLoginMember("paging@example.com", "PagingAuthor");
        MemberSession viewer = createAndLoginMember("viewer@example.com", "PagingViewer");

        // Chèn 25 bài cho author: 5 bài cũ hơn là public, 20 bài mới nhất là private/hidden/deleted/friends (viewer không mutual)
        // Kiểm tra lọc quyền TRƯỚC LIMIT: gọi size=5 phải trả ĐỦ 5 bài public (không bị trang rỗng/ngắn!)
        Instant baseTs = Instant.parse("2026-12-24T01:00:00Z");
        List<Long> publicIdsAsc = new ArrayList<>();
        for (int i = 0; i < 5; i++) {
            Instant ts = i < 2 ? baseTs : baseTs.plusSeconds(i); // 2 bài đầu trùng created_at để test tie-break id DESC
            long id = insertPostDirect(author.memberId(), "Public #" + i, "public", "published", ts);
            publicIdsAsc.add(id);
        }
        for (int i = 0; i < 20; i++) {
            String vis = i % 2 == 0 ? "private" : "friends";
            String status = i < 5 ? "hidden" : (i < 10 ? "deleted" : "published");
            insertPostDirect(author.memberId(), "Filtered #" + i, vis, status, baseTs.plusSeconds(100 + i));
        }

        mvc.perform(put("/api/member/members/{id}/follow", author.memberId())
                        .cookie(viewer.sessionCookie(), viewer.xsrfCookie())
                        .header("X-MEMBER-XSRF-TOKEN", viewer.xsrfToken()))
                .andExpect(status().isNoContent());

        // Trang size=5 lấy đủ 5 bài public theo thứ tự (created_at DESC, id DESC)
        List<Long> expectedDesc = List.of(
                publicIdsAsc.get(4),
                publicIdsAsc.get(3),
                publicIdsAsc.get(2),
                publicIdsAsc.get(1),
                publicIdsAsc.get(0));
        MvcResult publicFullRes = mvc.perform(get("/api/public/feed?size=5"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(5))
                .andExpect(jsonPath("$.hasMore").value(false))
                .andReturn();
        assertThat(extractIds(objectMapper.readTree(publicFullRes.getResponse().getContentAsString()).get("items")))
                .containsExactlyElementsOf(expectedDesc);

        MvcResult memberFullRes = mvc.perform(get("/api/member/feed?size=5").cookie(viewer.sessionCookie()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(5))
                .andExpect(jsonPath("$.hasMore").value(false))
                .andReturn();
        assertThat(extractIds(objectMapper.readTree(memberFullRes.getResponse().getContentAsString()).get("items")))
                .containsExactlyElementsOf(expectedDesc);

        // Phân trang keyset ổn định khi chèn bài mới hơn & xóa bài ở trang 1 xen giữa
        MvcResult p1 = mvc.perform(get("/api/public/feed?size=2"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.hasMore").value(true))
                .andReturn();
        JsonNode p1Json = objectMapper.readTree(p1.getResponse().getContentAsString());
        assertThat(extractIds(p1Json.get("items"))).containsExactly(expectedDesc.get(0), expectedDesc.get(1));
        String cursor1 = p1Json.get("nextCursor").asText();

        // Xen giữa: thêm bài mới nhất và xóa bài thứ 2 (đã thuộc trang 1)
        insertPostDirect(author.memberId(), "Newest inserted", "public", "published", baseTs.plusSeconds(500));
        jdbc.update("UPDATE post SET status = 'deleted' WHERE id = ?", expectedDesc.get(1));

        // Trang 2 vẫn tiếp tục chính xác từ bài thứ 3 (gồm cả cặp trùng timestamp baseTs!)
        MvcResult p2 = mvc.perform(get("/api/public/feed?size=2&cursor=" + cursor1))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.hasMore").value(true))
                .andReturn();
        JsonNode p2Json = objectMapper.readTree(p2.getResponse().getContentAsString());
        assertThat(extractIds(p2Json.get("items"))).containsExactly(expectedDesc.get(2), expectedDesc.get(3));
        String cursor2 = p2Json.get("nextCursor").asText();

        MvcResult p3 = mvc.perform(get("/api/public/feed?size=2&cursor=" + cursor2))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.hasMore").value(false))
                .andReturn();
        assertThat(extractIds(objectMapper.readTree(p3.getResponse().getContentAsString()).get("items")))
                .containsExactly(expectedDesc.get(4));

        // Cursor sai đủ biên trên cả 4 endpoint phân trang -> 400 errors[] field=cursor, không 500
        List<String> badRawPayloads = List.of(
                "9223372036854775807.0:1",
                "31556889864403200.0:1",
                "31556889864403199.0:1",
                "253402300800.0:1",
                "-1.0:1",
                "-9223372036854775808.0:1",
                "1798002367.0:0",
                "1798002367.0:-5",
                "1798002367.-1:1",
                "1798002367.1000000000:1",
                "1798002367.0",
                "1798002367:1",
                "abc.0:1");
        List<String> badEncodedCursors = new ArrayList<>();
        for (String raw : badRawPayloads) {
            badEncodedCursors.add(Base64.getUrlEncoder().withoutPadding()
                    .encodeToString(raw.getBytes(StandardCharsets.UTF_8)));
        }
        badEncodedCursors.addAll(List.of("   ", "not-base64!", "abc+def", "abc/def", "YWJj", "a".repeat(129)));

        for (String badCursor : badEncodedCursors) {
            mvc.perform(get("/api/public/feed").queryParam("cursor", badCursor))
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"))
                    .andExpect(jsonPath("$.errors[0].field").value("cursor"));
            mvc.perform(get("/api/member/feed").cookie(viewer.sessionCookie()).queryParam("cursor", badCursor))
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"))
                    .andExpect(jsonPath("$.errors[0].field").value("cursor"));
            mvc.perform(get("/api/public/members/{id}/posts", author.memberId()).queryParam("cursor", badCursor))
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"))
                    .andExpect(jsonPath("$.errors[0].field").value("cursor"));
            mvc.perform(get("/api/member/members/{id}/posts", author.memberId())
                            .cookie(viewer.sessionCookie())
                            .queryParam("cursor", badCursor))
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"))
                    .andExpect(jsonPath("$.errors[0].field").value("cursor"));
        }

        // Size sai -> 400 errors[] field=size
        for (String badSize : List.of("0", "-1", "51", "abc", "99999999999999", " ", "")) {
            mvc.perform(get("/api/public/feed").queryParam("size", badSize))
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"))
                    .andExpect(jsonPath("$.errors[0].field").value("size"));
        }
        mvc.perform(get("/api/member/feed?size=5&size=10").cookie(viewer.sessionCookie()))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("size"));
    }

    @Test
    void ac6RejectsEmptyCursorWhitespaceCursorAndEmptySizeAcrossAllFourFeedEndpoints() throws Exception {
        MemberSession author = createAndLoginMember("qa35author@example.com", "Qa35Author");
        MemberSession viewer = createAndLoginMember("qa35viewer@example.com", "Qa35Viewer");

        Instant baseTs = clock.instant().minusSeconds(60);
        for (int i = 0; i < 3; i++) {
            insertPostDirect(author.memberId(), "Public #" + i, "public", "published", baseTs.plusSeconds(i));
        }
        mvc.perform(put("/api/member/members/{id}/follow", author.memberId())
                        .cookie(viewer.sessionCookie(), viewer.xsrfCookie())
                        .header("X-MEMBER-XSRF-TOKEN", viewer.xsrfToken()))
                .andExpect(status().isNoContent());

        record EndpointTarget(String basePath, Cookie sessionCookie) {}
        List<EndpointTarget> endpoints = List.of(
                new EndpointTarget("/api/public/feed", null),
                new EndpointTarget("/api/member/feed", viewer.sessionCookie()),
                new EndpointTarget("/api/public/members/" + author.memberId() + "/posts", null),
                new EndpointTarget("/api/member/members/" + author.memberId() + "/posts", viewer.sessionCookie()));

        for (EndpointTarget endpoint : endpoints) {
            // 1. Vắng key -> 200 trang đầu
            mvc.perform(withOptionalSession(get(endpoint.basePath()), endpoint.sessionCookie()))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.items.length()").value(3))
                    .andExpect(jsonPath("$.hasMore").value(false));

            // 2. Trang đầu size=2 tạo cursor hợp lệ -> gọi với cursor do API tạo -> 200
            MvcResult firstPage = mvc.perform(
                            withOptionalSession(get(endpoint.basePath() + "?size=2"), endpoint.sessionCookie()))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.items.length()").value(2))
                    .andExpect(jsonPath("$.hasMore").value(true))
                    .andReturn();
            String validCursor = objectMapper.readTree(firstPage.getResponse().getContentAsString())
                    .get("nextCursor")
                    .asText();
            mvc.perform(withOptionalSession(
                            get(endpoint.basePath() + "?size=2&cursor=" + validCursor), endpoint.sessionCookie()))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.items.length()").value(1))
                    .andExpect(jsonPath("$.hasMore").value(false));

            // 3. cursor= rỗng, ?cursor (không dấu '='), và cursor=%20 -> 400 ProblemDetail errors[].field=cursor
            for (String query : List.of("?cursor=", "?cursor", "?cursor=%20")) {
                mvc.perform(withOptionalSession(get(URI.create(endpoint.basePath() + query)), endpoint.sessionCookie()))
                        .andExpect(status().isBadRequest())
                        .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"))
                        .andExpect(jsonPath("$.errors[0].field").value("cursor"))
                        .andExpect(jsonPath("$.errors[0].code").value("INVALID_PARAMETER"));
            }

            // 4. size= rỗng và ?size (không dấu '=') -> 400 ProblemDetail errors[].field=size
            for (String query : List.of("?size=", "?size")) {
                mvc.perform(withOptionalSession(get(URI.create(endpoint.basePath() + query)), endpoint.sessionCookie()))
                        .andExpect(status().isBadRequest())
                        .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"))
                        .andExpect(jsonPath("$.errors[0].field").value("size"))
                        .andExpect(jsonPath("$.errors[0].code").value("INVALID_PARAMETER"));
            }
        }
    }

    private static MockHttpServletRequestBuilder withOptionalSession(
            MockHttpServletRequestBuilder builder, Cookie sessionCookie) {
        return sessionCookie == null ? builder : builder.cookie(sessionCookie);
    }

    @Test
    void ac8ConstantSqlCountNoNPlusOneAndPostgresExplainUsesIndexesWithoutPlannerForcing() throws Exception {
        MemberSession author = createAndLoginMember("sqlproof@example.com", "SqlProof");
        MemberSession viewer = createAndLoginMember("sqlviewer@example.com", "SqlViewer");

        // Tạo 50 extra members + 600 quan hệ follow để member_follow đủ lớn cho EXPLAIN dùng member_follow_pkey
        List<MemberSession> extraAuthors = new ArrayList<>();
        List<Object[]> extraAccountRows = new ArrayList<>();
        Instant acctNow = clock.instant();
        String hash = passwordEncoder.encode(PASSWORD);
        for (int a = 0; a < 50; a++) {
            extraAccountRows.add(new Object[] {
                "extra" + a + "@example.com", "Chef " + a, "vi", hash, Timestamp.from(acctNow), Timestamp.from(acctNow), Timestamp.from(acctNow)
            });
        }
        jdbc.batchUpdate(
                """
                INSERT INTO member_account (email_canonical, display_name, locale, password_hash, verified_at, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                extraAccountRows);
        List<Long> extraIds = jdbc.queryForList(
                "SELECT id FROM member_account WHERE email_canonical LIKE 'extra%@example.com' ORDER BY id", Long.class);

        List<Object[]> followSeedRows = new ArrayList<>();
        Timestamp followTs = Timestamp.from(acctNow);
        for (int i = 0; i < extraIds.size(); i++) {
            for (int j = 1; j <= 12; j++) {
                long f1 = extraIds.get(i);
                long f2 = extraIds.get((i + j) % extraIds.size());
                followSeedRows.add(new Object[] {f1, f2, followTs});
            }
        }
        jdbc.batchUpdate(
                "INSERT INTO member_follow (follower_id, followee_id, created_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING",
                followSeedRows);

        // Chèn 2.500 bài (mỗi bài thứ i thuộc tác giả xoay vòng; 25 bài của `author` có gắn recipe approved)
        Instant startTs = Instant.parse("2026-11-01T00:00:00Z");
        List<Object[]> recipeRows = new ArrayList<>();
        List<Object[]> postRows = new ArrayList<>();
        for (int i = 0; i < 2500; i++) {
            long authId = (i % 50 == 0) ? author.memberId() : extraIds.get(i % extraIds.size());
            String vis = (i % 7 == 0) ? "friends" : ((i % 11 == 0) ? "private" : "public");
            String status = (i % 13 == 0) ? "hidden" : "published";
            String recipeId = null;
            if (i < 50 && authId == author.memberId()) {
                // Chỉ gắn recipe cho một số bài của author để kiểm N+1 trên trang 20 phần tử
                recipeId = "mon-explain-" + i;
                recipeRows.add(new Object[] {
                    recipeId, "Món #" + i, "vi", "vietnamese", 2, "approved", authId, Timestamp.from(startTs.plusSeconds(i))
                });
            } else if (i >= 2470) {
                recipeId = "mon-top-" + i;
                recipeRows.add(new Object[] {
                    recipeId, "Món Top #" + i, "vi", "vietnamese", 2, "approved", authId, Timestamp.from(startTs.plusSeconds(i))
                });
            }
            Timestamp ts = Timestamp.from(startTs.plusSeconds(i));
            postRows.add(new Object[] {
                authId,
                "Nội dung bài #" + i,
                vis,
                status,
                recipeId,
                ts,
                ts
            });
        }
        jdbc.batchUpdate(
                """
                INSERT INTO recipe (id, title, language, cuisine_id, servings, status, author_member_id, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                recipeRows.stream()
                        .map(r -> new Object[] {r[0], r[1], r[2], r[3], r[4], r[5], r[6], r[7], r[7]})
                        .toList());
        jdbc.batchUpdate(
                """
                INSERT INTO post (author_member_id, body, visibility, status, recipe_id, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                postRows);
        // Đảm bảo author có đủ 20 bài public+published có gắn recipe để trang size=20 của author chứa đầy 20 recipe!
        for (int i = 0; i < 20; i++) {
            String rid = "mon-author-20-" + i;
            Instant ts = startTs.plusSeconds(3000 + i);
            jdbc.update(
                    """
                    INSERT INTO recipe (id, title, language, cuisine_id, servings, status, author_member_id, created_at, updated_at)
                    VALUES (?, ?, 'vi', 'vietnamese', 2, 'approved', ?, ?, ?)
                    """,
                    rid, "Món Author " + i, author.memberId(), Timestamp.from(ts), Timestamp.from(ts));
            jdbc.update(
                    """
                    INSERT INTO post (author_member_id, body, visibility, status, recipe_id, created_at, updated_at)
                    VALUES (?, ?, 'public', 'published', ?, ?, ?)
                    """,
                    author.memberId(), "Bài Author " + i, rid, Timestamp.from(ts), Timestamp.from(ts));
        }

        mvc.perform(put("/api/member/members/{id}/follow", author.memberId())
                        .cookie(viewer.sessionCookie(), viewer.xsrfCookie())
                        .header("X-MEMBER-XSRF-TOKEN", viewer.xsrfToken()))
                .andExpect(status().isNoContent());

        jdbc.execute("ANALYZE member_account");
        jdbc.execute("ANALYZE member_follow");
        jdbc.execute("ANALYZE recipe");
        jdbc.execute("ANALYZE post");

        // 1. Test đếm SQL cố định (không N+1) giữa size=2 và size=20
        sqlRecorder.clear();
        mvc.perform(get("/api/public/members/{id}/posts?size=2", author.memberId())).andExpect(status().isOk());
        int publicSelectsFor2 = countSelectStatements(sqlRecorder.statements());
        org.mockito.Mockito.clearInvocations(reactionJdbc);

        sqlRecorder.clear();
        mvc.perform(get("/api/public/members/{id}/posts?size=20", author.memberId()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(20));
        int publicSelectsFor20 = countSelectStatements(sqlRecorder.statements());
        assertThat(org.mockito.Mockito.mockingDetails(reactionJdbc).getInvocations().stream()
                .filter(call -> call.getMethod().getName().equals("query")
                        && call.getArgument(0) instanceof String sql && sql.contains("FROM post_reaction")
                        && call.getArgument(1) instanceof Map))
                .hasSize(1);
        assertThat(publicSelectsFor20).isEqualTo(publicSelectsFor2).isLessThanOrEqualTo(4);

        sqlRecorder.clear();
        mvc.perform(get("/api/public/feed?size=20")).andExpect(status().isOk()).andExpect(jsonPath("$.items.length()").value(20));
        assertThat(countSelectStatements(sqlRecorder.statements())).isLessThanOrEqualTo(3);

        sqlRecorder.clear();
        mvc.perform(get("/api/member/feed?size=20").cookie(viewer.sessionCookie()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(20));
        assertThat(countSelectStatements(sqlRecorder.statements())).isLessThanOrEqualTo(4);

        sqlRecorder.clear();
        mvc.perform(get("/api/member/members/{id}/posts?size=20", author.memberId()).cookie(viewer.sessionCookie()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(20));
        assertThat(countSelectStatements(sqlRecorder.statements())).isLessThanOrEqualTo(5);

        // 2. Bằng chứng EXPLAIN (KHÔNG ép planner: enable_seqscan mặc định ON)
        String publicFeedPlan = String.join("\n", jdbc.queryForList(
                """
                EXPLAIN (ANALYZE, FORMAT TEXT)
                SELECT p.id, p.author_member_id, m.display_name, p.body, p.visibility, p.status, p.recipe_id, p.video_provider, p.created_at
                FROM post p
                JOIN member_account m ON m.id = p.author_member_id
                WHERE p.status = 'published'
                  AND p.visibility = 'public'
                  AND (p.created_at, p.id) < (CAST('2026-12-01T00:00:00Z' AS timestamptz), 2000)
                ORDER BY p.created_at DESC, p.id DESC
                LIMIT 21
                """,
                String.class));
        assertThat(publicFeedPlan).contains("ix_post_feed_public");
        assertThat(publicFeedPlan).doesNotContain("Seq Scan on post");

        String publicMemberPostsPlan = String.join("\n", jdbc.queryForList(
                """
                EXPLAIN (ANALYZE, FORMAT TEXT)
                SELECT p.id, p.author_member_id, m.display_name, p.body, p.visibility, p.status, p.recipe_id, p.video_provider, p.created_at
                FROM post p
                JOIN member_account m ON m.id = p.author_member_id
                WHERE p.author_member_id = ?
                  AND p.status = 'published'
                  AND p.visibility = 'public'
                ORDER BY p.created_at DESC, p.id DESC
                LIMIT 21
                """,
                String.class,
                author.memberId()));
        assertThat(publicMemberPostsPlan).contains("ix_post_author_created");
        assertThat(publicMemberPostsPlan).doesNotContain("Seq Scan on post");

        String followingFeedPlan = String.join("\n", jdbc.queryForList(
                """
                EXPLAIN (ANALYZE, FORMAT TEXT)
                SELECT p.id, p.author_member_id, m.display_name, p.body, p.visibility, p.status, p.recipe_id, p.video_provider, p.created_at
                FROM post p
                JOIN member_account m ON m.id = p.author_member_id
                JOIN member_follow f
                  ON f.follower_id = ?
                 AND f.followee_id = p.author_member_id
                WHERE p.status = 'published'
                  AND p.author_member_id <> ?
                  AND (
                      p.visibility = 'public'
                      OR (
                          p.visibility = 'friends'
                          AND EXISTS (
                              SELECT 1 FROM member_follow f2
                              WHERE f2.follower_id = p.author_member_id
                                AND f2.followee_id = ?
                          )
                      )
                  )
                ORDER BY p.created_at DESC, p.id DESC
                LIMIT 21
                """,
                String.class,
                viewer.memberId(),
                viewer.memberId(),
                viewer.memberId()));
        assertThat(followingFeedPlan).contains("ix_post_author_created");
        assertThat(followingFeedPlan).containsAnyOf("member_follow_pkey", "ix_member_follow_followee_follower");
        assertThat(followingFeedPlan).doesNotContain("Seq Scan on post");

        String otherProfilePlan = String.join("\n", jdbc.queryForList(
                """
                EXPLAIN (ANALYZE, FORMAT TEXT)
                SELECT p.id, p.author_member_id, m.display_name, p.body, p.visibility, p.status, p.recipe_id, p.video_provider, p.created_at
                FROM post p
                JOIN member_account m ON m.id = p.author_member_id
                WHERE p.author_member_id = ?
                  AND p.status = 'published'
                  AND (
                      p.visibility = 'public'
                      OR (
                          p.visibility = 'friends'
                          AND EXISTS (
                              SELECT 1
                              FROM member_follow f1
                              JOIN member_follow f2
                                ON f1.follower_id = f2.followee_id
                               AND f1.followee_id = f2.follower_id
                              WHERE f1.follower_id = ?
                                AND f1.followee_id = ?
                          )
                      )
                  )
                ORDER BY p.created_at DESC, p.id DESC
                LIMIT 21
                """,
                String.class,
                author.memberId(),
                viewer.memberId(),
                author.memberId()));
        assertThat(otherProfilePlan).contains("ix_post_author_created");
        assertThat(otherProfilePlan).doesNotContain("Seq Scan on post");
    }

    private long insertPostDirect(long authorId, String body, String visibility, String status, Instant createdAt) {
        return jdbc.queryForObject(
                """
                INSERT INTO post (author_member_id, body, visibility, status, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?)
                RETURNING id
                """,
                Long.class,
                authorId,
                body,
                visibility,
                status,
                Timestamp.from(createdAt),
                Timestamp.from(createdAt));
    }

    private static List<Long> extractIds(JsonNode items) {
        List<Long> ids = new ArrayList<>();
        for (JsonNode item : items) {
            ids.add(item.get("postId").asLong());
        }
        return ids;
    }

    private static JsonNode findItemById(JsonNode items, long postId) {
        for (JsonNode item : items) {
            if (item.get("postId").asLong() == postId) {
                return item;
            }
        }
        throw new AssertionError("Missing postId " + postId + " in " + items);
    }

    @Test
    void reactionHttpSecurityCountsAndVisibility() throws Exception {
        MemberSession author = createAndLoginMember("react-author@example.test", "Author");
        MemberSession viewer = createAndLoginMember("react-viewer@example.test", "Viewer");
        long id = createPost(author, "Meal", "public", null, null);
        mvc.perform(get("/api/member/posts/{id}/reactions", id)).andExpect(status().isUnauthorized());
        mvc.perform(put("/api/member/posts/{id}/reaction", id).cookie(viewer.sessionCookie())
                .contentType(MediaType.APPLICATION_JSON).content("{\"kind\":\"like\"}"))
                .andExpect(status().isForbidden());
        mvc.perform(put("/api/member/posts/{id}/reaction", id).cookie(viewer.sessionCookie(), viewer.xsrfCookie())
                .header("X-MEMBER-XSRF-TOKEN", viewer.xsrfToken())
                .contentType(MediaType.APPLICATION_JSON).content("{\"kind\":\"like\"}"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.mine").value("like"));
        mvc.perform(get("/api/public/posts/{id}/reactions", id).cookie(viewer.sessionCookie()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.mine").doesNotExist())
                .andExpect(jsonPath("$.counts.like").value(1));
        mvc.perform(get("/api/public/feed")).andExpect(jsonPath("$.items[0].reactions.total").value(1));
        jdbc.update("UPDATE post SET visibility='friends' WHERE id=?", id);
        mvc.perform(get("/api/member/posts/{id}/reactions", id).cookie(viewer.sessionCookie())).andExpect(status().isNotFound());
        jdbc.update("INSERT INTO member_follow(follower_id,followee_id,created_at) VALUES(?,?,CURRENT_TIMESTAMP),(?,?,CURRENT_TIMESTAMP)", author.memberId(), viewer.memberId(), viewer.memberId(), author.memberId());
        mvc.perform(get("/api/member/posts/{id}/reactions", id).cookie(viewer.sessionCookie())).andExpect(status().isOk());
        jdbc.update("DELETE FROM member_follow WHERE follower_id=?", viewer.memberId());
        mvc.perform(get("/api/member/posts/{id}/reactions", id).cookie(viewer.sessionCookie())).andExpect(status().isNotFound());
        jdbc.update("UPDATE post SET visibility='private' WHERE id=?", id);
        mvc.perform(get("/api/public/posts/{id}/reactions", id)).andExpect(status().isNotFound());
        mvc.perform(get("/api/member/posts/{id}/reactions", id).cookie(viewer.sessionCookie())).andExpect(status().isNotFound());
        mvc.perform(get("/api/member/posts/{id}/reactions", id).cookie(author.sessionCookie())).andExpect(status().isOk());
    }

    private static int countSelectStatements(List<String> statements) {
        int count = 0;
        for (String sql : statements) {
            if (sql.toLowerCase(Locale.ROOT).startsWith("select ")) {
                count++;
            }
        }
        return count;
    }
}
