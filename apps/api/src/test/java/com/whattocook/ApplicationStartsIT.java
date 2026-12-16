package com.whattocook;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;

@AutoConfigureMockMvc
class ApplicationStartsIT extends AbstractPostgresIT {

    @Autowired MockMvc mvc;
    @Autowired JdbcTemplate jdbc;

    @Test
    void flywayAppliedV1AndJpaValidated() {
        // Context load đã chạy ddl-auto=validate; ở đây kiểm Flyway.
        assertThat(jdbc.queryForObject("select count(*) from flyway_schema_history where success", Integer.class))
                .isEqualTo(1);
    }

    @Test
    void healthIsUp() throws Exception {
        mvc.perform(get("/actuator/health")).andExpect(status().isOk()).andExpect(jsonPath("$.status").value("UP"));
    }

    @Test
    void emptyCatalogIsPublic() throws Exception {
        mvc.perform(get("/api/public/catalog")).andExpect(status().isOk())
                .andExpect(jsonPath("$.ingredients").isEmpty());
    }

    @Test
    void adminIsRejectedWithoutLogin() throws Exception {
        mvc.perform(get("/api/admin/anything")).andExpect(status().isUnauthorized());
    }

    @Test
    void unknownPublicPathReturnsProblemDetailWithoutStackTrace() throws Exception {
        mvc.perform(get("/api/public/nope")).andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("NOT_FOUND"))
                .andExpect(jsonPath("$.trace").doesNotExist());
    }
}
