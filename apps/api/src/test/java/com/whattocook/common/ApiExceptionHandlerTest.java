package com.whattocook.common;

import static org.assertj.core.api.Assertions.assertThat;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.boot.DefaultBootstrapContext;
import org.springframework.boot.context.config.ConfigDataEnvironmentPostProcessor;
import org.springframework.core.env.MapPropertySource;
import org.springframework.core.env.StandardEnvironment;
import org.springframework.core.io.DefaultResourceLoader;
import org.springframework.http.HttpInputMessage;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.web.ErrorResponseException;
import org.springframework.web.context.request.ServletWebRequest;
import org.springframework.web.servlet.resource.NoResourceFoundException;

class ApiExceptionHandlerTest {

    private final ApiExceptionHandler handler = new ApiExceptionHandler();
    private final ServletWebRequest webRequest = new ServletWebRequest(new MockHttpServletRequest());

    @Test
    void mapsStatusSpecificProblemDetailCodesAndPreservesCustomCode() throws Exception {
        NoResourceFoundException notFound = new NoResourceFoundException(HttpMethod.GET, "api/public/nope");
        ResponseEntity<Object> r404 = handler.handleException(notFound, webRequest);
        assertThat(r404.getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
        assertThat(((ProblemDetail) r404.getBody()).getProperties()).containsEntry("code", "NOT_FOUND");

        ProblemDetail conflictBody = ProblemDetail.forStatus(HttpStatus.CONFLICT);
        conflictBody.setProperty("code", "STALE_VERSION");
        ErrorResponseException stale = new ErrorResponseException(HttpStatus.CONFLICT, conflictBody, null);
        ResponseEntity<Object> r409 = handler.handleException(stale, webRequest);
        assertThat(((ProblemDetail) r409.getBody()).getProperties()).containsEntry("code", "STALE_VERSION");

        HttpMessageNotReadableException badJson = new HttpMessageNotReadableException("bad", (HttpInputMessage) null);
        ResponseEntity<Object> r400 = handler.handleException(badJson, webRequest);
        assertThat(r400.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(((ProblemDetail) r400.getBody()).getProperties()).containsEntry("code", "BAD_REQUEST");

        ProblemDetail r500 = handler.unexpected(new RuntimeException("boom"));
        assertThat(r500.getStatus()).isEqualTo(500);
        assertThat(r500.getProperties()).containsEntry("code", "INTERNAL_ERROR");
    }

    @Test
    void localProfileLoadsEnvFileAndEnvExampleDefaultsTo5432(@TempDir Path tempDir) throws Exception {
        Path fakeEnv = tempDir.resolve("dev.env");
        Files.writeString(fakeEnv, """
                # Fake dev-only env
                DB_PORT=5433
                ADMIN_USERNAME=dev-po
                """);

        StandardEnvironment localEnv = environmentWithEnvFile(fakeEnv);
        assertThat(localEnv.getPropertySources().contains(StandardEnvironment.SYSTEM_PROPERTIES_PROPERTY_SOURCE_NAME))
                .isFalse();
        assertThat(localEnv.getPropertySources().contains(StandardEnvironment.SYSTEM_ENVIRONMENT_PROPERTY_SOURCE_NAME))
                .isFalse();
        assertThat(localEnv.getProperty("spring.datasource.url"))
                .isEqualTo("jdbc:postgresql://localhost:5433/whattocook");
        assertThat(localEnv.getProperty("whattocook.admin.username")).isEqualTo("dev-po");

        Path envExample = Path.of("..", "..", ".env.example").normalize();
        if (!Files.exists(envExample)) {
            envExample = Path.of(".env.example");
        }
        StandardEnvironment exampleEnv = environmentWithEnvFile(envExample);
        assertThat(exampleEnv.getProperty("DB_PORT")).isEqualTo("5432");
        assertThat(exampleEnv.getProperty("spring.datasource.url"))
                .isEqualTo("jdbc:postgresql://localhost:5432/whattocook");
    }

    private static StandardEnvironment environmentWithEnvFile(Path envFile) {
        StandardEnvironment env = new StandardEnvironment();
        env.getPropertySources().remove(StandardEnvironment.SYSTEM_PROPERTIES_PROPERTY_SOURCE_NAME);
        env.getPropertySources().remove(StandardEnvironment.SYSTEM_ENVIRONMENT_PROPERTY_SOURCE_NAME);
        env.getPropertySources().addFirst(new MapPropertySource("test", Map.of(
                "whattocook.env-file", envFile.toString())));
        ConfigDataEnvironmentPostProcessor.applyTo(
                env, new DefaultResourceLoader(), new DefaultBootstrapContext(), "local");
        return env;
    }
}
