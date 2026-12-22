package com.whattocook.member;

import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import jakarta.persistence.EntityManager;
import java.time.Clock;
import java.time.Duration;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import org.springframework.mock.env.MockEnvironment;

class MemberRateLimitServiceProdCheckTest {

    @Test
    void failsFastInProdWhenHmacSecretIsDefaultShortOrBlank() {
        MockEnvironment prodEnv = new MockEnvironment();
        prodEnv.setActiveProfiles("prod");

        assertThatThrownBy(() -> createService(prodEnv, ""))
                .isInstanceOf(IllegalStateException.class);

        MemberRateLimitService defaultProd =
                createService(prodEnv, "local-dev-member-counter-hmac-secret-do-not-use-in-prod");
        assertThatThrownBy(defaultProd::validateProdConfiguration).isInstanceOf(IllegalStateException.class);

        MemberRateLimitService shortProd = createService(prodEnv, "too-short-secret");
        assertThatThrownBy(shortProd::validateProdConfiguration).isInstanceOf(IllegalStateException.class);

        MemberRateLimitService validProd =
                createService(prodEnv, "real-prod-random-hmac-secret-at-least-32-chars");
        assertThatCode(validProd::validateProdConfiguration).doesNotThrowAnyException();
    }

    private static MemberRateLimitService createService(MockEnvironment env, String secret) {
        return new MemberRateLimitService(
                Mockito.mock(MemberRateLimitEventRepository.class),
                Mockito.mock(MemberAccountRepository.class),
                Mockito.mock(EntityManager.class),
                Clock.systemUTC(),
                env,
                secret,
                3,
                10,
                Duration.ofHours(1),
                Duration.ofSeconds(60),
                1000,
                5,
                20,
                Duration.ofMinutes(5),
                1000);
    }
}
