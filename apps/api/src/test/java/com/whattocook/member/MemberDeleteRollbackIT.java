package com.whattocook.member;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.verifyNoInteractions;

import com.whattocook.AbstractPostgresIT;
import com.whattocook.audit.AuditService;
import com.whattocook.member.MemberRateLimitEvent.BucketType;
import com.whattocook.post.Post;
import com.whattocook.post.PostRepository;
import com.whattocook.post.PostStatus;
import com.whattocook.post.PostVisibility;
import jakarta.persistence.EntityManager;
import jakarta.persistence.FlushModeType;
import java.time.Instant;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.context.annotation.Primary;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.context.bean.override.mockito.MockitoBean;

@Import(MemberDeleteRollbackIT.FailingAuditConfig.class)
class MemberDeleteRollbackIT extends AbstractPostgresIT {

    @TestConfiguration
    static class FailingAuditConfig {
        static final AtomicBoolean FAIL_NEXT_AUDIT = new AtomicBoolean(false);
        static final AtomicInteger AUDIT_INVOCATIONS = new AtomicInteger(0);
        static final AtomicLong WATCHED_POST_ID = new AtomicLong(-1L);
        static final AtomicReference<String> IN_TX_POST_STATUS = new AtomicReference<>();
        static final AtomicBoolean IN_TX_POST_AUTHOR_NULL = new AtomicBoolean(false);

        static void reset(long watchedPostId) {
            FAIL_NEXT_AUDIT.set(false);
            AUDIT_INVOCATIONS.set(0);
            WATCHED_POST_ID.set(watchedPostId);
            IN_TX_POST_STATUS.set(null);
            IN_TX_POST_AUTHOR_NULL.set(false);
        }

        @Bean
        @Primary
        AuditService controllableAuditService(EntityManager entityManager) {
            return new AuditService(entityManager) {
                @Override
                public void record(String actor, String action, String targetType, String targetId, String detail) {
                    if (FAIL_NEXT_AUDIT.get()) {
                        AUDIT_INVOCATIONS.incrementAndGet();
                        long postId = WATCHED_POST_ID.get();
                        if (postId > 0) {
                            Object[] row = (Object[]) entityManager
                                    .createNativeQuery(
                                            "SELECT status, author_member_id IS NULL FROM post WHERE id = ?1")
                                    .setParameter(1, postId)
                                    .setFlushMode(FlushModeType.COMMIT)
                                    .getSingleResult();
                            IN_TX_POST_STATUS.set((String) row[0]);
                            IN_TX_POST_AUTHOR_NULL.set(Boolean.TRUE.equals(row[1]));
                        }
                        throw new DataAccessResourceFailureException("Simulated audit DB failure");
                    }
                    super.record(actor, action, targetType, targetId, detail);
                }
            };
        }
    }

    @Autowired MemberAccountService memberAccountService;
    @Autowired MemberAccountRepository accountRepository;
    @Autowired MemberRateLimitService rateLimitService;
    @Autowired PostRepository postRepository;
    @Autowired PasswordEncoder passwordEncoder;
    @Autowired JdbcTemplate jdbc;

    @MockitoBean JavaMailSender javaMailSender;

    @BeforeEach
    @AfterEach
    void clean() {
        FailingAuditConfig.reset(-1L);
        jdbc.update("DELETE FROM post");
        jdbc.update("DELETE FROM member_action_token");
        jdbc.update("DELETE FROM member_rate_limit_event");
        jdbc.update("DELETE FROM member_account");
        jdbc.update("DELETE FROM audit_log WHERE actor = 'member'");
    }

    @Test
    void rollsBackAccountAndCountersAndNeverSendsEmailWhenAuditWriteFailsDuringDelete() {
        Instant now = Instant.now();
        MemberAccount account = new MemberAccount("rollback@example.com", "Rollback User", "vi", now);
        account.activateWithPassword(passwordEncoder.encode("rollback-password-12345"), now);
        accountRepository.saveAndFlush(account);

        rateLimitService.reserveMailQuota("rollback@example.com", "198.51.100.90");
        String mailEmailKey = rateLimitService.subjectKey(BucketType.mail_email, "rollback@example.com");
        Post post = postRepository.saveAndFlush(
                new Post(account.getId(), "Bài cần rollback", PostVisibility.PUBLIC, null, now));

        FailingAuditConfig.reset(post.getId());
        FailingAuditConfig.FAIL_NEXT_AUDIT.set(true);

        assertThatThrownBy(() -> memberAccountService.deleteAccount(
                        account.getId(),
                        account.getCredentialVersion(),
                        "rollback-password-12345",
                        "198.51.100.90"))
                .isInstanceOf(MemberExceptions.MemberServiceUnavailableException.class);

        // Phải đi tới đúng điểm audit lỗi (không phải lỗi CHECK/FK trước audit khi thiếu trigger)
        // và đã chứng kiến trigger chuyển bài sang deleted + author_member_id NULL trong transaction trước rollback.
        assertThat(FailingAuditConfig.AUDIT_INVOCATIONS.get()).isEqualTo(1);
        assertThat(FailingAuditConfig.IN_TX_POST_STATUS.get()).isEqualTo("deleted");
        assertThat(FailingAuditConfig.IN_TX_POST_AUTHOR_NULL.get()).isTrue();

        // Giao dịch rollback hoàn toàn: tài khoản, bài đăng (trigger DB) và counter vẫn còn nguyên, không gửi thư báo xóa!
        assertThat(accountRepository.findById(account.getId())).isPresent();
        Post reloadedPost = postRepository.findById(post.getId()).orElseThrow();
        assertThat(reloadedPost.getStatus()).isEqualTo(PostStatus.PUBLISHED);
        assertThat(reloadedPost.getAuthorMemberId()).isEqualTo(account.getId());
        Integer counterCount = jdbc.queryForObject(
                "SELECT COUNT(*) FROM member_rate_limit_event WHERE bucket_type = 'mail_email' AND subject_key = ?",
                Integer.class,
                mailEmailKey);
        assertThat(counterCount).isEqualTo(1);
        verifyNoInteractions(javaMailSender);
    }
}
