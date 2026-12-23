package com.whattocook.post;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.whattocook.AbstractPostgresIT;
import com.whattocook.analytics.ViewAnalyticsService;
import com.whattocook.analytics.ViewAnalyticsService.RecordOutcome;
import com.whattocook.member.MemberAccount;
import com.whattocook.member.MemberAccountRepository;
import com.whattocook.member.MemberAccountService;
import com.whattocook.member.MemberFollow;
import com.whattocook.member.MemberFollowRepository;
import com.whattocook.post.PostVisibilityPolicy.Viewer;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.time.Instant;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import javax.sql.DataSource;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.orm.ObjectOptimisticLockingFailureException;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.transaction.support.TransactionTemplate;

@AutoConfigureMockMvc
class CommunityVisibilityIT extends AbstractPostgresIT {

    @Autowired MockMvc mvc;
    @Autowired JdbcTemplate jdbc;
    @Autowired DataSource dataSource;
    @Autowired TransactionTemplate txTemplate;
    @Autowired PostRepository postRepository;
    @Autowired MemberAccountRepository memberAccountRepository;
    @Autowired MemberFollowRepository memberFollowRepository;
    @Autowired MemberAccountService memberAccountService;
    @Autowired ViewAnalyticsService viewAnalyticsService;
    @Autowired PasswordEncoder passwordEncoder;

