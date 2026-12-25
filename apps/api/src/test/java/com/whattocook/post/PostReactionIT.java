package com.whattocook.post;

import com.whattocook.AbstractPostgresIT;
import com.whattocook.member.*;
import java.time.Instant;
import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.ErrorResponseException;
import static org.assertj.core.api.Assertions.*;

class PostReactionIT extends AbstractPostgresIT {
    @Autowired PostReactionService service;
    @Autowired PostRepository posts;
    @Autowired MemberAccountRepository members;
    @Autowired JdbcTemplate jdbc;
    @Autowired org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate namedJdbc;
    @Autowired MemberFollowRepository follows;
    long member;
    long post;
    @BeforeEach void setup() {
        jdbc.execute("TRUNCATE member_account, post RESTART IDENTITY CASCADE");
        MemberAccount account = new MemberAccount("reaction@example.test", "Reactor", "vi", Instant.now());
        account.activateWithPassword("test-only-hash", Instant.now());
        member = members.saveAndFlush(account).getId();
        post = posts.saveAndFlush(new Post(member, "Meal", PostVisibility.PUBLIC, null, Instant.now())).getId();
    }
    @Test void upsertsChangesDeletesAndCascades() {
        assertThat(service.put(post,member,Map.of("kind","like")).total()).isEqualTo(1);
        assertThat(service.put(post,member,Map.of("kind","like")).total()).isEqualTo(1);
        var summary = service.put(post,member,Map.of("kind","yum"));
        assertThat(summary.mine()).isEqualTo("yum");
        assertThat(summary.counts()).containsEntry("like",0L).containsEntry("yum",1L);
        assertThat(service.get(post,null).mine()).isNull();
        service.delete(post,member);
        service.delete(post,member);
        assertThat(service.get(post,member).total()).isZero();
        service.put(post,member,Map.of("kind","wow"));
        jdbc.update("DELETE FROM member_account WHERE id=?",member);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM post_reaction",Long.class)).isZero();
    }
    @Test void rejectsInvalidAndHiddenPosts() {
        assertThatThrownBy(() -> service.put(post,member,Map.of("kind","bad")))
            .isInstanceOfSatisfying(ErrorResponseException.class,e -> assertThat(e.getStatusCode().value()).isEqualTo(400));
        for (String status : List.of("hidden","deleted")) {
            jdbc.update("UPDATE post SET status=? WHERE id=?",status,post);
            assertThatThrownBy(() -> service.put(post,member,Map.of("kind","like")))
                .isInstanceOfSatisfying(ErrorResponseException.class,e -> assertThat(e.getStatusCode().value()).isEqualTo(404));
        }
    }
    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.ValueSource(strings = {"love", "wow"})
    void simultaneousSameOrDifferentKindsKeepOneRow(String secondKind) throws Exception {
        try (ExecutorService pool = Executors.newFixedThreadPool(2)) {
            var start = new CountDownLatch(1);
            Future<?> a = pool.submit(() -> { await(start); service.put(post,member,Map.of("kind","love")); });
            Future<?> b = pool.submit(() -> { await(start); service.put(post,member,Map.of("kind",secondKind)); });
            start.countDown(); a.get(10,TimeUnit.SECONDS); b.get(10,TimeUnit.SECONDS);
        }
        assertThat(service.get(post,member).total()).isEqualTo(1);
    }
    @Test void invalidRequestsDoNotSpendRateLimit() {
        var limited = new PostReactionService(posts, follows, namedJdbc, java.time.Clock.systemUTC(), 1);
        assertThatThrownBy(() -> limited.put(post,member,Map.of("kind","invalid"))).isInstanceOf(ErrorResponseException.class);
        // Direct service instance needs the same transaction as production for the post lock.
        new org.springframework.transaction.support.TransactionTemplate(transactionManager).execute(status -> {
            limited.put(post,member,Map.of("kind","like"));
            assertThatThrownBy(() -> limited.put(post,member,Map.of("kind","yum")))
                .isInstanceOfSatisfying(ErrorResponseException.class,e -> {
                    assertThat(e.getStatusCode().value()).isEqualTo(429);
                    assertThat(e.getHeaders().getFirst("Retry-After")).isNotBlank();
                });
            return null;
        });
    }
    @Autowired org.springframework.transaction.PlatformTransactionManager transactionManager;

    @Test void deletionBeforeWaitingWriterReturns404() throws Exception {
        try (ExecutorService pool = Executors.newSingleThreadExecutor()) {
            Future<?> writer = new org.springframework.transaction.support.TransactionTemplate(transactionManager).execute(status -> {
                Post locked = posts.findByIdForUpdate(post).orElseThrow();
                Future<?> waiting = pool.submit(() -> service.put(post,member,Map.of("kind","love")));
                locked.markDeleted(Instant.now());
                posts.saveAndFlush(locked);
                return waiting;
            });
            assertThatThrownBy(() -> writer.get(10, TimeUnit.SECONDS)).hasCauseInstanceOf(ErrorResponseException.class)
                .satisfies(e -> assertThat(((ErrorResponseException)e.getCause()).getStatusCode().value()).isEqualTo(404));
        }
    }

    private static void await(CountDownLatch start) {
        try { start.await(); } catch (InterruptedException e) { Thread.currentThread().interrupt(); throw new IllegalStateException(e); }
    }
}
