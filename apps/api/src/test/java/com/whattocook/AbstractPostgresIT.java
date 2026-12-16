package com.whattocook;

import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.testcontainers.containers.PostgreSQLContainer;

/** Một container Postgres dùng chung cho mọi IT (không dùng H2 — ADR-004). */
@SpringBootTest
public abstract class AbstractPostgresIT {

    @ServiceConnection
    static final PostgreSQLContainer<?> DB = new PostgreSQLContainer<>("postgres:16-alpine");

    static {
        DB.start();
    }
}