    @MockitoBean JavaMailSender javaMailSender;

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
                "TRUNCATE TABLE post, member_follow, member_action_token, member_rate_limit_event, member_account, recipe_view_dedupe, recipe_view_daily, audit_log, recipe_step, recipe_ingredient, recipe, ingredient_alias, ingredient, unit, cuisine RESTART IDENTITY CASCADE");
    }

    private void seedCatalog() {
        jdbc.update("INSERT INTO cuisine (id, name_vi, name_en) VALUES ('vietnamese', 'Việt', 'Vietnamese')");
        jdbc.update("INSERT INTO unit (id, name_vi, name_en) VALUES ('g', 'gam', 'g')");
        jdbc.update(
                """
                INSERT INTO ingredient (id, name_vi, name_en, default_available) VALUES
                    ('salt', 'Muối', 'Salt', TRUE),
                    ('beef', 'Thịt bò', 'Beef', FALSE)
                """);
    }

    private MemberAccount createVerifiedMember(String email, String name) {
        Instant now = Instant.parse("2026-12-23T02:00:00Z");
        MemberAccount member = new MemberAccount(email, name, "vi", now);
        member.activateWithPassword(passwordEncoder.encode("safe-passphrase-12345"), now);
        return memberAccountRepository.saveAndFlush(member);
    }

    private void insertApprovedRecipe(String id, String title, Long authorMemberId) {
        jdbc.update(
                """
                INSERT INTO recipe (id, title, language, cuisine_id, servings, status, author_member_id)
                VALUES (?, ?, 'vi', 'vietnamese', 2, 'approved', ?)
                """,
                id,
                title,
                authorMemberId);
        jdbc.update(
                """
                INSERT INTO recipe_ingredient (recipe_id, position, ingredient_id, amount_text, unit_id, role, optional)
                VALUES (?, 1, 'beef', '200', 'g', 'main', FALSE)
                """,
                id);
        jdbc.update(
                "INSERT INTO recipe_step (recipe_id, position, content) VALUES (?, 1, ?)",
                id,
                "Bước nấu " + title);
    }

    @Test
    void excludesRecipesWithNonPublicOrHiddenOrDeletedPostsFromAllPublicPathsWhilePreservingAdminRecipes()
            throws Exception {
        seedCatalog();
        MemberAccount author = createVerifiedMember("author@example.com", "Tác giả");

        String adminRecipeId = "admin-pho-bo";
        String publicRecipeId = "member-public-pho";
        String friendsRecipeId = "member-friends-pho";
        String privateRecipeId = "member-private-pho";
        String hiddenRecipeId = "member-hidden-pho";
        String deletedRecipeId = "member-deleted-pho";

        insertApprovedRecipe(adminRecipeId, "Phở bò admin", null);
        insertApprovedRecipe(publicRecipeId, "Phở bò công khai", author.getId());
        insertApprovedRecipe(friendsRecipeId, "Phở bò bạn bè", author.getId());
        insertApprovedRecipe(privateRecipeId, "Phở bò riêng tư", author.getId());
        insertApprovedRecipe(hiddenRecipeId, "Phở bò bị ẩn", author.getId());
        insertApprovedRecipe(deletedRecipeId, "Phở bò đã xóa", author.getId());

        Instant now = Instant.parse("2026-12-23T02:05:00Z");
        postRepository.saveAndFlush(new Post(author.getId(), "Bài công khai", PostVisibility.PUBLIC, publicRecipeId, now));
        postRepository.saveAndFlush(new Post(author.getId(), "Bài bạn bè", PostVisibility.FRIENDS, friendsRecipeId, now));
        postRepository.saveAndFlush(new Post(author.getId(), "Bài riêng tư", PostVisibility.PRIVATE, privateRecipeId, now));

        Post hiddenPost = new Post(author.getId(), "Bài bị ẩn", PostVisibility.PUBLIC, hiddenRecipeId, now);
        hiddenPost.hide("Vi phạm", now);
        postRepository.saveAndFlush(hiddenPost);

        Post deletedPost = new Post(author.getId(), "Bài đã xóa", PostVisibility.PUBLIC, deletedRecipeId, now);
        deletedPost.markDeleted(now);
        postRepository.saveAndFlush(deletedPost);

        // 1. Public detail: admin & public+published = 200; friends/private/hidden/deleted = 404 identical to unknown
        String unknown404 = mvc.perform(get("/api/public/recipes/{id}", "nonexistent-slug"))
                .andExpect(status().isNotFound())
                .andReturn()
                .getResponse()
                .getContentAsString();

        for (String visibleId : List.of(adminRecipeId, publicRecipeId)) {
            mvc.perform(get("/api/public/recipes/{id}", visibleId))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.id").value(visibleId));
        }

        List<String> hiddenRecipeIds = List.of(friendsRecipeId, privateRecipeId, hiddenRecipeId, deletedRecipeId);
        for (String blockedId : hiddenRecipeIds) {
            String errBody = mvc.perform(get("/api/public/recipes/{id}", blockedId))
                    .andExpect(status().isNotFound())
                    .andReturn()
                    .getResponse()
                    .getContentAsString();
            assertThat(errBody).isEqualTo(unknown404);
        }

        // 2. Sitemap (/api/public/recipes/ids)
        String idsBody = mvc.perform(get("/api/public/recipes/ids"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(2))
                .andReturn()
                .getResponse()
                .getContentAsString();
        assertThat(idsBody).contains(adminRecipeId, publicRecipeId);
        assertThat(idsBody).doesNotContain(friendsRecipeId, privateRecipeId, hiddenRecipeId, deletedRecipeId);

        // 3. Matching (kitchen only), Name search (q only), Name + kitchen
        List<String> matchPayloads = List.of(
                "{\"available\":[\"beef\"]}",
                "{\"available\":[\"beef\"],\"cuisineId\":\"vietnamese\"}",
                "{\"q\":\"Phở bò\"}",
                "{\"q\":\"Phở bò\",\"cuisineId\":\"vietnamese\"}",
                "{\"q\":\"Phở bò\",\"available\":[\"beef\"]}",
                "{\"q\":\"Phở bò\",\"available\":[\"beef\"],\"cuisineId\":\"vietnamese\"}");
        for (String payload : matchPayloads) {
            String matchBody = mvc.perform(post("/api/public/recipes/match")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(payload))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.results.length()").value(2))
                    .andReturn()
                    .getResponse()
                    .getContentAsString();
            assertThat(matchBody).contains(adminRecipeId, publicRecipeId);
            assertThat(matchBody).doesNotContain(friendsRecipeId, privateRecipeId, hiddenRecipeId, deletedRecipeId);
        }

        // 4. Thống kê công khai: chỉ admin + public+published ghi nhận lượt xem
        assertThat(viewAnalyticsService.recordPublicView(adminRecipeId, "session-t31-01"))
                .isEqualTo(RecordOutcome.COUNTED);
        assertThat(viewAnalyticsService.recordPublicView(publicRecipeId, "session-t31-01"))
                .isEqualTo(RecordOutcome.COUNTED);
        for (String blockedId : hiddenRecipeIds) {
            assertThat(viewAnalyticsService.recordPublicView(blockedId, "session-t31-01"))
                    .isEqualTo(RecordOutcome.NOT_PUBLIC);
            mvc.perform(post("/api/public/events/view")
                            .with(csrf())
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"recipeId\":\"" + blockedId + "\",\"sessionId\":\"session-t31-http\"}"))
                    .andExpect(status().isNoContent());
        }
        Integer blockedViews = jdbc.queryForObject(
                "SELECT COUNT(*) FROM recipe_view_daily WHERE recipe_id IN (?, ?, ?, ?)",
                Integer.class,
                friendsRecipeId,
                privateRecipeId,
                hiddenRecipeId,
                deletedRecipeId);
        assertThat(blockedViews).isZero();
        Integer blockedDedupe = jdbc.queryForObject(
                "SELECT COUNT(*) FROM recipe_view_dedupe WHERE recipe_id IN (?, ?, ?, ?)",
                Integer.class,
                friendsRecipeId,
                privateRecipeId,
                hiddenRecipeId,
                deletedRecipeId);
        assertThat(blockedDedupe).isZero();

        // 5. Đổi bài public -> friends lập tức chặn khỏi mọi đường đọc công khai
        txTemplate.executeWithoutResult(status -> {
            Post p = postRepository.findByRecipeId(publicRecipeId).orElseThrow();
            p.updateContent("Đổi sang bạn bè", PostVisibility.FRIENDS, Instant.parse("2026-12-23T02:10:00Z"));
            postRepository.saveAndFlush(p);
        });

        mvc.perform(get("/api/public/recipes/{id}", publicRecipeId)).andExpect(status().isNotFound());
        String idsAfter = mvc.perform(get("/api/public/recipes/ids"))
                .andExpect(status().isOk())
                .andReturn()
                .getResponse()
                .getContentAsString();
        assertThat(idsAfter).contains(adminRecipeId).doesNotContain(publicRecipeId);
        assertThat(viewAnalyticsService.recordPublicView(publicRecipeId, "session-t31-02"))
                .isEqualTo(RecordOutcome.NOT_PUBLIC);
    }

    @Test
    void enforcesFollowConstraintsAndImmediateLossOfFriendsVisibilityOnOneWayUnfollow() {
        MemberAccount alice = createVerifiedMember("alice@example.com", "Alice");
        MemberAccount bob = createVerifiedMember("bob@example.com", "Bob");
        Instant now = Instant.parse("2026-12-23T03:00:00Z");

        Post friendsPost = postRepository.saveAndFlush(
                new Post(alice.getId(), "Bí quyết của Alice", PostVisibility.FRIENDS, null, now));

        // Tự follow bị chặn cả ở domain lẫn DB CHECK
        assertThatThrownBy(() -> new MemberFollow(alice.getId(), alice.getId(), now))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> jdbc.update(
                        "INSERT INTO member_follow (follower_id, followee_id) VALUES (?, ?)",
                        alice.getId(),
                        alice.getId()))
                .isInstanceOf(DataIntegrityViolationException.class);

        // Follow một chiều: Alice -> Bob; chưa mutual -> Bob chưa xem được bài FRIENDS của Alice
        memberFollowRepository.saveAndFlush(new MemberFollow(alice.getId(), bob.getId(), now));
        // Follow trùng bị DB PK chặn
        assertThatThrownBy(() -> jdbc.update(
                        "INSERT INTO member_follow (follower_id, followee_id) VALUES (?, ?)",
                        alice.getId(),
                        bob.getId()))
                .isInstanceOf(DataIntegrityViolationException.class);

        assertThat(memberFollowRepository.areMutualFriends(alice.getId(), bob.getId())).isFalse();
        assertThat(PostVisibilityPolicy.canView(
                        friendsPost.toPolicyView(),
                        Viewer.member(bob.getId()),
                        memberFollowRepository.areMutualFriends(alice.getId(), bob.getId())))
                .isFalse();

        // Bob follow lại Alice -> thành bạn bè (mutual) -> Bob xem được ngay
        memberFollowRepository.saveAndFlush(new MemberFollow(bob.getId(), alice.getId(), now));
        assertThat(memberFollowRepository.areMutualFriends(alice.getId(), bob.getId())).isTrue();
        assertThat(PostVisibilityPolicy.canView(
                        friendsPost.toPolicyView(),
                        Viewer.member(bob.getId()),
                        memberFollowRepository.areMutualFriends(alice.getId(), bob.getId())))
                .isTrue();

        // Bỏ follow một chiều (Bob unfollow Alice) -> mất quyền ngay ở truy vấn kế tiếp (không cache RAM)
        txTemplate.executeWithoutResult(
                status -> assertThat(memberFollowRepository.deleteEdge(bob.getId(), alice.getId())).isEqualTo(1));
        assertThat(memberFollowRepository.areMutualFriends(alice.getId(), bob.getId())).isFalse();
        assertThat(PostVisibilityPolicy.canView(
                        friendsPost.toPolicyView(),
                        Viewer.member(bob.getId()),
                        memberFollowRepository.areMutualFriends(alice.getId(), bob.getId())))
                .isFalse();
    }

    @Test
    void deletingMemberAccountMarksPostsDeletedAndNeverLeaksOrphanedRecipesToPublicApis() throws Exception {
        seedCatalog();
        MemberAccount alice = createVerifiedMember("delete-alice@example.com", "Alice");
        MemberAccount bob = createVerifiedMember("delete-bob@example.com", "Bob");
        Instant now = Instant.parse("2026-12-23T04:00:00Z");

        String aliceRecipeId = "alice-public-soup";
        insertApprovedRecipe(aliceRecipeId, "Canh của Alice", alice.getId());
        Post aliceRecipePost = postRepository.saveAndFlush(
                new Post(alice.getId(), "Chia sẻ canh", PostVisibility.PUBLIC, aliceRecipeId, now));
        Post aliceTextPost = postRepository.saveAndFlush(
                new Post(alice.getId(), "Nhật ký bếp", PostVisibility.PUBLIC, null, now));
        memberFollowRepository.saveAndFlush(new MemberFollow(alice.getId(), bob.getId(), now));
        memberFollowRepository.saveAndFlush(new MemberFollow(bob.getId(), alice.getId(), now));

        // Trước khi xóa tài khoản: món public của Alice hiển thị công khai
        mvc.perform(get("/api/public/recipes/{id}", aliceRecipeId)).andExpect(status().isOk());

        // Xóa tài khoản qua service (T27 flow)
        memberAccountService.deleteAccount(
                alice.getId(), alice.getCredentialVersion(), "safe-passphrase-12345", "198.51.100.10");

        assertThat(memberAccountRepository.findById(alice.getId())).isEmpty();
        assertThat(memberFollowRepository.existsByFollowerIdAndFolloweeId(alice.getId(), bob.getId())).isFalse();
        assertThat(memberFollowRepository.existsByFollowerIdAndFolloweeId(bob.getId(), alice.getId())).isFalse();

        Post reloadedRecipePost = postRepository.findById(aliceRecipePost.getId()).orElseThrow();
        Post reloadedTextPost = postRepository.findById(aliceTextPost.getId()).orElseThrow();
        assertThat(reloadedRecipePost.getStatus()).isEqualTo(PostStatus.DELETED);
        assertThat(reloadedRecipePost.getAuthorMemberId()).isNull();
        assertThat(reloadedTextPost.getStatus()).isEqualTo(PostStatus.DELETED);
        assertThat(reloadedTextPost.getAuthorMemberId()).isNull();
        assertThat(jdbc.queryForObject(
                        "SELECT author_member_id FROM recipe WHERE id = ?", Long.class, aliceRecipeId))
                .isNull();

        // Công thức gắn bài của Alice dù recipe.author_member_id về NULL cũng KHÔNG thành món mồ côi lộ ra public
        mvc.perform(get("/api/public/recipes/{id}", aliceRecipeId)).andExpect(status().isNotFound());
        String idsBody = mvc.perform(get("/api/public/recipes/ids"))
                .andExpect(status().isOk())
                .andReturn()
                .getResponse()
                .getContentAsString();
        assertThat(idsBody).doesNotContain(aliceRecipeId);

        String matchBody = mvc.perform(post("/api/public/recipes/match")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"q\":\"Canh của Alice\",\"available\":[\"beef\"]}"))
                .andExpect(status().isOk())
                .andReturn()
                .getResponse()
                .getContentAsString();
        assertThat(matchBody).doesNotContain(aliceRecipeId);
        assertThat(viewAnalyticsService.recordPublicView(aliceRecipeId, "session-t31-del"))
                .isEqualTo(RecordOutcome.NOT_PUBLIC);

        // Kiểm luôn trigger DB khi xóa trực tiếp dòng member_account ở tầng SQL
        String bobRecipeId = "bob-public-soup";
        insertApprovedRecipe(bobRecipeId, "Canh của Bob", bob.getId());
        Post bobPost = postRepository.saveAndFlush(
                new Post(bob.getId(), "Món Bob", PostVisibility.PUBLIC, bobRecipeId, now));
        jdbc.update("DELETE FROM member_account WHERE id = ?", bob.getId());

        Post bobReloaded = postRepository.findById(bobPost.getId()).orElseThrow();
        assertThat(bobReloaded.getStatus()).isEqualTo(PostStatus.DELETED);
        assertThat(bobReloaded.getAuthorMemberId()).isNull();
        mvc.perform(get("/api/public/recipes/{id}", bobRecipeId)).andExpect(status().isNotFound());
    }

    @Test
    void migratesPreExistingV7DataCleanlyToV8AndEnforcesPostOptimisticLocking() {
        jdbc.execute("DROP SCHEMA IF EXISTS t31_upgrade_check CASCADE");
        jdbc.execute("CREATE SCHEMA t31_upgrade_check");
        try {
            Flyway.configure()
                    .dataSource(dataSource)
                    .schemas("t31_upgrade_check")
                    .locations("classpath:db/migration")
                    .target("7")
                    .load()
                    .migrate();

            jdbc.update("INSERT INTO t31_upgrade_check.cuisine (id, name_vi, name_en) VALUES ('vn', 'Việt', 'VN')");
            jdbc.update(
                    """
                    INSERT INTO t31_upgrade_check.recipe (id, title, language, cuisine_id, servings, status)
                    VALUES ('legacy-admin-pho', 'Phở cũ', 'vi', 'vn', 2, 'approved')
                    """);
            jdbc.update(
                    """
                    INSERT INTO t31_upgrade_check.member_account (email_canonical, display_name, locale)
                    VALUES ('legacy@example.com', 'Legacy', 'vi')
                    """);

            Flyway.configure()
                    .dataSource(dataSource)
                    .schemas("t31_upgrade_check")
                    .locations("classpath:db/migration")
                    .load()
                    .migrate();

            Long legacyAuthor = jdbc.queryForObject(
                    "SELECT author_member_id FROM t31_upgrade_check.recipe WHERE id = 'legacy-admin-pho'",
                    Long.class);
            assertThat(legacyAuthor).isNull();
        } finally {
            jdbc.execute("DROP SCHEMA IF EXISTS t31_upgrade_check CASCADE");
        }

        // Kiểm optimistic locking @Version trên Post
        MemberAccount author = createVerifiedMember("version@example.com", "Version Author");
        Post saved = postRepository.saveAndFlush(new Post(
                author.getId(), "Bản gốc", PostVisibility.PUBLIC, null, Instant.parse("2026-12-23T05:00:00Z")));

        Post copyA = postRepository.findById(saved.getId()).orElseThrow();
        Post copyB = postRepository.findById(saved.getId()).orElseThrow();

        copyA.updateContent("Bản sửa A", PostVisibility.PUBLIC, Instant.parse("2026-12-23T05:01:00Z"));
        postRepository.saveAndFlush(copyA);

        copyB.updateContent("Bản sửa B", PostVisibility.PRIVATE, Instant.parse("2026-12-23T05:02:00Z"));
        assertThatThrownBy(() -> postRepository.saveAndFlush(copyB))
                .isInstanceOf(ObjectOptimisticLockingFailureException.class);
    }

    @Test
    void serializesWriterBehindInFlightViewPausedAtAdvisoryLock() throws Exception {
        seedCatalog();
        MemberAccount author = createVerifiedMember("race-advisory@example.com", "Race Advisory");
        insertApprovedRecipe("race-advisory", "Món race advisory", author.getId());
        Post p = postRepository.saveAndFlush(new Post(
                author.getId(),
                "Race advisory",
                PostVisibility.PUBLIC,
                "race-advisory",
                Instant.parse("2026-12-23T06:00:00Z")));

        ExecutorService pool = Executors.newFixedThreadPool(2);
        try (Connection blocker = dataSource.getConnection()) {
            blocker.setAutoCommit(false);
            try (PreparedStatement ps = blocker.prepareStatement("SELECT pg_advisory_xact_lock(?)")) {
                ps.setLong(1, 0x5754435F414E4C31L);
                ps.execute();
            }

            Future<RecordOutcome> view =
                    pool.submit(() -> viewAnalyticsService.recordPublicView("race-advisory", "race-advisory-sess"));

            assertThat(awaitPgCondition(
                            "SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE wait_event = 'advisory' AND query LIKE '%pg_advisory_xact_lock%')",
                            200))
                    .isTrue();
            Integer viewPid = jdbc.queryForObject(
                    "SELECT pid FROM pg_stat_activity WHERE wait_event = 'advisory' AND query LIKE '%pg_advisory_xact_lock%' LIMIT 1",
                    Integer.class);
            assertThat(viewPid).isNotNull();

            // View đang giữ FOR SHARE trên post -> writer đổi sang private phải chờ view hoàn tất, không chen ngang.
            Future<?> writer = pool.submit(() -> {
                jdbc.update("UPDATE post SET visibility = 'private', version = version + 1 WHERE id = ?", p.getId());
                return null;
            });

            assertThat(awaitPgCondition(
                            "SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE pid <> " + viewPid
                                    + " AND wait_event_type = 'Lock' AND wait_event <> 'advisory' AND " + viewPid
                                    + " = ANY(pg_blocking_pids(pid)))",
                            200))
                    .isTrue();
            assertThat(writer.isDone()).isFalse();

            blocker.commit();

            assertThat(view.get(10, TimeUnit.SECONDS)).isEqualTo(RecordOutcome.COUNTED);
            writer.get(10, TimeUnit.SECONDS);
            assertThat(jdbc.queryForObject(
                            "SELECT COUNT(*) FROM recipe_view_daily WHERE recipe_id = 'race-advisory'", Integer.class))
                    .isEqualTo(1);
            assertThat(viewAnalyticsService.recordPublicView("race-advisory", "race-advisory-after"))
                    .isEqualTo(RecordOutcome.NOT_PUBLIC);
        } finally {
            pool.shutdownNow();
        }
    }

    @Test
    void waitsForInFlightPostPrivacyUpdateAndRejectsPublicView() throws Exception {
        seedCatalog();
        MemberAccount author = createVerifiedMember("race-lock@example.com", "Race Lock");
        insertApprovedRecipe("race-lock", "Món race lock", author.getId());
        Post p = postRepository.saveAndFlush(new Post(
                author.getId(),
                "Race lock",
                PostVisibility.PUBLIC,
                "race-lock",
                Instant.parse("2026-12-23T06:05:00Z")));

        CountDownLatch postLocked = new CountDownLatch(1);
        CountDownLatch viewStarted = new CountDownLatch(1);
        ExecutorService pool = Executors.newFixedThreadPool(2);
        try {
            Future<?> updateTx = pool.submit(() -> txTemplate.executeWithoutResult(status -> {
                jdbc.update("UPDATE post SET visibility = 'private', version = version + 1 WHERE id = ?", p.getId());
                postLocked.countDown();
                try {
                    assertThat(viewStarted.await(5, TimeUnit.SECONDS)).isTrue();
                    boolean waiting = false;
                    for (int n = 0; n < 200; n++) {
                        waiting = Boolean.TRUE.equals(jdbc.queryForObject(
                                "SELECT EXISTS(SELECT 1 FROM pg_locks l WHERE NOT l.granted AND pg_backend_pid() = ANY(pg_blocking_pids(l.pid)))",
                                Boolean.class));
                        if (waiting) {
                            break;
                        }
                        Thread.sleep(25);
                    }
                    assertThat(waiting).isTrue();
                } catch (InterruptedException ex) {
                    Thread.currentThread().interrupt();
                    throw new IllegalStateException(ex);
                }
            }));

            Future<RecordOutcome> viewTx = pool.submit(() -> {
                assertThat(postLocked.await(5, TimeUnit.SECONDS)).isTrue();
                viewStarted.countDown();
                return viewAnalyticsService.recordPublicView("race-lock", "race-lock-sess");
            });

            updateTx.get(10, TimeUnit.SECONDS);
            assertThat(viewTx.get(10, TimeUnit.SECONDS)).isEqualTo(RecordOutcome.NOT_PUBLIC);
            assertThat(jdbc.queryForObject(
                            "SELECT COUNT(*) FROM recipe_view_daily WHERE recipe_id = 'race-lock'", Integer.class))
                    .isZero();
            assertThat(jdbc.queryForObject(
                            "SELECT COUNT(*) FROM recipe_view_dedupe WHERE recipe_id = 'race-lock'", Integer.class))
                    .isZero();
        } finally {
            pool.shutdownNow();
        }
    }

    @Test
    void softDeletesConcurrentlyInsertedPostWhenInsertTransactionPrecedesMemberDelete() throws Exception {
        seedCatalog();
        MemberAccount alice = createVerifiedMember("race-insert-del@example.com", "Alice Race");
        String recipeId = "alice-concurrent-post-recipe";

        CountDownLatch insertHoldingLock = new CountDownLatch(1);
        CountDownLatch deleteLaunched = new CountDownLatch(1);
        ExecutorService pool = Executors.newFixedThreadPool(2);
        try {
            Future<Long> insertTx = pool.submit(() -> txTemplate.execute(status -> {
                insertApprovedRecipe(recipeId, "Món đang mở transaction", alice.getId());
                Post created = postRepository.saveAndFlush(new Post(
                        alice.getId(),
                        "Bài đăng song song với xóa tài khoản",
                        PostVisibility.PUBLIC,
                        recipeId,
                        Instant.parse("2026-12-23T06:10:00Z")));
                insertHoldingLock.countDown();
                try {
                    assertThat(deleteLaunched.await(5, TimeUnit.SECONDS)).isTrue();
                    // Chờ deleteAccount bị chặn ở khóa hàng trên member_account trước khi transaction insert commit.
                    boolean waiting = false;
                    for (int n = 0; n < 200; n++) {
                        waiting = Boolean.TRUE.equals(jdbc.queryForObject(
                                "SELECT EXISTS(SELECT 1 FROM pg_locks l WHERE NOT l.granted AND pg_backend_pid() = ANY(pg_blocking_pids(l.pid)))",
                                Boolean.class));
                        if (waiting) {
                            break;
                        }
                        Thread.sleep(25);
                    }
                    assertThat(waiting).isTrue();
                } catch (InterruptedException ex) {
                    Thread.currentThread().interrupt();
                    throw new IllegalStateException(ex);
                }
                return created.getId();
            }));

            Future<?> deleteTx = pool.submit(() -> {
                assertThat(insertHoldingLock.await(5, TimeUnit.SECONDS)).isTrue();
                deleteLaunched.countDown();
                memberAccountService.deleteAccount(
                        alice.getId(), alice.getCredentialVersion(), "safe-passphrase-12345", "198.51.100.20");
                return null;
            });

            Long insertedPostId = insertTx.get(10, TimeUnit.SECONDS);
            deleteTx.get(10, TimeUnit.SECONDS);

            assertThat(memberAccountRepository.findById(alice.getId())).isEmpty();
            Post reloaded = postRepository.findById(insertedPostId).orElseThrow();
            assertThat(reloaded.getStatus()).isEqualTo(PostStatus.DELETED);
            assertThat(reloaded.getAuthorMemberId()).isNull();
            assertThat(jdbc.queryForObject("SELECT author_member_id FROM recipe WHERE id = ?", Long.class, recipeId))
                    .isNull();

            // Công thức gắn bài vừa insert phải bị trigger chuyển deleted và không lọt ra bất kỳ đường public nào
            mvc.perform(get("/api/public/recipes/{id}", recipeId)).andExpect(status().isNotFound());
            String idsBody = mvc.perform(get("/api/public/recipes/ids"))
                    .andExpect(status().isOk())
                    .andReturn()
                    .getResponse()
                    .getContentAsString();
            assertThat(idsBody).doesNotContain(recipeId);
            String matchBody = mvc.perform(post("/api/public/recipes/match")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"q\":\"Món đang mở transaction\",\"available\":[\"beef\"]}"))
                    .andExpect(status().isOk())
                    .andReturn()
                    .getResponse()
                    .getContentAsString();
            assertThat(matchBody).doesNotContain(recipeId);
            assertThat(viewAnalyticsService.recordPublicView(recipeId, "race-insert-del-sess"))
                    .isEqualTo(RecordOutcome.NOT_PUBLIC);
        } finally {
            pool.shutdownNow();
        }
    }

    @Test
    void waitsForInFlightNonPublicTransitionsBeforeViewAcquiresRowLocksAndRejectsPublicView() throws Exception {
        seedCatalog();
        String[] updates = {
            "UPDATE post SET visibility = 'private', version = version + 1 WHERE recipe_id = 'in-flight-nonpub'",
            "UPDATE post SET visibility = 'friends', version = version + 1 WHERE recipe_id = 'in-flight-nonpub'",
            "UPDATE post SET status = 'hidden', version = version + 1 WHERE recipe_id = 'in-flight-nonpub'",
            "UPDATE post SET status = 'deleted', version = version + 1 WHERE recipe_id = 'in-flight-nonpub'",
            "UPDATE recipe SET status = 'withdrawn' WHERE id = 'in-flight-nonpub'"
        };
        for (int k = 0; k < updates.length; k++) {
            final int stepIndex = k;
            MemberAccount author =
                    createVerifiedMember("in-flight-" + stepIndex + "@example.com", "InFlight " + stepIndex);
            insertApprovedRecipe("in-flight-nonpub", "InFlight NonPub", author.getId());
            postRepository.saveAndFlush(new Post(
                    author.getId(),
                    "InFlight",
                    PostVisibility.PUBLIC,
                    "in-flight-nonpub",
                    Instant.parse("2026-12-23T06:15:00Z")));

            CountDownLatch rowLocked = new CountDownLatch(1);
            CountDownLatch viewLaunched = new CountDownLatch(1);
            ExecutorService pool = Executors.newFixedThreadPool(2);
            try {
                Future<?> writer = pool.submit(() -> txTemplate.executeWithoutResult(status -> {
                    jdbc.execute(updates[stepIndex]);
                    rowLocked.countDown();
                    try {
                        assertThat(viewLaunched.await(5, TimeUnit.SECONDS)).isTrue();
                        assertThat(awaitPgCondition(
                                        "SELECT EXISTS(SELECT 1 FROM pg_locks l WHERE NOT l.granted AND pg_backend_pid() = ANY(pg_blocking_pids(l.pid)))",
                                        200))
                                .isTrue();
                    } catch (InterruptedException ex) {
                        Thread.currentThread().interrupt();
                        throw new IllegalStateException(ex);
                    }
                }));

                Future<RecordOutcome> view = pool.submit(() -> {
                    assertThat(rowLocked.await(5, TimeUnit.SECONDS)).isTrue();
                    viewLaunched.countDown();
                    return viewAnalyticsService.recordPublicView(
                            "in-flight-nonpub", "in-flight-sess-" + stepIndex);
                });

                writer.get(10, TimeUnit.SECONDS);
                assertThat(view.get(10, TimeUnit.SECONDS)).isEqualTo(RecordOutcome.NOT_PUBLIC);
                assertThat(jdbc.queryForObject(
                                "SELECT COUNT(*) FROM recipe_view_daily WHERE recipe_id = 'in-flight-nonpub'",
                                Integer.class))
                        .isZero();
                assertThat(jdbc.queryForObject(
                                "SELECT COUNT(*) FROM recipe_view_dedupe WHERE recipe_id = 'in-flight-nonpub'",
                                Integer.class))
                        .isZero();
            } finally {
                pool.shutdownNow();
            }
            cleanAllTables();
            seedCatalog();
        }
    }

    @Test
    void serializesWriterBehindInFlightViewPausedBeforeDedupeInsertAcrossAllNonPublicTransitions()
            throws Exception {
        seedCatalog();
        String[] changes = {
            "UPDATE post SET visibility = 'private', version = version + 1 WHERE recipe_id = 'snap'",
            "UPDATE post SET visibility = 'friends', version = version + 1 WHERE recipe_id = 'snap'",
            "UPDATE post SET status = 'hidden', version = version + 1 WHERE recipe_id = 'snap'",
            "UPDATE post SET status = 'deleted', version = version + 1 WHERE recipe_id = 'snap'",
            "UPDATE recipe SET status = 'withdrawn' WHERE id = 'snap'",
            "DELETE_ACCOUNT"
        };
        for (int k = 0; k < changes.length; k++) {
            final int stepIndex = k;
            MemberAccount author = createVerifiedMember("snap" + stepIndex + "@example.com", "Snapshot " + stepIndex);
            insertApprovedRecipe("snap", "Snapshot", author.getId());
            postRepository.saveAndFlush(new Post(
                    author.getId(),
                    "Snapshot",
                    PostVisibility.PUBLIC,
                    "snap",
                    Instant.parse("2026-12-23T06:18:00Z")));

            jdbc.execute(
                    """
                    CREATE OR REPLACE FUNCTION test_pause_dedupe_insert() RETURNS trigger AS $$
                    BEGIN
                        PERFORM pg_advisory_xact_lock(777123);
                        RETURN NEW;
                    END
                    $$ LANGUAGE plpgsql
                    """);
            jdbc.execute(
                    """
                    CREATE TRIGGER trg_test_pause_dedupe_insert
                    BEFORE INSERT ON recipe_view_dedupe
                    FOR EACH ROW EXECUTE FUNCTION test_pause_dedupe_insert()
                    """);

            ExecutorService pool = Executors.newFixedThreadPool(3);
            try (Connection barrier = dataSource.getConnection()) {
                barrier.setAutoCommit(false);
                try (PreparedStatement ps = barrier.prepareStatement("SELECT pg_advisory_xact_lock(777123)")) {
                    ps.execute();
                }

                Future<RecordOutcome> view = pool.submit(
                        () -> viewAnalyticsService.recordPublicView("snap", "snap-sess-" + stepIndex));

                assertThat(awaitPgCondition(
                                "SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE wait_event = 'advisory' AND query LIKE '%INSERT INTO recipe_view_dedupe%')",
                                200))
                        .isTrue();
                Integer viewPid = jdbc.queryForObject(
                        "SELECT pid FROM pg_stat_activity WHERE wait_event = 'advisory' AND query LIKE '%INSERT INTO recipe_view_dedupe%' LIMIT 1",
                        Integer.class);
                assertThat(viewPid).isNotNull();

                assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM recipe_view_dedupe", Long.class)).isZero();
                assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM recipe_view_daily", Long.class)).isZero();

                // Khi view đang dừng trước khi insert dedupe, writer đổi non-public/xóa tài khoản PHẢI chờ khóa hàng của view.
                Future<?> writer = pool.submit(() -> {
                    if ("DELETE_ACCOUNT".equals(changes[stepIndex])) {
                        memberAccountService.deleteAccount(
                                author.getId(),
                                author.getCredentialVersion(),
                                "safe-passphrase-12345",
                                "198.51.100.99");
                    } else {
                        jdbc.execute(changes[stepIndex]);
                    }
                    return null;
                });

                assertThat(awaitPgCondition(
                                "SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE pid <> " + viewPid
                                        + " AND wait_event_type = 'Lock' AND wait_event <> 'advisory' AND " + viewPid
                                        + " = ANY(pg_blocking_pids(pid)))",
                                300))
                        .isTrue();
                assertThat(writer.isDone()).isFalse();
                assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM recipe_view_daily", Long.class)).isZero();

                Future<Integer> cleanup = pool.submit(() -> viewAnalyticsService.purgeExpiredDedupeEntries());
                barrier.commit();

                assertThat(view.get(10, TimeUnit.SECONDS)).isEqualTo(RecordOutcome.COUNTED);
                writer.get(10, TimeUnit.SECONDS);
                cleanup.get(10, TimeUnit.SECONDS);

                assertThat(jdbc.queryForObject(
                                "SELECT COALESCE(SUM(views), 0) FROM recipe_view_daily WHERE recipe_id = 'snap'",
                                Long.class))
                        .isEqualTo(1L);
                assertThat(jdbc.queryForObject(
                                "SELECT COUNT(*) FROM recipe_view_dedupe WHERE recipe_id = 'snap'", Long.class))
                        .isEqualTo(1L);
                assertThat(viewAnalyticsService.recordPublicView("snap", "snap-after-" + stepIndex))
                        .isEqualTo(RecordOutcome.NOT_PUBLIC);
                assertThat(jdbc.queryForObject(
                                "SELECT COALESCE(SUM(views), 0) FROM recipe_view_daily WHERE recipe_id = 'snap'",
                                Long.class))
                        .isEqualTo(1L);
            } finally {
                pool.shutdownNow();
                jdbc.execute("DROP TRIGGER IF EXISTS trg_test_pause_dedupe_insert ON recipe_view_dedupe");
                jdbc.execute("DROP FUNCTION IF EXISTS test_pause_dedupe_insert()");
            }
            cleanAllTables();
            seedCatalog();
        }
    }

    @Test
    void doesNotDeadlockBetweenDeleteAccountAndPublicViewInBothDirections() throws Exception {
        seedCatalog();

        // Chiều 1: deleteAccount giữ khóa post trong trigger trước khi FK SET NULL chạy trên recipe;
        // recordPublicView chạy đồng thời phải không 40P01, deleteAccount thành công và view trả NOT_PUBLIC.
        MemberAccount author1 = createVerifiedMember("del-race-1@example.com", "Delete Race 1");
        insertApprovedRecipe("del-race-1", "Delete Race 1", author1.getId());
        postRepository.saveAndFlush(new Post(
                author1.getId(),
                "Delete Race 1",
                PostVisibility.PUBLIC,
                "del-race-1",
                Instant.parse("2026-12-23T06:20:00Z")));

        String originalFn = jdbc.queryForObject(
                "SELECT pg_get_functiondef('fn_soft_delete_member_posts'::regproc)", String.class);
        ExecutorService pool = Executors.newFixedThreadPool(3);
        try {
            try {
                jdbc.execute(originalFn.replace("RETURN OLD;", "PERFORM pg_sleep(1.5); RETURN OLD;"));

                Future<?> deletion = pool.submit(() -> {
                    memberAccountService.deleteAccount(
                            author1.getId(),
                            author1.getCredentialVersion(),
                            "safe-passphrase-12345",
                            "198.51.100.31");
                    return null;
                });

                assertThat(awaitPgCondition(
                                "SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE wait_event = 'PgSleep')", 300))
                        .isTrue();

                Future<RecordOutcome> view1 =
                        pool.submit(() -> viewAnalyticsService.recordPublicView("del-race-1", "del-race-1-sess"));

                deletion.get(10, TimeUnit.SECONDS);
                assertThat(view1.get(10, TimeUnit.SECONDS)).isEqualTo(RecordOutcome.NOT_PUBLIC);
                assertThat(memberAccountRepository.findById(author1.getId())).isEmpty();
                assertThat(jdbc.queryForObject(
                                "SELECT COUNT(*) FROM recipe_view_daily WHERE recipe_id = 'del-race-1'",
                                Integer.class))
                        .isZero();
            } finally {
                jdbc.execute(originalFn);
            }

            // Chiều 2: view giữ post FOR SHARE và chờ recipe FOR SHARE trong khi deleteAccount bắt đầu và chờ post;
            // vì cùng thứ tự post -> recipe nên không có deadlock 40P01, cả hai đều hoàn tất sạch.
            MemberAccount author2 = createVerifiedMember("del-race-2@example.com", "Delete Race 2");
            insertApprovedRecipe("del-race-2", "Delete Race 2", author2.getId());
            postRepository.saveAndFlush(new Post(
                    author2.getId(),
                    "Delete Race 2",
                    PostVisibility.PUBLIC,
                    "del-race-2",
                    Instant.parse("2026-12-23T06:25:00Z")));

            try (Connection recipeBlocker = dataSource.getConnection()) {
                recipeBlocker.setAutoCommit(false);
                try (PreparedStatement ps =
                        recipeBlocker.prepareStatement("UPDATE recipe SET title = title WHERE id = ?")) {
                    ps.setString(1, "del-race-2");
                    ps.executeUpdate();
                }

                Future<RecordOutcome> view2 =
                        pool.submit(() -> viewAnalyticsService.recordPublicView("del-race-2", "del-race-2-sess"));

                assertThat(awaitPgCondition(
                                "SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND query LIKE '%FROM recipe r%FOR SHARE%')",
                                200))
                        .isTrue();

                Future<?> deletion2 = pool.submit(() -> {
                    memberAccountService.deleteAccount(
                            author2.getId(),
                            author2.getCredentialVersion(),
                            "safe-passphrase-12345",
                            "198.51.100.32");
                    return null;
                });

                assertThat(awaitPgCondition(
                                "SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND LOWER(query) LIKE '%delete from member_account%')",
                                200))
                        .isTrue();

                recipeBlocker.commit();

                assertThat(view2.get(10, TimeUnit.SECONDS)).isEqualTo(RecordOutcome.COUNTED);
                deletion2.get(10, TimeUnit.SECONDS);
                assertThat(memberAccountRepository.findById(author2.getId())).isEmpty();
                Post deletedPost2 = postRepository.findByRecipeId("del-race-2").orElseThrow();
                assertThat(deletedPost2.getStatus()).isEqualTo(PostStatus.DELETED);
                assertThat(deletedPost2.getAuthorMemberId()).isNull();
            }
        } finally {
            pool.shutdownNow();
        }
    }

    @Test
    void doesNotDeadlockAndAvoidsHeadOfLineBlockingWhenWriterHoldsPostAndUpdatesRecipe() throws Exception {
        seedCatalog();
        MemberAccount author = createVerifiedMember("hol-writer@example.com", "HOL Writer");
        insertApprovedRecipe("hol-slow", "HOL Slow", author.getId());
        insertApprovedRecipe("hol-fast-admin", "HOL Fast Admin", null);
        insertApprovedRecipe("hol-fast-member", "HOL Fast Member", author.getId());
        postRepository.saveAndFlush(new Post(
                author.getId(),
                "Slow post",
                PostVisibility.PUBLIC,
                "hol-slow",
                Instant.parse("2026-12-23T06:30:00Z")));
        postRepository.saveAndFlush(new Post(
                author.getId(),
                "Fast member post",
                PostVisibility.PUBLIC,
                "hol-fast-member",
                Instant.parse("2026-12-23T06:31:00Z")));

        ExecutorService pool = Executors.newFixedThreadPool(3);
        try (Connection writer = dataSource.getConnection()) {
            // 1. Writer giữ khóa trên post A (sửa body); view A chờ ở post FOR SHARE nhưng KHÔNG giữ advisory lock,
            //    nên view recipe B (cả admin lẫn post khác) hoàn tất ngay mà không bị head-of-line blocking (QA-03).
            writer.setAutoCommit(false);
            try (PreparedStatement ps =
                    writer.prepareStatement("UPDATE post SET body = 'Đang sửa body' WHERE recipe_id = 'hol-slow'")) {
                ps.executeUpdate();
            }

            Future<RecordOutcome> slowView =
                    pool.submit(() -> viewAnalyticsService.recordPublicView("hol-slow", "hol-slow-sess"));

            assertThat(awaitPgCondition(
                            "SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND query LIKE '%FROM post p%FOR SHARE%')",
                            200))
                    .isTrue();

            Future<RecordOutcome> fastAdminView = pool.submit(
                    () -> viewAnalyticsService.recordPublicView("hol-fast-admin", "hol-fast-admin-sess"));
            Future<RecordOutcome> fastMemberView = pool.submit(
                    () -> viewAnalyticsService.recordPublicView("hol-fast-member", "hol-fast-member-sess"));

            // Cả hai view độc lập phải xong ngay TRƯỚC khi writer commit.
            assertThat(fastAdminView.get(5, TimeUnit.SECONDS)).isEqualTo(RecordOutcome.COUNTED);
            assertThat(fastMemberView.get(5, TimeUnit.SECONDS)).isEqualTo(RecordOutcome.COUNTED);
            assertThat(slowView.isDone()).isFalse();

            // 2. Writer giữ post -> sau đó cập nhật recipe (withdrawn) theo đúng thứ tự post -> recipe:
            //    không có deadlock 40P01 và slowView kết thúc với NOT_PUBLIC sau commit (QA-02).
            try (PreparedStatement ps =
                    writer.prepareStatement("UPDATE recipe SET status = 'withdrawn' WHERE id = 'hol-slow'")) {
                ps.executeUpdate();
            }
            writer.commit();

            assertThat(slowView.get(10, TimeUnit.SECONDS)).isEqualTo(RecordOutcome.NOT_PUBLIC);
            assertThat(jdbc.queryForObject(
                            "SELECT COUNT(*) FROM recipe_view_daily WHERE recipe_id = 'hol-slow'", Integer.class))
                    .isZero();

            // 3. Chiều ngược lại giữa sửa post và view: view giữ post FOR SHARE trong khi chờ recipe FOR SHARE,
            //    còn writer sửa post phải chờ view mà không tạo deadlock 40P01.
            insertApprovedRecipe("hol-rev", "HOL Reverse", author.getId());
            Post revPost = postRepository.saveAndFlush(new Post(
                    author.getId(),
                    "Reverse post",
                    PostVisibility.PUBLIC,
                    "hol-rev",
                    Instant.parse("2026-12-23T06:32:00Z")));

            try (Connection recipeLock = dataSource.getConnection()) {
                recipeLock.setAutoCommit(false);
                try (PreparedStatement ps =
                        recipeLock.prepareStatement("UPDATE recipe SET title = title WHERE id = 'hol-rev'")) {
                    ps.executeUpdate();
                }

                Future<RecordOutcome> revView =
                        pool.submit(() -> viewAnalyticsService.recordPublicView("hol-rev", "hol-rev-sess"));

                assertThat(awaitPgCondition(
                                "SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND query LIKE '%FROM recipe r%FOR SHARE%')",
                                200))
                        .isTrue();
                Integer revViewPid = jdbc.queryForObject(
                        "SELECT pid FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND query LIKE '%FROM recipe r%FOR SHARE%' LIMIT 1",
                        Integer.class);
                assertThat(revViewPid).isNotNull();

                Future<?> postWriter = pool.submit(() -> {
                    jdbc.update(
                            "UPDATE post SET visibility = 'private', version = version + 1 WHERE id = ?",
                            revPost.getId());
                    return null;
                });

                assertThat(awaitPgCondition(
                                "SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE pid <> " + revViewPid
                                        + " AND wait_event_type = 'Lock' AND wait_event <> 'advisory' AND " + revViewPid
                                        + " = ANY(pg_blocking_pids(pid)))",
                                200))
                        .isTrue();

                recipeLock.commit();

                assertThat(revView.get(10, TimeUnit.SECONDS)).isEqualTo(RecordOutcome.COUNTED);
                postWriter.get(10, TimeUnit.SECONDS);
                assertThat(viewAnalyticsService.recordPublicView("hol-rev", "hol-rev-after"))
                        .isEqualTo(RecordOutcome.NOT_PUBLIC);
            }
        } finally {
            pool.shutdownNow();
        }
    }

    @Test
    void enforcesSameAuthorForeignKeyBetweenPostAndRecipeAndWorksWithAccountDeletion() {
        seedCatalog();
        MemberAccount alice = createVerifiedMember("fk-alice@example.com", "Alice FK");
        MemberAccount bob = createVerifiedMember("fk-bob@example.com", "Bob FK");
        Instant now = Instant.parse("2026-12-23T06:40:00Z");

        String adminRecipeId = "fk-admin-recipe";
        String aliceRecipeId = "fk-alice-recipe";
        String aliceUnattachedRecipeId = "fk-alice-unattached";
        insertApprovedRecipe(adminRecipeId, "Món admin", null);
        insertApprovedRecipe(aliceRecipeId, "Món Alice", alice.getId());
        insertApprovedRecipe(aliceUnattachedRecipeId, "Món Alice chưa gắn", alice.getId());

        // 1. Recipe admin (author_member_id IS NULL) không gắn được vào post
        assertThatThrownBy(() -> postRepository.saveAndFlush(
                        new Post(alice.getId(), "Gắn nhầm món admin", PostVisibility.PRIVATE, adminRecipeId, now)))
                .isInstanceOf(DataIntegrityViolationException.class);

        // 2. Post của Bob không gắn được vào recipe của Alice (khác author_member_id)
        assertThatThrownBy(() -> postRepository.saveAndFlush(
                        new Post(bob.getId(), "Gắn nhầm món Alice", PostVisibility.PRIVATE, aliceRecipeId, now)))
                .isInstanceOf(DataIntegrityViolationException.class);

        // 3. Post hợp lệ của Alice gắn vào recipe của Alice
        Post alicePost = postRepository.saveAndFlush(
                new Post(alice.getId(), "Bài hợp lệ", PostVisibility.PUBLIC, aliceRecipeId, now));

        // 4. Không thể sửa recipe_id sang món admin hoặc đổi author_member_id lệch giữa post và recipe
        assertThatThrownBy(() -> jdbc.update(
                        "UPDATE post SET recipe_id = ? WHERE id = ?", adminRecipeId, alicePost.getId()))
                .isInstanceOf(DataIntegrityViolationException.class);
        assertThatThrownBy(() -> jdbc.update(
                        "UPDATE post SET author_member_id = ? WHERE id = ?", bob.getId(), alicePost.getId()))
                .isInstanceOf(DataIntegrityViolationException.class);
        assertThatThrownBy(() -> jdbc.update(
                        "UPDATE recipe SET author_member_id = NULL WHERE id = ?", aliceRecipeId))
                .isInstanceOf(DataIntegrityViolationException.class);
        assertThatThrownBy(() -> jdbc.update(
                        "UPDATE recipe SET author_member_id = ? WHERE id = ?", bob.getId(), aliceRecipeId))
                .isInstanceOf(DataIntegrityViolationException.class);

        // 5. Xóa tài khoản Alice: trigger BEFORE DELETE đặt post.status = 'deleted' và author_member_id = NULL trước,
        //    sau đó FK ON DELETE SET NULL đặt recipe.author_member_id = NULL sạch sẽ không đụng composite FK.
        memberAccountService.deleteAccount(
                alice.getId(), alice.getCredentialVersion(), "safe-passphrase-12345", "198.51.100.40");

        Post reloaded = postRepository.findById(alicePost.getId()).orElseThrow();
        assertThat(reloaded.getStatus()).isEqualTo(PostStatus.DELETED);
        assertThat(reloaded.getAuthorMemberId()).isNull();
        assertThat(jdbc.queryForObject(
                        "SELECT author_member_id FROM recipe WHERE id = ?", Long.class, aliceRecipeId))
                .isNull();
        assertThat(jdbc.queryForObject(
                        "SELECT author_member_id FROM recipe WHERE id = ?", Long.class, aliceUnattachedRecipeId))
                .isNull();
    }

    private boolean awaitPgCondition(String sql, int maxAttempts) throws InterruptedException {
        for (int n = 0; n < maxAttempts; n++) {
            if (Boolean.TRUE.equals(jdbc.queryForObject(sql, Boolean.class))) {
                return true;
            }
            Thread.sleep(25);
        }
        return false;
    }
}
