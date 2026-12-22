package com.whattocook.member;

import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.doNothing;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.whattocook.audit.AuditService;
import com.whattocook.member.MemberExceptions.MemberServiceUnavailableException;
import jakarta.persistence.EntityManager;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import org.junit.jupiter.api.Test;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.mock.env.MockEnvironment;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionStatus;
import org.springframework.transaction.support.SimpleTransactionStatus;

class MemberAccountServiceDbFailureTest {

    @Test
    void returns503UniformlyOnDatabaseFailuresAndNeverFakesSuccessOnMutations() {
        MemberAccountRepository accountRepo = mock(MemberAccountRepository.class);
        MemberActionTokenRepository tokenRepo = mock(MemberActionTokenRepository.class);
        MemberRateLimitService rateLimitService = mock(MemberRateLimitService.class);
        MemberBreachPasswordChecker breachChecker = mock(MemberBreachPasswordChecker.class);
        MemberMailService mailService = mock(MemberMailService.class);
        AuditService auditService = mock(AuditService.class);
        PasswordEncoder passwordEncoder = mock(PasswordEncoder.class);
        EntityManager entityManager = mock(EntityManager.class);
        PlatformTransactionManager txManager = mock(PlatformTransactionManager.class);

        when(passwordEncoder.encode(anyString())).thenReturn("{bcrypt}fake-hash");
        when(txManager.getTransaction(any())).thenReturn(new SimpleTransactionStatus());
        doNothing().when(txManager).commit(any(TransactionStatus.class));
        when(rateLimitService.subjectKey(any(), anyString())).thenReturn("key");
        when(entityManager.createNativeQuery(anyString()))
                .thenThrow(new DataAccessResourceFailureException("DB down"));
        when(accountRepo.deleteExpiredPendingBefore(any()))
                .thenThrow(new DataAccessResourceFailureException("DB down"));
        when(accountRepo.findByEmailCanonicalForUpdate(anyString()))
                .thenThrow(new DataAccessResourceFailureException("DB down"));
        when(tokenRepo.findUsableMemberIdByTokenHash(anyString(), any(), any()))
                .thenThrow(new DataAccessResourceFailureException("DB down"));
        when(tokenRepo.findByTokenHashForUpdate(anyString()))
                .thenThrow(new DataAccessResourceFailureException("DB down"));
        when(accountRepo.findById(any()))
                .thenThrow(new DataAccessResourceFailureException("DB down"));

        MemberAccountService service = new MemberAccountService(
                accountRepo,
                tokenRepo,
                rateLimitService,
                breachChecker,
                mailService,
                auditService,
                passwordEncoder,
                entityManager,
                new ObjectMapper(),
                new MockEnvironment(),
                Clock.fixed(Instant.parse("2026-12-21T12:00:00Z"), ZoneOffset.UTC),
                txManager,
                15,
                Duration.ofHours(24),
                Duration.ofMinutes(30),
                Duration.ofDays(7));

        assertThatThrownBy(() -> service.register("a@example.com", "User A", "vi", "198.51.100.1"))
                .isInstanceOf(MemberServiceUnavailableException.class);
        assertThatThrownBy(() -> service.resendVerification("a@example.com", "vi", "198.51.100.1"))
                .isInstanceOf(MemberServiceUnavailableException.class);
        assertThatThrownBy(() -> service.forgotPassword("a@example.com", "vi", "198.51.100.1"))
                .isInstanceOf(MemberServiceUnavailableException.class);
        assertThatThrownBy(() -> service.confirmVerification("valid_token_1234567890", "safe-passphrase-12345"))
                .isInstanceOf(MemberServiceUnavailableException.class);
        assertThatThrownBy(() -> service.resetPassword("valid_token_1234567890", "safe-passphrase-12345"))
                .isInstanceOf(MemberServiceUnavailableException.class);
        assertThatThrownBy(() -> service.deleteAccount(1L, 0L, "safe-passphrase-12345", "198.51.100.1"))
                .isInstanceOf(MemberServiceUnavailableException.class);

        verifyNoInteractions(mailService);
    }
}
