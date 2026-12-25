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
import com.whattocook.analytics.ViewAnalyticsService;
import com.whattocook.analytics.ViewAnalyticsService.RecordOutcome;
import com.whattocook.member.MemberAccount;
import com.whattocook.member.MemberAccountRepository;
import com.whattocook.member.MemberFollow;
import com.whattocook.member.MemberFollowRepository;
import com.whattocook.recipe.RecipeValidator;
import jakarta.servlet.http.Cookie;
import java.lang.reflect.Proxy;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.sql.Connection;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Collections;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Queue;
import java.util.concurrent.ConcurrentLinkedQueue;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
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
import org.springframework.context.annotation.Primary;
import org.springframework.context.annotation.Role;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;

@AutoConfigureMockMvc
@Import({
    CommunityPostIT.AdjustableClockConfig.class,
    CommunityPostIT.SqlRecorderConfig.class,
    CommunityPostIT.ControllableSlugConfig.class
})
class CommunityPostIT extends AbstractPostgresIT {

    private static final String PASSWORD = "safe-passphrase-12345";

    static final class AdjustableClock extends Clock {
        private final AtomicReference<Instant> current =
                new AtomicReference<>(Instant.parse("2026-12-23T08:00:00Z"));

        void advance(Duration delta) {
            current.updateAndGet(t -> t.plus(delta));
        }

        @Override
        public ZoneId getZone() {
            return ZoneOffset.UTC;
        }

        @Override
        public Clock withZone(ZoneId zone) {
            return this;
        }

        @Override
        public Instant instant() {
            return current.get();
        }
    }

    @TestConfiguration
    static class AdjustableClockConfig {
        @Bean
        @Primary
        AdjustableClock adjustablePostClock() {
            return new AdjustableClock();
        }
    }

    static final class ControllableSlugPostValidator extends PostValidator {
        private final Queue<String> forcedSlugs = new ConcurrentLinkedQueue<>();

        ControllableSlugPostValidator(int maxBodyLength) {
            super(maxBodyLength);
        }

        void queueSlugs(String... slugs) {
            Collections.addAll(forcedSlugs, slugs);
        }

        void clearQueuedSlugs() {
            forcedSlugs.clear();
        }

        @Override
        public String generateRecipeSlug(String title) {
            String forced = forcedSlugs.poll();
            return forced != null ? forced : super.generateRecipeSlug(title);
        }
    }

    @TestConfiguration
    static class ControllableSlugConfig {
        @Bean
        @Primary
        ControllableSlugPostValidator controllableSlugPostValidator(
                @org.springframework.beans.factory.annotation.Value("${whattocook.post.body-max-length:5000}")
                        int maxBodyLength) {
            return new ControllableSlugPostValidator(maxBodyLength);
        }
    }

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
    static class SqlRecorderConfig {
        @Bean
        @Role(BeanDefinition.ROLE_INFRASTRUCTURE)
        static SqlRecorder postSqlRecorder() {
            return new SqlRecorder();
        }

