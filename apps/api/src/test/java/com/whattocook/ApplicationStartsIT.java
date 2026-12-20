package com.whattocook;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.util.List;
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
    void flywayAppliedMigrationsAndJpaValidated() {
        // Context load đã chạy ddl-auto=validate; ở đây kiểm Flyway (V1 init + V2 admin_user + V3 catalog_version + V4 recipe_review_status).
        List<String> versions = jdbc.queryForList(
                "select version from flyway_schema_history where success order by installed_rank",
                String.class);
        assertThat(versions).containsExactly("1", "2", "3", "4");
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
        mvc.perform(get("/api/admin/anything"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("UNAUTHORIZED"))
                .andExpect(jsonPath("$.trace").doesNotExist());
    }

    @Test
    void unknownPublicPathReturnsProblemDetailWithoutStackTrace() throws Exception {
        mvc.perform(get("/api/public/nope")).andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("NOT_FOUND"))
                .andExpect(jsonPath("$.trace").doesNotExist());
    }
}
