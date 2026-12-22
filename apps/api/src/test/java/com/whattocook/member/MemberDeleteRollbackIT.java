package com.whattocook.member;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.verifyNoInteractions;

import com.whattocook.AbstractPostgresIT;
import com.whattocook.audit.AuditService;
import com.whattocook.member.MemberRateLimitEvent.BucketType;
import jakarta.persistence.EntityManager;
import java.time.Instant;
import java.util.concurrent.atomic.AtomicBoolean;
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

        @Bean
        @Primary
        AuditService controllableAuditService(EntityManager entityManager) {
            return new AuditService(entityManager) {
                @Override
                public void record(String actor, String action, String targetType, String targetId, String detail) {
                    if (FAIL_NEXT_AUDIT.get()) {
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
    @Autowired PasswordEncoder passwordEncoder;
    @Autowired JdbcTemplate jdbc;

    @MockitoBean JavaMailSender javaMailSender;

    @BeforeEach
    void clean() {
        FailingAuditConfig.FAIL_NEXT_AUDIT.set(false);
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

        FailingAuditConfig.FAIL_NEXT_AUDIT.set(true);

        assertThatThrownBy(() -> memberAccountService.deleteAccount(
                        account.getId(),
                        account.getCredentialVersion(),
                        "rollback-password-12345",
                        "198.51.100.90"))
                .isInstanceOf(MemberExceptions.MemberServiceUnavailableException.class);

        // Giao dịch rollback hoàn toàn: tài khoản và counter vẫn còn nguyên, không gửi thư báo xóa!
        assertThat(accountRepository.findById(account.getId())).isPresent();
        Integer counterCount = jdbc.queryForObject(
                "SELECT COUNT(*) FROM member_rate_limit_event WHERE bucket_type = 'mail_email' AND subject_key = ?",
                Integer.class,
                mailEmailKey);
        assertThat(counterCount).isEqualTo(1);
        verifyNoInteractions(javaMailSender);
    }
}