        @Bean
        static BeanPostProcessor postDataSourceSqlCountingPostProcessor(SqlRecorder postSqlRecorder) {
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
                                    return wrapConnection(conn, postSqlRecorder);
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

    record MemberSession(long memberId, Cookie sessionCookie, Cookie xsrfCookie, String xsrfToken) {}

    @Autowired MockMvc mvc;
    @Autowired JdbcTemplate jdbc;
    @Autowired ObjectMapper objectMapper;
    @Autowired MemberAccountRepository memberAccountRepository;
    @Autowired MemberFollowRepository memberFollowRepository;
    @Autowired PostRepository postRepository;
    @Autowired ViewAnalyticsService viewAnalyticsService;
    @Autowired PasswordEncoder passwordEncoder;
    @Autowired AdjustableClock clock;
    @Autowired PostRateLimiter postRateLimiter;
    @Autowired ControllableSlugPostValidator postValidator;
    @Autowired SqlRecorder sqlRecorder;

    @MockitoBean JavaMailSender javaMailSender;

    @BeforeEach
    void setUp() {
        jdbc.execute("DROP TRIGGER IF EXISTS trg_test_fail_post_insert ON post");
        jdbc.execute("DROP FUNCTION IF EXISTS fn_test_fail_post_insert()");
        cleanAllTables();
        seedCatalog();
        clock.advance(Duration.ofHours(2));
        postRateLimiter.purgeExpired();
        postValidator.clearQueuedSlugs();
        sqlRecorder.clear();
    }

    @AfterEach
    void tearDown() {
        postValidator.clearQueuedSlugs();
        jdbc.execute("DROP TRIGGER IF EXISTS trg_test_fail_post_insert ON post");
        jdbc.execute("DROP FUNCTION IF EXISTS fn_test_fail_post_insert()");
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
        jdbc.update("INSERT INTO unit (id, name_vi, name_en) VALUES ('g', 'gam', 'g'), ('piece', 'quả', 'piece')");
        jdbc.update(
                """
                INSERT INTO ingredient (id, name_vi, name_en, default_available) VALUES
                    ('salt', 'Muối', 'Salt', TRUE),
                    ('beef', 'Thịt bò', 'Beef', FALSE),
                    ('egg', 'Trứng', 'Egg', FALSE),
                    ('tomato', 'Cà chua', 'Tomato', FALSE)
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

    private String validPostWithRecipeJson(String body, String visibility, String recipeTitle) throws Exception {
        return objectMapper.writeValueAsString(Map.of(
                "body", body,
                "visibility", visibility,
                "recipe", Map.of(
                        "title", recipeTitle,
                        "language", "vi",
                        "cuisineId", "vietnamese",
                        "servings", 2,
                        "ingredients", List.of(
                                Map.of(
                                        "ingredientId", "beef",
                                        "amountText", "200",
                                        "unitId", "g",
                                        "role", "main",
                                        "optional", false)),
                        "steps", List.of("Ướp thịt bò.", "Áp chảo 5 phút."))));
    }

    @Test
    void ac1AndAc2CreatesPlainAndRecipePostsAtomicallyAndRollsBackOnMidTransactionFailureOrInvalidRecipe()
            throws Exception {
        MemberSession savedSession = createAndLoginMember("ac1@example.com", "Đầu Bếp A");

        // 1. Bài thường (không công thức)
        MvcResult plainRes = mvc.perform(post("/api/member/posts")
                        .cookie(savedSession.sessionCookie(), savedSession.xsrfCookie())
                        .header("X-MEMBER-XSRF-TOKEN", savedSession.xsrfToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"body\":\"Hôm nay đi chợ sớm!\",\"visibility\":\"public\"}"))
                .andExpect(status().isCreated())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.isAuthor").value(true))
                .andExpect(jsonPath("$.authorId").value(savedSession.memberId()))
                .andExpect(jsonPath("$.authorDisplayName").value("Đầu Bếp A"))
                .andExpect(jsonPath("$.visibility").value("public"))
                .andExpect(jsonPath("$.status").value("published"))
                .andExpect(jsonPath("$.recipe").doesNotExist())
                .andExpect(jsonPath("$.version").value(0))
                .andReturn();
        long plainPostId = objectMapper.readTree(plainRes.getResponse().getContentAsString()).get("id").asLong();
        assertThat(plainPostId).isPositive();

        // 2. Bài kèm công thức: tạo recipe + post trong cùng transaction, ID recipe do server sinh
        MvcResult recipePostRes = mvc.perform(post("/api/member/posts")
                        .cookie(savedSession.sessionCookie(), savedSession.xsrfCookie())
                        .header("X-MEMBER-XSRF-TOKEN", savedSession.xsrfToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(validPostWithRecipeJson("Công thức bò áp chảo", "public", "Bò áp chảo tiêu đen")))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.recipe.title").value("Bò áp chảo tiêu đen"))
                .andExpect(jsonPath("$.recipe.cuisine.id").value("vietnamese"))
                .andExpect(jsonPath("$.recipe.ingredients[0].ingredient.id").value("beef"))
                .andReturn();
        JsonNode recipePostJson = objectMapper.readTree(recipePostRes.getResponse().getContentAsString());
        String serverRecipeId = recipePostJson.get("recipe").get("id").asText();
        assertThat(RecipeValidator.isValidSlug(serverRecipeId)).isTrue();
        assertThat(serverRecipeId).startsWith("bo-ap-chao-tieu-den-");

        Long recipeAuthor = jdbc.queryForObject(
                "SELECT author_member_id FROM recipe WHERE id = ?", Long.class, serverRecipeId);
        String recipeStatus = jdbc.queryForObject(
                "SELECT status FROM recipe WHERE id = ?", String.class, serverRecipeId);
        assertThat(recipeAuthor).isEqualTo(savedSession.memberId());
        assertThat(recipeStatus).isEqualTo("approved");

        // 3. AC2: công thức sai (thiếu tên, lượng âm, nguyên liệu ngoài danh mục, thiếu bước) -> 400 errors[], không hạ cấp thành bài thường
        String badRecipePayload = objectMapper.writeValueAsString(Map.of(
                "body", "Bài viết hợp lệ nhưng công thức lỗi",
                "visibility", "public",
                "recipe", Map.of(
                        "title", " ",
                        "language", "vi",
                        "cuisineId", "mars-cuisine",
                        "servings", 0,
                        "ingredients", List.of(
                                Map.of(
                                        "ingredientId", "dragon-meat",
                                        "amountText", "-5",
                                        "unitId", "g",
                                        "role", "main",
                                        "optional", false)),
                        "steps", List.of())));
        mvc.perform(post("/api/member/posts")
                        .cookie(savedSession.sessionCookie(), savedSession.xsrfCookie())
                        .header("X-MEMBER-XSRF-TOKEN", savedSession.xsrfToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(badRecipePayload))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"))
                .andExpect(jsonPath("$.errors.length()").value(6));

        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM post", Integer.class)).isEqualTo(2);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM recipe", Integer.class)).isEqualTo(1);

        // 4. Rollback test thật trên Postgres: recipe đã flush xong nhưng insert post gặp lỗi -> không để lại recipe hay post mồ côi
        jdbc.execute(
                """
                CREATE OR REPLACE FUNCTION fn_test_fail_post_insert() RETURNS TRIGGER AS $$
                BEGIN
                    RAISE EXCEPTION 'Injected post insert failure after recipe flush' USING ERRCODE = 'P0001';
                END;
                $$ LANGUAGE plpgsql;
                CREATE TRIGGER trg_test_fail_post_insert
                BEFORE INSERT ON post FOR EACH ROW EXECUTE FUNCTION fn_test_fail_post_insert();
                """);
        try {
            mvc.perform(post("/api/member/posts")
                            .cookie(savedSession.sessionCookie(), savedSession.xsrfCookie())
                            .header("X-MEMBER-XSRF-TOKEN", savedSession.xsrfToken())
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(validPostWithRecipeJson("Rollback check", "public", "Món phải rollback")))
                    .andExpect(status().is5xxServerError());
        } finally {
            jdbc.execute("DROP TRIGGER IF EXISTS trg_test_fail_post_insert ON post");
            jdbc.execute("DROP FUNCTION IF EXISTS fn_test_fail_post_insert()");
        }
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM post", Integer.class)).isEqualTo(2);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM recipe", Integer.class)).isEqualTo(1);
    }

    @Test
    void ac3EnforcesUs30VisibilityMatrixUniform404AndSecurityChainBoundaries() throws Exception {
        MemberSession author = createAndLoginMember("author3@example.com", "Author");
        MemberSession friend = createAndLoginMember("friend3@example.com", "Friend");
        MemberSession oneWay = createAndLoginMember("oneway3@example.com", "OneWay");

        // author <-> friend mutual; oneWay -> author 1 chiều
        memberFollowRepository.saveAndFlush(new MemberFollow(author.memberId(), friend.memberId(), clock.instant()));
        memberFollowRepository.saveAndFlush(new MemberFollow(friend.memberId(), author.memberId(), clock.instant()));
        memberFollowRepository.saveAndFlush(new MemberFollow(oneWay.memberId(), author.memberId(), clock.instant()));

        long publicId = createPostViaApi(author, "Bài public", "public", null);
        long friendsId = createPostViaApi(author, "Bài friends", "friends", null);
        long privateId = createPostViaApi(author, "Bài private", "private", null);
        long hiddenId = createPostViaApi(author, "Bài bị ẩn", "public", null);
        long deletedId = createPostViaApi(author, "Bài đã xóa", "public", null);

        jdbc.update("UPDATE post SET status = 'hidden', hidden_reason = 'Spam mật' WHERE id = ?", hiddenId);
        jdbc.update("UPDATE post SET status = 'deleted' WHERE id = ?", deletedId);

        // Chuỗi member yêu cầu đăng nhập / đúng role / CSRF
        mvc.perform(get("/api/member/posts/{id}", publicId)).andExpect(status().isUnauthorized());
        mvc.perform(get("/api/member/posts/{id}", publicId).with(user("admin").roles("ADMIN")))
                .andExpect(status().isForbidden());
        mvc.perform(post("/api/member/posts")
                        .cookie(author.sessionCookie())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"body\":\"no csrf\",\"visibility\":\"public\"}"))
                .andExpect(status().isForbidden());

        // 404 đồng nhất trên /api/public/posts/{id}
        String publicUnknown404 = mvc.perform(get("/api/public/posts/{id}", 999999L))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("NOT_FOUND"))
                .andReturn().getResponse().getContentAsString();
        assertThat(mvc.perform(get("/api/public/posts/{id}", "not-a-number"))
                .andExpect(status().isNotFound()).andReturn().getResponse().getContentAsString())
                .isEqualTo(publicUnknown404);

        mvc.perform(get("/api/public/posts/{id}", publicId))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.id").value(publicId))
                .andExpect(jsonPath("$.authorId").value(author.memberId()))
                .andExpect(jsonPath("$.authorMemberId").doesNotExist())
                .andExpect(jsonPath("$.email").doesNotExist())
                .andExpect(jsonPath("$.hiddenReason").doesNotExist())
                .andExpect(jsonPath("$.version").doesNotExist());

        for (long blockedPublic : List.of(friendsId, privateId, hiddenId, deletedId)) {
            String blockedBody = mvc.perform(get("/api/public/posts/{id}", blockedPublic))
                    .andExpect(status().isNotFound()).andReturn().getResponse().getContentAsString();
            assertThat(blockedBody).isEqualTo(publicUnknown404);
            assertThat(blockedBody).doesNotContain("authorId");
        }

        // 404 đồng nhất trên /api/member/posts/{id}
        String memberUnknown404 = mvc.perform(get("/api/member/posts/{id}", 999999L)
                        .cookie(oneWay.sessionCookie()))
                .andExpect(status().isNotFound())
                .andReturn().getResponse().getContentAsString();

        // Mutual friend xem được friendsId
        mvc.perform(get("/api/member/posts/{id}", friendsId).cookie(friend.sessionCookie()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.body").value("Bài friends"))
                .andExpect(jsonPath("$.isAuthor").value(false))
                .andExpect(jsonPath("$.authorId").value(author.memberId()))
                .andExpect(jsonPath("$.version").doesNotExist());

        // Bỏ follow 1 chiều mất quyền ngay
        jdbc.update(
                "DELETE FROM member_follow WHERE follower_id = ? AND followee_id = ?",
                author.memberId(),
                friend.memberId());
        assertThat(mvc.perform(get("/api/member/posts/{id}", friendsId).cookie(friend.sessionCookie()))
                .andExpect(status().isNotFound()).andReturn().getResponse().getContentAsString())
                .isEqualTo(memberUnknown404);

        // 1 chiều / private / hidden / deleted bị từ chối bằng 404 đồng nhất
        for (long deniedId : List.of(friendsId, privateId, hiddenId, deletedId)) {
            assertThat(mvc.perform(get("/api/member/posts/{id}", deniedId).cookie(oneWay.sessionCookie()))
                    .andExpect(status().isNotFound()).andReturn().getResponse().getContentAsString())
                    .isEqualTo(memberUnknown404);
        }

        // Tác giả xem bài hidden chỉ thấy thông báo "bị ẩn", không thấy hiddenReason hay nội dung ẩn
        mvc.perform(get("/api/member/posts/{id}", hiddenId).cookie(author.sessionCookie()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("hidden"))
                .andExpect(jsonPath("$.authorId").value(author.memberId()))
                .andExpect(jsonPath("$.hiddenNotice").value(PostService.HIDDEN_NOTICE_TEXT))
                .andExpect(jsonPath("$.body").isEmpty())
                .andExpect(jsonPath("$.hiddenReason").doesNotExist());

        // Tác giả xem bài deleted -> 404 đồng nhất
        assertThat(mvc.perform(get("/api/member/posts/{id}", deletedId).cookie(author.sessionCookie()))
                .andExpect(status().isNotFound()).andReturn().getResponse().getContentAsString())
                .isEqualTo(memberUnknown404);
    }

    @Test
    void ac4Ac5Ac6VersionConflictHiddenPreservationIdorVisibilityFilterAndRemoveRecipe() throws Exception {
        MemberSession author = createAndLoginMember("author4@example.com", "Author4");
        MemberSession attacker = createAndLoginMember("attacker4@example.com", "Attacker4");

        long postId = createPostViaApi(author, "Bài gốc", "public", "Canh cà chua");
        String recipeId = jdbc.queryForObject("SELECT recipe_id FROM post WHERE id = ?", String.class, postId);

        // 1. Sửa với version cũ -> 409 STALE_VERSION kèm latest
        mvc.perform(put("/api/member/posts/{id}", postId)
                        .cookie(author.sessionCookie(), author.xsrfCookie())
                        .header("X-MEMBER-XSRF-TOKEN", author.xsrfToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"body\":\"Sửa sai ver\",\"visibility\":\"public\",\"version\":99}"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("STALE_VERSION"))
                .andExpect(jsonPath("$.latest.id").value(postId))
                .andExpect(jsonPath("$.latest.version").value(0))
                .andExpect(jsonPath("$.latest.body").value("Bài gốc"));

        // 2. IDOR: attacker thử PUT / DELETE -> 404, bài gốc không đổi
        mvc.perform(put("/api/member/posts/{id}", postId)
                        .cookie(attacker.sessionCookie(), attacker.xsrfCookie())
                        .header("X-MEMBER-XSRF-TOKEN", attacker.xsrfToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"body\":\"Hacked\",\"visibility\":\"private\",\"version\":0}"))
                .andExpect(status().isNotFound());
        mvc.perform(delete("/api/member/posts/{id}", postId)
                        .cookie(attacker.sessionCookie(), attacker.xsrfCookie())
                        .header("X-MEMBER-XSRF-TOKEN", attacker.xsrfToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"version\":0}"))
                .andExpect(status().isNotFound());
        assertThat(jdbc.queryForObject("SELECT body FROM post WHERE id = ?", String.class, postId))
                .isEqualTo("Bài gốc");

        // 3. AC5: Đổi visibility sang friends -> recipe biến mất khỏi detail, ids, matching, analytics
        mvc.perform(put("/api/member/posts/{id}", postId)
                        .cookie(author.sessionCookie(), author.xsrfCookie())
                        .header("X-MEMBER-XSRF-TOKEN", author.xsrfToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"body\":\"Chỉ bạn bè\",\"visibility\":\"friends\",\"version\":0}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.version").value(1))
                .andExpect(jsonPath("$.recipe.id").value(recipeId));

        mvc.perform(get("/api/public/recipes/{id}", recipeId)).andExpect(status().isNotFound());
        mvc.perform(get("/api/public/recipes/ids")).andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(0));
        mvc.perform(post("/api/public/recipes/match")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"q\":\"Canh\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.results.length()").value(0));
        assertThat(viewAnalyticsService.recordPublicView(recipeId, "sess-12345678"))
                .isEqualTo(RecordOutcome.NOT_PUBLIC);

        // AC6: PUT không gửi removeRecipe -> KHÔNG làm mất công thức; đổi lại public -> hiện lại ngay
        mvc.perform(put("/api/member/posts/{id}", postId)
                        .cookie(author.sessionCookie(), author.xsrfCookie())
                        .header("X-MEMBER-XSRF-TOKEN", author.xsrfToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"body\":\"Công khai lại\",\"visibility\":\"public\",\"version\":1}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.version").value(2))
                .andExpect(jsonPath("$.recipe.id").value(recipeId));
        mvc.perform(get("/api/public/recipes/{id}", recipeId)).andExpect(status().isOk());

        // AC6: removeRecipe: true -> recipe chuyển withdrawn, GIỮ post.recipe_id (không mồ côi!)
        mvc.perform(put("/api/member/posts/{id}", postId)
                        .cookie(author.sessionCookie(), author.xsrfCookie())
                        .header("X-MEMBER-XSRF-TOKEN", author.xsrfToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"body\":\"Tắt công thức\",\"visibility\":\"public\",\"removeRecipe\":true,\"version\":2}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.version").value(3))
                .andExpect(jsonPath("$.recipe").doesNotExist());

        assertThat(jdbc.queryForObject("SELECT recipe_id FROM post WHERE id = ?", String.class, postId))
                .isEqualTo(recipeId);
        assertThat(jdbc.queryForObject("SELECT status FROM recipe WHERE id = ?", String.class, recipeId))
                .isEqualTo("withdrawn");
        assertThat(jdbc.queryForObject("SELECT author_member_id FROM recipe WHERE id = ?", Long.class, recipeId))
                .isEqualTo(author.memberId());
        mvc.perform(get("/api/public/recipes/{id}", recipeId)).andExpect(status().isNotFound());

        // Bật lại công thức sau đó -> tái dùng đúng recipeId và đưa về approved
        String reEnablePayload = objectMapper.writeValueAsString(Map.of(
                "body", "Bật lại công thức",
                "visibility", "public",
                "version", 3,
                "recipe", Map.of(
                        "title", "Canh cà chua mới",
                        "language", "vi",
                        "cuisineId", "korean",
                        "servings", 3,
                        "ingredients", List.of(Map.of(
                                "ingredientId", "tomato",
                                "amountText", "3",
                                "unitId", "piece",
                                "role", "main",
                                "optional", false)),
                        "steps", List.of("Nấu lại."))));
        mvc.perform(put("/api/member/posts/{id}", postId)
                        .cookie(author.sessionCookie(), author.xsrfCookie())
                        .header("X-MEMBER-XSRF-TOKEN", author.xsrfToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(reEnablePayload))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.version").value(4))
                .andExpect(jsonPath("$.recipe.id").value(recipeId))
                .andExpect(jsonPath("$.recipe.title").value("Canh cà chua mới"));
        assertThat(jdbc.queryForObject("SELECT status FROM recipe WHERE id = ?", String.class, recipeId))
                .isEqualTo("approved");
        mvc.perform(get("/api/public/recipes/{id}", recipeId)).andExpect(status().isOk());

        // AC4: sửa bài đang hidden KHÔNG tự bỏ ẩn
        jdbc.update("UPDATE post SET status = 'hidden', hidden_reason = 'Chờ kiểm tra' WHERE id = ?", postId);
        mvc.perform(put("/api/member/posts/{id}", postId)
                        .cookie(author.sessionCookie(), author.xsrfCookie())
                        .header("X-MEMBER-XSRF-TOKEN", author.xsrfToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"body\":\"Tác giả sửa khi bị ẩn\",\"visibility\":\"public\",\"version\":4}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("hidden"))
                .andExpect(jsonPath("$.hiddenNotice").value(PostService.HIDDEN_NOTICE_TEXT))
                .andExpect(jsonPath("$.version").value(5));
        assertThat(jdbc.queryForObject("SELECT status FROM post WHERE id = ?", String.class, postId))
                .isEqualTo("hidden");
        mvc.perform(get("/api/public/posts/{id}", postId)).andExpect(status().isNotFound());
        mvc.perform(get("/api/public/recipes/{id}", recipeId)).andExpect(status().isNotFound());

        // DELETE mềm với version
        mvc.perform(delete("/api/member/posts/{id}", postId)
                        .cookie(author.sessionCookie(), author.xsrfCookie())
                        .header("X-MEMBER-XSRF-TOKEN", author.xsrfToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"version\":5}"))
                .andExpect(status().isNoContent());
        assertThat(jdbc.queryForObject("SELECT status FROM post WHERE id = ?", String.class, postId))
                .isEqualTo("deleted");
        assertThat(jdbc.queryForObject("SELECT recipe_id FROM post WHERE id = ?", String.class, postId))
                .isEqualTo(recipeId);
        assertThat(jdbc.queryForObject("SELECT status FROM recipe WHERE id = ?", String.class, recipeId))
                .isEqualTo("withdrawn");
    }

    @Test
    void ac7AndAc8BlocksTamperingPreservesPlainHtmlAndRateLimitsWithoutChargingValidationErrors() throws Exception {
        MemberSession author = createAndLoginMember("ac7@example.com", "AC7User");

        // Chống thao túng trường cấm
        for (String tampered : List.of(
                "{\"body\":\"test\",\"visibility\":\"public\",\"authorId\":999}",
                "{\"body\":\"test\",\"visibility\":\"public\",\"status\":\"hidden\"}",
                "{\"body\":\"test\",\"visibility\":\"public\",\"recipeId\":\"hack-id\"}",
                "{\"body\":\"test\",\"visibility\":\"public\",\"videoUrl\":\"https://youtube.com/watch?v=1\"}",
                "{\"body\":\"test\",\"visibility\":\"public\",\"recipe\":{\"id\":\"custom-slug\",\"title\":\"A\",\"language\":\"vi\",\"cuisineId\":\"vietnamese\",\"servings\":1,\"ingredients\":[{\"ingredientId\":\"beef\",\"amountText\":\"1\",\"unitId\":\"g\",\"role\":\"main\",\"optional\":false}],\"steps\":[\"1\"]}}")) {
            mvc.perform(post("/api/member/posts")
                            .cookie(author.sessionCookie(), author.xsrfCookie())
                            .header("X-MEMBER-XSRF-TOKEN", author.xsrfToken())
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(tampered))
                    .andExpect(status().isBadRequest());
        }

        // Body chứa HTML/script lưu văn bản thuần, trả về JSON thuần
        long htmlPostId = createPostViaApi(author, "<script>alert('xss')</script> <b>ngon</b>", "public", null);
        mvc.perform(get("/api/public/posts/{id}", htmlPostId))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.body").value("<script>alert('xss')</script> <b>ngon</b>"));

        // Gửi 15 request validation lỗi (400) -> không tiêu thụ bucket CREATE (10/h)
        for (int i = 0; i < 15; i++) {
            mvc.perform(post("/api/member/posts")
                            .cookie(author.sessionCookie(), author.xsrfCookie())
                            .header("X-MEMBER-XSRF-TOKEN", author.xsrfToken())
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"body\":\"\\u0007bad\",\"visibility\":\"public\"}"))
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"))
                    .andExpect(jsonPath("$.errors[0].field").value("body"));
        }

        // Đã dùng 1/10 ở htmlPostId; tạo thêm 9 bài hợp lệ -> đều 201
        for (int i = 0; i < 9; i++) {
            createPostViaApi(author, "Bài số " + i, "public", null);
        }

        // Bài thứ 11 -> 429 + Retry-After
        mvc.perform(post("/api/member/posts")
                        .cookie(author.sessionCookie(), author.xsrfCookie())
                        .header("X-MEMBER-XSRF-TOKEN", author.xsrfToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"body\":\"Bài vượt trần\",\"visibility\":\"public\"}"))
                .andExpect(status().isTooManyRequests())
                .andExpect(header().exists(HttpHeaders.RETRY_AFTER))
                .andExpect(jsonPath("$.code").value("TOO_MANY_REQUESTS"));

        // Hết 1 giờ -> đăng nhập lại (phiên cũ hết idle 30m) và tạo lại được
        clock.advance(Duration.ofHours(1).plusSeconds(1));
        author = loginExistingMember(author.memberId(), "ac7@example.com");
        long editTargetId = createPostViaApi(author, "Sau 1 giờ", "public", null);

        // Rate limit EDIT (60/h): lỗi 409/400 không trừ quota; 60 PUT hợp lệ đạt, lần 61 -> 429 + Retry-After
        mvc.perform(put("/api/member/posts/{id}", editTargetId)
                        .cookie(author.sessionCookie(), author.xsrfCookie())
                        .header("X-MEMBER-XSRF-TOKEN", author.xsrfToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"body\":\"bad version\",\"visibility\":\"public\",\"version\":999}"))
                .andExpect(status().isConflict());
        for (int v = 0; v < 60; v++) {
            mvc.perform(put("/api/member/posts/{id}", editTargetId)
                            .cookie(author.sessionCookie(), author.xsrfCookie())
                            .header("X-MEMBER-XSRF-TOKEN", author.xsrfToken())
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"body\":\"Edit " + v + "\",\"visibility\":\"public\",\"version\":" + v + "}"))
                    .andExpect(status().isOk());
        }
        mvc.perform(put("/api/member/posts/{id}", editTargetId)
                        .cookie(author.sessionCookie(), author.xsrfCookie())
                        .header("X-MEMBER-XSRF-TOKEN", author.xsrfToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"body\":\"Edit 60\",\"visibility\":\"public\",\"version\":60}"))
                .andExpect(status().isTooManyRequests())
                .andExpect(header().exists(HttpHeaders.RETRY_AFTER))
                .andExpect(jsonPath("$.code").value("TOO_MANY_REQUESTS"));
    }

    @Test
    void ac9HandlesRealConcurrentCreateUpdateDeleteAndVisibilityReadWithoutDeadlock() throws Exception {
        MemberSession author = createAndLoginMember("concurrent@example.com", "Concurrent");

        // 1. Hai request tạo song song có công thức -> cả 2 đều 201 với slug khác nhau
        ExecutorService pool = Executors.newFixedThreadPool(3);
        try {
            CountDownLatch createGate = new CountDownLatch(1);
            Future<MvcResult> c1 = pool.submit(() -> {
                createGate.await();
                return mvc.perform(post("/api/member/posts")
                                .cookie(author.sessionCookie(), author.xsrfCookie())
                                .header("X-MEMBER-XSRF-TOKEN", author.xsrfToken())
                                .contentType(MediaType.APPLICATION_JSON)
                                .content(validPostWithRecipeJson("Song song 1", "public", "Món trùng tên")))
                        .andReturn();
            });
            Future<MvcResult> c2 = pool.submit(() -> {
                createGate.await();
                return mvc.perform(post("/api/member/posts")
                                .cookie(author.sessionCookie(), author.xsrfCookie())
                                .header("X-MEMBER-XSRF-TOKEN", author.xsrfToken())
                                .contentType(MediaType.APPLICATION_JSON)
                                .content(validPostWithRecipeJson("Song song 2", "public", "Món trùng tên")))
                        .andReturn();
            });
            createGate.countDown();
            MvcResult cr1 = c1.get(10, TimeUnit.SECONDS);
            MvcResult cr2 = c2.get(10, TimeUnit.SECONDS);
            assertThat(cr1.getResponse().getStatus()).isEqualTo(201);
            assertThat(cr2.getResponse().getStatus()).isEqualTo(201);
            JsonNode j1 = objectMapper.readTree(cr1.getResponse().getContentAsString());
            JsonNode j2 = objectMapper.readTree(cr2.getResponse().getContentAsString());
            assertThat(j1.get("recipe").get("id").asText()).isNotEqualTo(j2.get("recipe").get("id").asText());

            // 2. Hai request PUT cùng version -> đúng một 200, một 409 STALE_VERSION
            long postId = j1.get("id").asLong();
            String recipeId = j1.get("recipe").get("id").asText();
            CountDownLatch putGate = new CountDownLatch(1);
            Future<MvcResult> u1 = pool.submit(() -> {
                putGate.await();
                return mvc.perform(put("/api/member/posts/{id}", postId)
                                .cookie(author.sessionCookie(), author.xsrfCookie())
                                .header("X-MEMBER-XSRF-TOKEN", author.xsrfToken())
                                .contentType(MediaType.APPLICATION_JSON)
                                .content("{\"body\":\"Update A\",\"visibility\":\"public\",\"version\":0}"))
                        .andReturn();
            });
            Future<MvcResult> u2 = pool.submit(() -> {
                putGate.await();
                return mvc.perform(put("/api/member/posts/{id}", postId)
                                .cookie(author.sessionCookie(), author.xsrfCookie())
                                .header("X-MEMBER-XSRF-TOKEN", author.xsrfToken())
                                .contentType(MediaType.APPLICATION_JSON)
                                .content("{\"body\":\"Update B\",\"visibility\":\"public\",\"version\":0}"))
                        .andReturn();
            });
            putGate.countDown();
            List<Integer> putStatuses = List.of(
                    u1.get(10, TimeUnit.SECONDS).getResponse().getStatus(),
                    u2.get(10, TimeUnit.SECONDS).getResponse().getStatus());
            assertThat(putStatuses).containsExactlyInAnyOrder(200, 409);

            // 3. Đổi quyền sang private song song với người khác đọc GET /api/public/posts/{id} + recordPublicView -> không deadlock
            CountDownLatch mixGate = new CountDownLatch(1);
            Future<Integer> privUpdate = pool.submit(() -> {
                mixGate.await();
                return mvc.perform(put("/api/member/posts/{id}", postId)
                                .cookie(author.sessionCookie(), author.xsrfCookie())
                                .header("X-MEMBER-XSRF-TOKEN", author.xsrfToken())
                                .contentType(MediaType.APPLICATION_JSON)
                                .content("{\"body\":\"Go private\",\"visibility\":\"private\",\"version\":1}"))
                        .andReturn().getResponse().getStatus();
            });
            Future<Integer> publicGetRace = pool.submit(() -> {
                mixGate.await();
                return mvc.perform(get("/api/public/posts/{id}", postId))
                        .andReturn().getResponse().getStatus();
            });
            Future<RecordOutcome> viewRace = pool.submit(() -> {
                mixGate.await();
                return viewAnalyticsService.recordPublicView(recipeId, "race-sess-12345");
            });
            mixGate.countDown();
            assertThat(privUpdate.get(10, TimeUnit.SECONDS)).isEqualTo(200);
            assertThat(publicGetRace.get(10, TimeUnit.SECONDS)).isIn(200, 404);
            assertThat(viewRace.get(10, TimeUnit.SECONDS)).isIn(RecordOutcome.COUNTED, RecordOutcome.NOT_PUBLIC);
            mvc.perform(get("/api/public/posts/{id}", postId)).andExpect(status().isNotFound());

            // 4. DELETE trong lúc PUT với cùng version=2 -> đúng một thành công, cái còn lại 404 hoặc 409, không deadlock
            CountDownLatch delPutGate = new CountDownLatch(1);
            Future<Integer> delFuture = pool.submit(() -> {
                delPutGate.await();
                return mvc.perform(delete("/api/member/posts/{id}", postId)
                                .cookie(author.sessionCookie(), author.xsrfCookie())
                                .header("X-MEMBER-XSRF-TOKEN", author.xsrfToken())
                                .contentType(MediaType.APPLICATION_JSON)
                                .content("{\"version\":2}"))
                        .andReturn().getResponse().getStatus();
            });
            Future<Integer> editFuture = pool.submit(() -> {
                delPutGate.await();
                return mvc.perform(put("/api/member/posts/{id}", postId)
                                .cookie(author.sessionCookie(), author.xsrfCookie())
                                .header("X-MEMBER-XSRF-TOKEN", author.xsrfToken())
                                .contentType(MediaType.APPLICATION_JSON)
                                .content("{\"body\":\"Late edit\",\"visibility\":\"public\",\"version\":2}"))
                        .andReturn().getResponse().getStatus();
            });
            delPutGate.countDown();
            int delStatus = delFuture.get(10, TimeUnit.SECONDS);
            int editStatus = editFuture.get(10, TimeUnit.SECONDS);
            assertThat(List.of(delStatus, editStatus))
                    .anySatisfy(s -> assertThat(s).isIn(200, 204))
                    .anySatisfy(s -> assertThat(s).isIn(404, 409));
        } finally {
            pool.shutdownNow();
        }
    }

    @Test
    void ac10CursorPaginationIsStableUnderInsertsAndDeletesAndUsesConstantSqlCount() throws Exception {
        MemberSession author = createAndLoginMember("cursor@example.com", "CursorUser");

        List<Long> createdIds = new ArrayList<>();
        for (int i = 1; i <= 5; i++) {
            clock.advance(Duration.ofSeconds(1));
            String vis = i % 2 == 0 ? "friends" : "private";
            createdIds.add(createPostViaApi(author, "Bài #" + i, vis, "Món #" + i));
        }
        // createdIds order ascending: [1, 2, 3, 4, 5]; DESC order: [5, 4, 3, 2, 1]
        // Đánh dấu bài #3 là hidden (vẫn phải hiện trong mine=true với nhãn hidden)
        jdbc.update("UPDATE post SET status = 'hidden', hidden_reason = 'Test' WHERE id = ?", createdIds.get(2));

        // Trang 1 (size=2) -> lấy [5, 4]; kiểm số SQL cố định (<= 5 statements gồm cả auth session check)
        sqlRecorder.clear();
        MvcResult page1Res = mvc.perform(get("/api/member/posts?mine=true&size=2").cookie(author.sessionCookie()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(2))
                .andExpect(jsonPath("$.items[0].id").value(createdIds.get(4)))
                .andExpect(jsonPath("$.items[1].id").value(createdIds.get(3)))
                .andExpect(jsonPath("$.hasMore").value(true))
                .andReturn();
        int sqlCountFor2 = countSelectStatements(sqlRecorder.statements());
        String cursor1 = objectMapper.readTree(page1Res.getResponse().getContentAsString()).get("nextCursor").asText();

        // Xen giữa: tạo thêm bài mới #6 (đầu danh sách) và xóa bài #4 (thuộc trang 1) -> trang 2 vẫn bắt đầu đúng ở #3
        clock.advance(Duration.ofSeconds(1));
        createPostViaApi(author, "Bài mới #6", "public", "Món #6");
        jdbc.update("UPDATE post SET status = 'deleted' WHERE id = ?", createdIds.get(3));

        MvcResult page2Res = mvc.perform(get("/api/member/posts?mine=true&size=2&cursor=" + cursor1)
                        .cookie(author.sessionCookie()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(2))
                .andExpect(jsonPath("$.items[0].id").value(createdIds.get(2)))
                .andExpect(jsonPath("$.items[0].status").value("hidden"))
                .andExpect(jsonPath("$.items[0].body").isEmpty())
                .andExpect(jsonPath("$.items[1].id").value(createdIds.get(1)))
                .andExpect(jsonPath("$.hasMore").value(true))
                .andReturn();
        String cursor2 = objectMapper.readTree(page2Res.getResponse().getContentAsString()).get("nextCursor").asText();

        mvc.perform(get("/api/member/posts?mine=true&size=2&cursor=" + cursor2)
                        .cookie(author.sessionCookie()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(1))
                .andExpect(jsonPath("$.items[0].id").value(createdIds.get(0)))
                .andExpect(jsonPath("$.hasMore").value(false))
                .andExpect(jsonPath("$.nextCursor").isEmpty());

        // Đếm SQL cho trang size=10 phải bằng đúng trang size=2 (cố định, không N+1!)
        sqlRecorder.clear();
        mvc.perform(get("/api/member/posts?mine=true&size=10").cookie(author.sessionCookie()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(5));
        int sqlCountFor5 = countSelectStatements(sqlRecorder.statements());
        assertThat(sqlCountFor5).isEqualTo(sqlCountFor2).isLessThanOrEqualTo(5);
    }

    @Test
    void ac10RejectsMalformedAndOutOfRangeCursorsWith400ProblemDetail() throws Exception {
        MemberSession author = createAndLoginMember("cursorbad@example.com", "CursorBad");
        createPostViaApi(author, "Bài mẫu", "public", null);

        List<String> badRawPayloads = List.of(
                "9223372036854775807.0:1",   // QA32-01
                "31556889864403200.0:1",     // Instant.MAX + 1
                "31556889864403199.0:1",     // Instant.MAX (vượt PG TIMESTAMPTZ)
                "253402300800.0:1",
                "-1.0:1",
                "-9223372036854775808.0:1",
                "99999999999999999999999999.0:1",
                "abc.0:1",
                "1798002367.0:0");
        for (String raw : badRawPayloads) {
            String encoded = Base64.getUrlEncoder().withoutPadding()
                    .encodeToString(raw.getBytes(StandardCharsets.UTF_8));
            mvc.perform(get("/api/member/posts?mine=true&cursor={c}", encoded).cookie(author.sessionCookie()))
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"))
                    .andExpect(jsonPath("$.errors[0].field").value("cursor"))
                    .andExpect(jsonPath("$.errors[0].code").value("INVALID_PARAMETER"));
        }

        mvc.perform(get("/api/member/posts?mine=true&cursor=not-base64!").cookie(author.sessionCookie()))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"))
                .andExpect(jsonPath("$.errors[0].field").value("cursor"))
                .andExpect(jsonPath("$.errors[0].code").value("INVALID_PARAMETER"));

        // Biên hợp lệ trên PostgreSQL: 9999-12-31T23:59:59.999999999Z và epoch=0
        String maxValid = postValidator.encodeCursor(Instant.parse("9999-12-31T23:59:59.999999999Z"), 1L);
        mvc.perform(get("/api/member/posts?mine=true&cursor={c}", maxValid).cookie(author.sessionCookie()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(1));

        String epochValid = postValidator.encodeCursor(Instant.EPOCH, 1L);
        mvc.perform(get("/api/member/posts?mine=true&cursor={c}", epochValid).cookie(author.sessionCookie()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(0));
    }

    @Test
    void ac10RejectsEmptyCursorWhitespaceCursorAndEmptySizeOnMyPosts() throws Exception {
        MemberSession author = createAndLoginMember("qa35mine@example.com", "Qa35Mine");
        for (int i = 0; i < 3; i++) {
            clock.advance(Duration.ofSeconds(1));
            createPostViaApi(author, "Bài của tôi #" + i, "public", null);
        }

        // 1. Vắng key -> 200 trang đầu (cả khi có mine=true và bỏ mine)
        mvc.perform(get("/api/member/posts?mine=true").cookie(author.sessionCookie()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(3))
                .andExpect(jsonPath("$.hasMore").value(false));
        mvc.perform(get("/api/member/posts").cookie(author.sessionCookie()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(3))
                .andExpect(jsonPath("$.hasMore").value(false));

        // 2. Trang đầu size=2 tạo cursor hợp lệ -> gọi với cursor do API tạo -> 200
        MvcResult firstPage = mvc.perform(get("/api/member/posts?mine=true&size=2").cookie(author.sessionCookie()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(2))
                .andExpect(jsonPath("$.hasMore").value(true))
                .andReturn();
        String validCursor = objectMapper.readTree(firstPage.getResponse().getContentAsString())
                .get("nextCursor")
                .asText();
        mvc.perform(get("/api/member/posts?mine=true&size=2&cursor=" + validCursor).cookie(author.sessionCookie()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(1))
                .andExpect(jsonPath("$.hasMore").value(false));

        // 3. cursor= rỗng và cursor=%20 -> 400 ProblemDetail errors[].field=cursor
        for (String path : List.of(
                "/api/member/posts?mine=true&cursor=",
                "/api/member/posts?mine=true&cursor",
                "/api/member/posts?mine=true&cursor=%20",
                "/api/member/posts?cursor=",
                "/api/member/posts?cursor=%20")) {
            mvc.perform(get(URI.create(path)).cookie(author.sessionCookie()))
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"))
                    .andExpect(jsonPath("$.errors[0].field").value("cursor"))
                    .andExpect(jsonPath("$.errors[0].code").value("INVALID_PARAMETER"));
        }

        // 4. size= rỗng -> 400 ProblemDetail errors[].field=size
        for (String path : List.of(
                "/api/member/posts?mine=true&size=",
                "/api/member/posts?mine=true&size",
                "/api/member/posts?size=")) {
            mvc.perform(get(URI.create(path)).cookie(author.sessionCookie()))
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"))
                    .andExpect(jsonPath("$.errors[0].field").value("size"))
                    .andExpect(jsonPath("$.errors[0].code").value("INVALID_PARAMETER"));
        }
    }

    @Test
    void ac1AndAc6RetriesOnRecipeSlugCollisionAndReturns409WhenExhausted() throws Exception {
        MemberSession author = createAndLoginMember("slugretry@example.com", "SlugRetry");

        // Bài 1 lấy slug existingId
        long firstPostId = createPostViaApi(author, "Bài đầu", "public", "Món đầu");
        String existingId = jdbc.queryForObject("SELECT recipe_id FROM post WHERE id = ?", String.class, firstPostId);

        // 1. POST va chạm 2 lần liên tiếp với existingId -> lần 3 đổi slug mới thành công (201), không mồ côi
        postValidator.queueSlugs(existingId, existingId);
        MvcResult retriedCreate = mvc.perform(post("/api/member/posts")
                        .cookie(author.sessionCookie(), author.xsrfCookie())
                        .header("X-MEMBER-XSRF-TOKEN", author.xsrfToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(validPostWithRecipeJson("Bài thứ hai", "public", "Món thứ hai")))
                .andExpect(status().isCreated())
                .andReturn();
        String secondRecipeId = objectMapper.readTree(retriedCreate.getResponse().getContentAsString())
                .get("recipe").get("id").asText();
        assertThat(secondRecipeId).isNotEqualTo(existingId);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM post", Integer.class)).isEqualTo(2);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM recipe", Integer.class)).isEqualTo(2);

        // 2. PUT gắn công thức vào bài thường khi va chạm 2 lần -> lần 3 thành công (200)
        long plainId = createPostViaApi(author, "Bài thường", "public", null);
        postValidator.queueSlugs(existingId, existingId);
        String attachPayload = objectMapper.writeValueAsString(Map.of(
                "body", "Bài thường gắn công thức",
                "visibility", "public",
                "version", 0,
                "recipe", Map.of(
                        "title", "Món gắn sau",
                        "language", "vi",
                        "cuisineId", "vietnamese",
                        "servings", 2,
                        "ingredients", List.of(Map.of(
                                "ingredientId", "beef",
                                "amountText", "100",
                                "unitId", "g",
                                "role", "main",
                                "optional", false)),
                        "steps", List.of("Nấu."))));
        MvcResult retriedUpdate = mvc.perform(put("/api/member/posts/{id}", plainId)
                        .cookie(author.sessionCookie(), author.xsrfCookie())
                        .header("X-MEMBER-XSRF-TOKEN", author.xsrfToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(attachPayload))
                .andExpect(status().isOk())
                .andReturn();
        assertThat(objectMapper.readTree(retriedUpdate.getResponse().getContentAsString())
                .get("recipe").get("id").asText()).isNotEqualTo(existingId);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM post", Integer.class)).isEqualTo(3);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM recipe", Integer.class)).isEqualTo(3);

        // 3. Va chạm hết MAX_RECIPE_SLUG_ATTEMPTS (5 lần) -> 409 RECIPE_ID_CONFLICT, không 500, không mồ côi, không trừ quota
        postValidator.queueSlugs(existingId, existingId, existingId, existingId, existingId);
        mvc.perform(post("/api/member/posts")
                        .cookie(author.sessionCookie(), author.xsrfCookie())
                        .header("X-MEMBER-XSRF-TOKEN", author.xsrfToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(validPostWithRecipeJson("Bài hết lượt", "public", "Món hết lượt")))
                .andExpect(status().isConflict())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.code").value("RECIPE_ID_CONFLICT"));
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM post", Integer.class)).isEqualTo(3);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM recipe", Integer.class)).isEqualTo(3);

        // Quota CREATE mới dùng 3/10 (lần 409 không trừ quota); tạo thêm 7 bài vẫn đạt 201
        for (int i = 0; i < 7; i++) {
            createPostViaApi(author, "Còn quota " + i, "public", null);
        }
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM post", Integer.class)).isEqualTo(10);
    }

    @Test
    void ac7RejectsOversizedRequestBodiesWith413BeforeReadingString() throws Exception {
        MemberSession author = createAndLoginMember("sizecap@example.com", "SizeCapUser");
        int maxBytes = PostMemberController.DEFAULT_MAX_REQUEST_BODY_BYTES;

        // 1. Đúng ngưỡng 262_144 bytes -> 201 Created
        String exactBase = "{\"body\":\"Đúng trần 256KB\",\"visibility\":\"public\"}";
        byte[] exactPayload = (exactBase + " ".repeat(maxBytes - exactBase.getBytes(StandardCharsets.UTF_8).length))
                .getBytes(StandardCharsets.UTF_8);
        assertThat(exactPayload.length).isEqualTo(maxBytes);
        MvcResult okRes = mvc.perform(post("/api/member/posts")
                        .cookie(author.sessionCookie(), author.xsrfCookie())
                        .header("X-MEMBER-XSRF-TOKEN", author.xsrfToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(exactPayload))
                .andExpect(status().isCreated())
                .andReturn();
        long postId = objectMapper.readTree(okRes.getResponse().getContentAsString()).get("id").asLong();

        // 2. Vượt ngưỡng 262_145 bytes trên POST / PUT / DELETE -> đều 413 PAYLOAD_TOO_LARGE, không trừ quota
        byte[] overLimitPayload = (exactBase + " ".repeat(maxBytes + 1 - exactBase.getBytes(StandardCharsets.UTF_8).length))
                .getBytes(StandardCharsets.UTF_8);
        assertThat(overLimitPayload.length).isEqualTo(maxBytes + 1);

        mvc.perform(post("/api/member/posts")
                        .cookie(author.sessionCookie(), author.xsrfCookie())
                        .header("X-MEMBER-XSRF-TOKEN", author.xsrfToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(overLimitPayload))
                .andExpect(status().isPayloadTooLarge())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.code").value("PAYLOAD_TOO_LARGE"));

        String putBase = "{\"body\":\"Updated\",\"visibility\":\"public\",\"version\":0}";
        byte[] oversizedPut = (putBase + " ".repeat(maxBytes + 1 - putBase.getBytes(StandardCharsets.UTF_8).length))
                .getBytes(StandardCharsets.UTF_8);
        mvc.perform(put("/api/member/posts/{id}", postId)
                        .cookie(author.sessionCookie(), author.xsrfCookie())
                        .header("X-MEMBER-XSRF-TOKEN", author.xsrfToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(oversizedPut))
                .andExpect(status().isPayloadTooLarge())
                .andExpect(jsonPath("$.code").value("PAYLOAD_TOO_LARGE"));

        String delBase = "{\"version\":0}";
        byte[] oversizedDel = (delBase + " ".repeat(maxBytes + 1 - delBase.getBytes(StandardCharsets.UTF_8).length))
                .getBytes(StandardCharsets.UTF_8);
        mvc.perform(delete("/api/member/posts/{id}", postId)
                        .cookie(author.sessionCookie(), author.xsrfCookie())
                        .header("X-MEMBER-XSRF-TOKEN", author.xsrfToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(oversizedDel))
                .andExpect(status().isPayloadTooLarge())
                .andExpect(jsonPath("$.code").value("PAYLOAD_TOO_LARGE"));

        assertThat(jdbc.queryForObject("SELECT body FROM post WHERE id = ?", String.class, postId))
                .isEqualTo("Đúng trần 256KB");
        assertThat(jdbc.queryForObject("SELECT status FROM post WHERE id = ?", String.class, postId))
                .isEqualTo("published");
    }

    @Test
    void t34VideoLifecycleVisibilityTamperingAndPostgresConstraints() throws Exception {
        MemberSession author = createAndLoginMember("video.author@example.com", "VideoAuthor");
        MemberSession friend = createAndLoginMember("video.friend@example.com", "VideoFriend");
        MemberSession outsider = createAndLoginMember("video.outsider@example.com", "VideoOutsider");
        memberFollowRepository.saveAndFlush(new MemberFollow(author.memberId(), friend.memberId(), Instant.now()));
        memberFollowRepository.saveAndFlush(new MemberFollow(friend.memberId(), author.memberId(), Instant.now()));

        // 1. Tạo bài thường có YouTube URL -> chuẩn hóa sourceUrl, server dựng provider+videoId+embeddable
        String ytCreate = objectMapper.writeValueAsString(Map.of(
                "body", "Canh chua cá lóc có video",
                "visibility", "public",
                "video", Map.of("url", "https://youtu.be/dQw4w9WgXcQ?si=shareToken1")));
        MvcResult ytRes = mvc.perform(post("/api/member/posts")
                        .cookie(author.sessionCookie(), author.xsrfCookie())
                        .header("X-MEMBER-XSRF-TOKEN", author.xsrfToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(ytCreate))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.video.provider").value("youtube"))
                .andExpect(jsonPath("$.video.videoId").value("dQw4w9WgXcQ"))
                .andExpect(jsonPath("$.video.sourceUrl").value("https://www.youtube.com/watch?v=dQw4w9WgXcQ"))
                .andExpect(jsonPath("$.video.embeddable").value(true))
                .andReturn();
        long ytPostId = objectMapper.readTree(ytRes.getResponse().getContentAsString()).get("id").asLong();

        mvc.perform(get("/api/public/posts/{id}", ytPostId))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.video.provider").value("youtube"))
                .andExpect(jsonPath("$.video.videoId").value("dQw4w9WgXcQ"))
                .andExpect(jsonPath("$.video.sourceUrl").value("https://www.youtube.com/watch?v=dQw4w9WgXcQ"))
                .andExpect(jsonPath("$.video.embeddable").value(true));

        // 2. Tạo bài kèm công thức + TikTok standard -> atomic & hợp lệ
        String ttRecipeCreate = objectMapper.writeValueAsString(Map.of(
                "body", "Món kèm TikTok",
                "visibility", "friends",
                "recipe", Map.of(
                        "title", "Trứng chiên cà chua",
                        "language", "vi",
                        "cuisineId", "vietnamese",
                        "servings", 2,
                        "ingredients", List.of(Map.of(
                                "ingredientId", "beef",
                                "amountText", "100",
                                "unitId", "g",
                                "role", "main",
                                "optional", false)),
                        "steps", List.of("Chiên đều tay.")),
                "video", Map.of("url", "https://www.tiktok.com/@chef.linh/video/7123456789012345678?is_from_webapp=1")));
        MvcResult ttRes = mvc.perform(post("/api/member/posts")
                        .cookie(author.sessionCookie(), author.xsrfCookie())
                        .header("X-MEMBER-XSRF-TOKEN", author.xsrfToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(ttRecipeCreate))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.video.provider").value("tiktok"))
                .andExpect(jsonPath("$.video.videoId").value("7123456789012345678"))
                .andExpect(jsonPath("$.video.sourceUrl").value("https://www.tiktok.com/@chef.linh/video/7123456789012345678"))
                .andExpect(jsonPath("$.video.embeddable").value(true))
                .andReturn();
        long friendsPostId = objectMapper.readTree(ttRes.getResponse().getContentAsString()).get("id").asLong();

        // 3. vm.tiktok.com -> lưu như link nguồn, embeddable=false, videoId=null, không gọi mạng
        String vmCreate = objectMapper.writeValueAsString(Map.of(
                "body", "Short link TikTok",
                "visibility", "public",
                "video", Map.of("url", "https://vm.tiktok.com/ZM8abcdef/")));
        mvc.perform(post("/api/member/posts")
                        .cookie(author.sessionCookie(), author.xsrfCookie())
                        .header("X-MEMBER-XSRF-TOKEN", author.xsrfToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(vmCreate))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.video.provider").value("tiktok"))
                .andExpect(jsonPath("$.video.videoId").isEmpty())
                .andExpect(jsonPath("$.video.sourceUrl").value("https://vm.tiktok.com/ZM8abcdef"))
                .andExpect(jsonPath("$.video.embeddable").value(false));

        // 4. Từ chối URL tấn công ở backend (field video.url) & tampering thuộc tính video lạ (400), không trừ quota
        for (String badUrl : List.of(
                "http://www.youtube.com/watch?v=dQw4w9WgXcQ",
                "https://youtube.com.evil.com/watch?v=dQw4w9WgXcQ",
                "https://user@www.youtube.com/watch?v=dQw4w9WgXcQ",
                "javascript:alert(1)")) {
            mvc.perform(post("/api/member/posts")
                            .cookie(author.sessionCookie(), author.xsrfCookie())
                            .header("X-MEMBER-XSRF-TOKEN", author.xsrfToken())
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(objectMapper.writeValueAsString(Map.of(
                                    "body", "Bad video",
                                    "visibility", "public",
                                    "video", Map.of("url", badUrl)))))
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"))
                    .andExpect(jsonPath("$.errors[0].field").value("video.url"));
        }

        mvc.perform(post("/api/member/posts")
                        .cookie(author.sessionCookie(), author.xsrfCookie())
                        .header("X-MEMBER-XSRF-TOKEN", author.xsrfToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"body\":\"Tamper\",\"visibility\":\"public\",\"video\":{\"url\":\"https://youtu.be/dQw4w9WgXcQ\",\"embedUrl\":\"https://evil.com/e\"}}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("BAD_REQUEST"));

        // 5. Sửa bài: vắng video không xóa video cũ; removeVideo+video bị từ chối; stale version trả 409 kèm latest.video; removeVideo=true xóa sạch
        String keepVideoPut = objectMapper.writeValueAsString(Map.of(
                "body", "Cập nhật nội dung giữ nguyên video",
                "visibility", "public",
                "version", 0));
        mvc.perform(put("/api/member/posts/{id}", ytPostId)
                        .cookie(author.sessionCookie(), author.xsrfCookie())
                        .header("X-MEMBER-XSRF-TOKEN", author.xsrfToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(keepVideoPut))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.version").value(1))
                .andExpect(jsonPath("$.video.videoId").value("dQw4w9WgXcQ"));

        // Gửi version cũ -> 409 kèm latest.video
        mvc.perform(put("/api/member/posts/{id}", ytPostId)
                        .cookie(author.sessionCookie(), author.xsrfCookie())
                        .header("X-MEMBER-XSRF-TOKEN", author.xsrfToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(keepVideoPut))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("STALE_VERSION"))
                .andExpect(jsonPath("$.latest.video.videoId").value("dQw4w9WgXcQ"));

        // Conflict removeVideo + video
        mvc.perform(put("/api/member/posts/{id}", ytPostId)
                        .cookie(author.sessionCookie(), author.xsrfCookie())
                        .header("X-MEMBER-XSRF-TOKEN", author.xsrfToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "body", "Xung đột cờ",
                                "visibility", "public",
                                "removeVideo", true,
                                "video", Map.of("url", "https://youtu.be/dQw4w9WgXcQ"),
                                "version", 1))))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"))
                .andExpect(jsonPath("$.errors[0].field").value("removeVideo"));

        // Đổi sang video mới -> version 2
        mvc.perform(put("/api/member/posts/{id}", ytPostId)
                        .cookie(author.sessionCookie(), author.xsrfCookie())
                        .header("X-MEMBER-XSRF-TOKEN", author.xsrfToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "body", "Đổi sang shorts",
                                "visibility", "public",
                                "video", Map.of("url", "https://www.youtube.com/shorts/aB_12-XYz90"),
                                "version", 1))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.version").value(2))
                .andExpect(jsonPath("$.video.videoId").value("aB_12-XYz90"));

        // Gỡ video -> DB NULL
        mvc.perform(put("/api/member/posts/{id}", ytPostId)
                        .cookie(author.sessionCookie(), author.xsrfCookie())
                        .header("X-MEMBER-XSRF-TOKEN", author.xsrfToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "body", "Gỡ video",
                                "visibility", "public",
                                "removeVideo", true,
                                "version", 2))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.version").value(3))
                .andExpect(jsonPath("$.video").isEmpty());
        assertThat(jdbc.queryForObject("SELECT video_provider FROM post WHERE id = ?", String.class, ytPostId)).isNull();
        assertThat(jdbc.queryForObject("SELECT video_id FROM post WHERE id = ?", String.class, ytPostId)).isNull();
        assertThat(jdbc.queryForObject("SELECT video_source_url FROM post WHERE id = ?", String.class, ytPostId)).isNull();

        // 6. Quyền xem & bài hidden: bạn bè thấy, khách/ngoài 404, unfollow mất ngay, bài ẩn không lộ video
        mvc.perform(get("/api/public/posts/{id}", friendsPostId)).andExpect(status().isNotFound());
        mvc.perform(get("/api/member/posts/{id}", friendsPostId).cookie(outsider.sessionCookie()))
                .andExpect(status().isNotFound());
        mvc.perform(get("/api/member/posts/{id}", friendsPostId).cookie(friend.sessionCookie()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.video.videoId").value("7123456789012345678"));

        jdbc.update(
                "DELETE FROM member_follow WHERE follower_id = ? AND followee_id = ?",
                friend.memberId(),
                author.memberId());
        mvc.perform(get("/api/member/posts/{id}", friendsPostId).cookie(friend.sessionCookie()))
                .andExpect(status().isNotFound());

        // Ẩn bài friendsPostId -> tác giả xem detail, mine list và 409 latest đều không lộ video
        jdbc.update("UPDATE post SET status = 'hidden', hidden_at = NOW(), hidden_reason = 'mod' WHERE id = ?", friendsPostId);
        mvc.perform(get("/api/member/posts/{id}", friendsPostId).cookie(author.sessionCookie()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("hidden"))
                .andExpect(jsonPath("$.video").isEmpty());
        mvc.perform(get("/api/member/posts?mine=true").cookie(author.sessionCookie()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items[?(@.id==" + friendsPostId + ")].video").value(org.hamcrest.Matchers.hasItem(org.hamcrest.Matchers.nullValue())));

        // 7. CHECK constraint V9 ở Postgres từ chối trạng thái video không nhất quán (kể cả SQL 3-valued logic)
        org.assertj.core.api.Assertions.assertThatThrownBy(() -> jdbc.update(
                "UPDATE post SET video_provider = 'youtube', video_id = NULL, video_source_url = 'https://youtube.com/watch?v=x' WHERE id = ?",
                ytPostId))
                .isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
        org.assertj.core.api.Assertions.assertThatThrownBy(() -> jdbc.update(
                "UPDATE post SET video_provider = NULL, video_id = 'dQw4w9WgXcQ', video_source_url = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' WHERE id = ?",
                ytPostId))
                .isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
    }

    @Test
    void t34PostgresCheckConstraintRejectsInvalidVideoStatesAndRoundTripsAllParserOutputs() throws Exception {
        MemberSession author = createAndLoginMember("sqlcheck@example.com", "SqlCheck");
        long postId = createPostViaApi(author, "Kiểm tra CHECK V9", "public", null);

        // 3 ca QA34-01 + các ca âm SQL (scheme, độ dài id, lệch id-source, khoảng trắng/newline, provider lạ, >500, NULL 3-value)
        List<String[]> invalidVideoTuples = List.of(
                // 3 ca QA34-01 nêu
                new String[] {"youtube", "Z9_a-B8cD07", "javascript:alert(1)"},
                new String[] {"youtube", "Z9_a-B8cD07", "https://www.tiktok.com/@qa/video/1"},
                new String[] {"tiktok", "1", "https://vm.tiktok.com/qa1234"},
                // Scheme không hợp lệ
                new String[] {"youtube", "Z9_a-B8cD07", "http://www.youtube.com/watch?v=Z9_a-B8cD07"},
                new String[] {"tiktok", "123456", "http://www.tiktok.com/@chef/video/123456"},
                new String[] {"youtube", "Z9_a-B8cD07", "data:text/html,<script>alert(1)</script>"},
                // ID sai độ dài / sai ký tự
                new String[] {"youtube", "Z9_a-B8cD0", "https://www.youtube.com/watch?v=Z9_a-B8cD0"},
                new String[] {"youtube", "Z9_a-B8cD07x", "https://www.youtube.com/watch?v=Z9_a-B8cD07x"},
                new String[] {"youtube", "Z9_a-B8cD0!", "https://www.youtube.com/watch?v=Z9_a-B8cD0!"},
                new String[] {"tiktok", "1".repeat(26), "https://www.tiktok.com/@chef/video/" + "1".repeat(26)},
                new String[] {"tiktok", "123abc", "https://www.tiktok.com/@chef/video/123abc"},
                // ID không khớp source hoặc source chưa chuẩn hóa / host ngoài allowlist
                new String[] {"youtube", "Z9_a-B8cD07", "https://www.youtube.com/watch?v=dQw4w9WgXcQ"},
                new String[] {"youtube", "Z9_a-B8cD07", "https://youtu.be/Z9_a-B8cD07"},
                new String[] {"youtube", "Z9_a-B8cD07", "https://youtube.com.evil.com/watch?v=Z9_a-B8cD07"},
                new String[] {"tiktok", "123", "https://www.tiktok.com/@chef/video/9123"},
                new String[] {"tiktok", "123", "https://www.tiktok.com/@a..b/video/123"},
                new String[] {"tiktok", null, "https://vm.tiktok.com/ZM8abcdef?x=1"},
                new String[] {"tiktok", null, "https://vm.tiktok.com/abc"},
                // Khoảng trắng, ký tự điều khiển, backslash
                new String[] {"youtube", "Z9_a-B8cD07", "https://www.youtube.com/watch?v=Z9_a-B8cD07 "},
                new String[] {"tiktok", null, "https://vm.tiktok.com/ZM8abcdef\n"},
                new String[] {"tiktok", null, "https://vm.tiktok.com/ZM8ab\\def"},
                // Provider lạ & vượt độ dài 500 (nhưng lọt VARCHAR(512))
                new String[] {"vimeo", "Z9_a-B8cD07", "https://www.youtube.com/watch?v=Z9_a-B8cD07"},
                new String[] {"tiktok", null, "https://vm.tiktok.com/" + "a".repeat(479)},
                // Tổ hợp NULL (kiểm tra logic ba giá trị SQL CHECK)
                new String[] {"youtube", null, null},
                new String[] {"tiktok", null, null},
                new String[] {"youtube", "Z9_a-B8cD07", null},
                new String[] {"tiktok", "123456", null},
                new String[] {null, "Z9_a-B8cD07", null},
                new String[] {null, null, "https://www.youtube.com/watch?v=Z9_a-B8cD07"});

        for (String[] tuple : invalidVideoTuples) {
            assertThat(tuple).hasSize(3);
            org.assertj.core.api.Assertions.assertThatThrownBy(() -> jdbc.update(
                    "UPDATE post SET video_provider = ?, video_id = ?, video_source_url = ? WHERE id = ?",
                    tuple[0],
                    tuple[1],
                    tuple[2],
                    postId))
                    .as("Expected CHECK violation for (%s, %s, %s)", tuple[0], tuple[1], tuple[2])
                    .isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
        }

        // Ca dương round-trip: parser -> lưu Postgres -> đọc lại
        List<String> validInputs = List.of(
                "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
                "https://youtube.com/watch?v=aB_12-XYz90",
                "https://m.youtube.com/watch?v=0123456789A",
                "HTTPS://WWW.YOUTUBE.COM/watch?v=dQw4w9WgXcQ&t=42s&si=abc_123",
                "https://www.youtube.com:443/watch?feature=share&v=dQw4w9WgXcQ#t=10",
                "https://www.youtube.com/shorts/aB_12-XYz90",
                "https://www.youtube.com/embed/aB_12-XYz90",
                "https://youtu.be/dQw4w9WgXcQ?si=shareToken-1_2",
                "https://www.tiktok.com/@chef.linh_99/video/7123456789012345678",
                "https://tiktok.com/@chef/video/1",
                "https://www.tiktok.com/@chef_vn/video/1234567890123456789012345/?is_from_webapp=1&sender_device=pc",
                "https://vm.tiktok.com/ZM8abcdef/",
                "https://vm.tiktok.com/ZMj_1234-ab");

        for (String rawUrl : validInputs) {
            List<com.whattocook.common.ApiExceptionHandler.FieldError> parseErrors = new ArrayList<>();
            PostVideoParser.ParsedVideo parsed = PostVideoParser.parseAndValidate(rawUrl, parseErrors);
            assertThat(parseErrors).as("Parse errors for %s", rawUrl).isEmpty();
            assertThat(parsed).isNotNull();

            Post entity = postRepository.findById(postId).orElseThrow();
            entity.applyVideo(parsed, clock.instant());
            postRepository.saveAndFlush(entity);

            Map<String, Object> row = jdbc.queryForMap(
                    "SELECT video_provider, video_id, video_source_url FROM post WHERE id = ?", postId);
            assertThat(row.get("video_provider")).isEqualTo(parsed.provider().dbValue());
            assertThat(row.get("video_id")).isEqualTo(parsed.videoId());
            assertThat(row.get("video_source_url")).isEqualTo(parsed.sourceUrl());

            Post reloaded = postRepository.findById(postId).orElseThrow();
            assertThat(reloaded.getVideoProvider()).isEqualTo(parsed.provider());
            assertThat(reloaded.getVideoId()).isEqualTo(parsed.videoId());
            assertThat(reloaded.getVideoSourceUrl()).isEqualTo(parsed.sourceUrl());
        }

        // Gỡ sạch về (NULL, NULL, NULL) cũng hợp lệ theo CHECK
        Post entity = postRepository.findById(postId).orElseThrow();
        entity.clearVideo(clock.instant());
        postRepository.saveAndFlush(entity);
        Map<String, Object> cleared = jdbc.queryForMap(
                "SELECT video_provider, video_id, video_source_url FROM post WHERE id = ?", postId);
        assertThat(cleared.get("video_provider")).isNull();
        assertThat(cleared.get("video_id")).isNull();
        assertThat(cleared.get("video_source_url")).isNull();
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

    private long createPostViaApi(
            MemberSession author, String body, String visibility, String recipeTitle) throws Exception {
        String payload = recipeTitle == null
                ? objectMapper.writeValueAsString(Map.of("body", body, "visibility", visibility))
                : validPostWithRecipeJson(body, visibility, recipeTitle);
        MvcResult res = mvc.perform(post("/api/member/posts")
                        .cookie(author.sessionCookie(), author.xsrfCookie())
                        .header("X-MEMBER-XSRF-TOKEN", author.xsrfToken())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(payload))
                .andExpect(status().isCreated())
                .andReturn();
        return objectMapper.readTree(res.getResponse().getContentAsString()).get("id").asLong();
    }
}
