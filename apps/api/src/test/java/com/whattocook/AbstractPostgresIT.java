package com.whattocook;

import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.testcontainers.containers.PostgreSQLContainer;

/** Một container Postgres dùng chung cho mọi IT (không dùng H2 — ADR-004). */
@SpringBootTest
public abstract class AbstractPostgresIT {

    public static final String DEFAULT_IT_LOGIN_VALUE = "p".repeat(18);

    @ServiceConnection
    static final PostgreSQLContainer<?> DB = new PostgreSQLContainer<>("postgres:16-alpine");

    static {
        DB.start();
    }

    @DynamicPropertySource
    static void registerDefaultTestAdminProperties(DynamicPropertyRegistry registry) {
        registry.add("whattocook.admin.password", () -> DEFAULT_IT_LOGIN_VALUE);
    }
}
