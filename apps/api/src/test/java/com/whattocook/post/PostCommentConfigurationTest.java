package com.whattocook.post;

import java.time.Clock;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.ConfigDataApplicationContextInitializer;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Import;
import org.springframework.web.ErrorResponseException;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class PostCommentConfigurationTest {
    private final ApplicationContextRunner runner = new ApplicationContextRunner()
        .withInitializer(new ConfigDataApplicationContextInitializer())
        .withUserConfiguration(LimiterConfiguration.class);

    @Test
    void defaultYamlExposesEveryCommentThreshold() {
        runner.run(context -> {
            assertThat(context).hasNotFailed();
            var environment = context.getEnvironment();
            assertThat(environment.getActiveProfiles()).isEmpty();
            assertThat(environment.getProperty("whattocook.post.comment.create-per-minute", Integer.class)).isEqualTo(10);
            assertThat(environment.getProperty("whattocook.post.comment.create-per-day", Integer.class)).isEqualTo(100);
            assertThat(environment.getProperty("whattocook.post.comment.edit-per-minute", Integer.class)).isEqualTo(30);
            assertThat(environment.getProperty("whattocook.post.comment.changes-per-minute", Integer.class)).isEqualTo(30);
            assertThat(environment.getProperty("whattocook.post.comment.public-global-per-minute", Integer.class)).isEqualTo(3000);
            assertThat(environment.getProperty("whattocook.post.comment.public-post-per-minute", Integer.class)).isEqualTo(600);
        });
    }

    @Test
    void environmentNamedSystemPropertyLimitsPublicReadsAcrossPosts() {
        runner.withSystemProperties("COMMENT_PUBLIC_GLOBAL_PER_MINUTE=1").run(context -> {
            assertThat(context).hasNotFailed();
            assertThat(context.getEnvironment().getActiveProfiles()).isEmpty();
            var limiter = context.getBean(PostCommentRateLimiter.class);
            limiter.publicRead(1L);
            assertThatThrownBy(() -> limiter.publicRead(2L))
                .isInstanceOfSatisfying(ErrorResponseException.class,
                    exception -> assertThat(exception.getStatusCode().value()).isEqualTo(429));
        });
    }

    @Configuration(proxyBeanMethods = false)
    @Import(PostCommentRateLimiter.class)
    static class LimiterConfiguration {
        @Bean
        Clock clock() {
            return Clock.systemUTC();
        }
    }
}
