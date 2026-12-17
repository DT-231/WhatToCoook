package com.whattocook.catalog;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.whattocook.AbstractPostgresIT;
import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;

@AutoConfigureMockMvc
class IngredientSearchIT extends AbstractPostgresIT {

    @Autowired MockMvc mvc;
    @Autowired JdbcTemplate jdbc;
    @Autowired ObjectMapper objectMapper;

    @BeforeEach
    void resetBefore() {
        cleanAllTables();
    }

    @AfterEach
    void resetAfter() {
        cleanAllTables();
    }

    private void cleanAllTables() {
        jdbc.execute(
                "TRUNCATE TABLE audit_log, recipe_step, recipe_ingredient, recipe, ingredient_alias, ingredient, unit, cuisine RESTART IDENTITY CASCADE");
    }

    @Test
    void searchesPorkByViEnAliasesAndNormalizedWhitespaceAndDisambiguatesCaWithoutDuplicates()
            throws Exception {
        jdbc.update(
                """
                INSERT INTO ingredient (id, name_vi, name_en, default_available) VALUES
                    ('pork', 'Thịt heo', 'Pork', FALSE),
                    ('boar', 'Heo rừng', 'Wild boar', FALSE),
                    ('tomato', 'Cà chua', 'Tomato', FALSE),
                    ('eggplant', 'Cà tím', 'Eggplant', FALSE),
                    ('carrot', 'Cà rốt', 'Carrot', FALSE),
                    ('fish-paste', 'Mắm cà', 'Pickled solanum paste', FALSE)
                """);
        jdbc.update(
                """
                INSERT INTO ingredient_alias (ingredient_id, alias) VALUES
                    ('pork', 'heo'),
                    ('pork', 'lợn'),
                    ('pork', 'thịt lợn'),
                    ('tomato', 'trái cà')
                """);

        // Gắn công thức draft/withdrawn có review_notes để xác nhận search tuyệt đối không rò rỉ dữ liệu công thức
        jdbc.update("INSERT INTO cuisine (id, name_vi, name_en) VALUES ('vietnamese', 'Việt', 'Vietnamese')");
        jdbc.update(
                """
                INSERT INTO recipe (id, title, language, cuisine_id, servings, status, review_notes)
                VALUES ('DRAFT-PORK', 'Heo kho nháp', 'vi', 'vietnamese', 2, 'draft', 'NOI_BO_REVIEW_NOTE'),
                       ('WITHDRAWN-PORK', 'Heo quay đã rút', 'vi', 'vietnamese', 2, 'withdrawn', 'WITHDRAWN_SECRET_NOTE')
                """);
        jdbc.update(
                """
                INSERT INTO recipe_ingredient (recipe_id, position, ingredient_id, amount_text, unit_id, role, optional)
                VALUES ('DRAFT-PORK', 0, 'pork', '300g', NULL, 'main', FALSE),
                       ('WITHDRAWN-PORK', 0, 'pork', '500g', NULL, 'main', FALSE)
                """);

        // AC 1: heo, lợn, pork, " Heo " (và NFD + ECMAScript whitespace) đều trả pork đứng đầu, không trùng ID
        for (String q : List.of("heo", " Heo ", "\uFEFF\u00A0Heo\u3000")) {
            String body = mvc.perform(get("/api/public/ingredients/search").param("q", q))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.length()").value(2))
                    .andExpect(jsonPath("$[0].id").value("pork"))
                    .andExpect(jsonPath("$[0].name.vi").value("Thịt heo"))
                    .andExpect(jsonPath("$[0].name.en").value("Pork"))
                    .andExpect(jsonPath("$[0].matchedBy").value("alias"))
                    .andExpect(jsonPath("$[0].matchedText").value("heo"))
                    .andExpect(jsonPath("$[1].id").value("boar"))
                    .andExpect(jsonPath("$[1].matchedBy").value("vi"))
                    .andExpect(jsonPath("$[1].matchedText").value("Heo rừng"))
                    .andReturn()
                    .getResponse()
                    .getContentAsString();
            assertThat(body).doesNotContain("DRAFT-PORK", "WITHDRAWN-PORK", "NOI_BO_REVIEW_NOTE", "WITHDRAWN_SECRET_NOTE");
            JsonNode firstHit = objectMapper.readTree(body).get(0);
            List<String> fields = new ArrayList<>();
            firstHit.fieldNames().forEachRemaining(fields::add);
            assertThat(fields).containsExactlyInAnyOrder("id", "name", "matchedBy", "matchedText");
        }

        for (String lonQuery : List.of("lợn", "lo\u031B\u0323n")) {
            mvc.perform(get("/api/public/ingredients/search").param("q", lonQuery))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.length()").value(1))
                    .andExpect(jsonPath("$[0].id").value("pork"))
                    .andExpect(jsonPath("$[0].matchedBy").value("alias"))
                    .andExpect(jsonPath("$[0].matchedText").value("lợn"));
        }

        mvc.perform(get("/api/public/ingredients/search").param("q", "pork"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(1))
                .andExpect(jsonPath("$[0].id").value("pork"))
                .andExpect(jsonPath("$[0].matchedBy").value("en"))
                .andExpect(jsonPath("$[0].matchedText").value("Pork"));

        // AC 2: "cà" trả >= 2 mục, không trùng tomato (dù khớp cả nameVi "Cà chua" lẫn alias "trái cà"), đúng thứ tự prefix -> contains và tên VI
        mvc.perform(get("/api/public/ingredients/search").param("q", "cà"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(4))
                .andExpect(jsonPath("$[0].id").value("tomato"))
                .andExpect(jsonPath("$[0].matchedBy").value("vi"))
                .andExpect(jsonPath("$[0].matchedText").value("Cà chua"))
                .andExpect(jsonPath("$[1].id").value("carrot"))
                .andExpect(jsonPath("$[2].id").value("eggplant"))
                .andExpect(jsonPath("$[3].id").value("fish-paste"));
    }

    @Test
    void enforcesDefaultLimit10MaxLimit20AndPreservesRawDatabaseStrings() throws Exception {
        for (int i = 1; i <= 25; i++) {
            String rawId = i == 1 ? "rau\u0300-01" : "rau-%02d".formatted(i);
            jdbc.update(
                    "INSERT INTO ingredient (id, name_vi, name_en, default_available) VALUES (?, ?, ?, FALSE)",
                    rawId,
                    "Rau thử %02d".formatted(i),
                    "Herb %02d".formatted(i));
        }

        // Mặc định limit = 10 (ngoại lệ full catalog SEC-42 không áp dụng cho search)
        mvc.perform(get("/api/public/ingredients/search").param("q", "rau"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(10))
                .andExpect(jsonPath("$[0].id").value("rau\u0300-01"));

        mvc.perform(get("/api/public/ingredients/search").param("q", "rau").param("limit", "1"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(1));

        mvc.perform(get("/api/public/ingredients/search").param("q", "rau").param("limit", "20"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(20));

        // Rỗng trên bảng trống -> 200 []
        cleanAllTables();
        mvc.perform(get("/api/public/ingredients/search").param("q", "rau"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$").isEmpty());
    }

    @Test
    void rejectsInvalidQueryAndLimitWith400ProblemDetailValidationFailedAndAccepts100CodePointBoundary()
            throws Exception {
        // Thiếu q
        mvc.perform(get("/api/public/ingredients/search"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"))
                .andExpect(jsonPath("$.errors[0].field").value("q"))
                .andExpect(jsonPath("$.trace").doesNotExist());

        // q rỗng, khoảng trắng ASCII, khoảng trắng ECMAScript Unicode, > 100 code points
        String ecmaSpaces = "\t\n\u000B\f\r \u00A0\u2000\u2028\u2029\u3000\uFEFF";
        String supplementary = "\uD83E\uDD55"; // 🥕: 1 Unicode code point, 2 UTF-16 chars
        for (String badQ : List.of("", "   ", ecmaSpaces, "a".repeat(101), supplementary.repeat(101))) {
            mvc.perform(get("/api/public/ingredients/search").param("q", badQ))
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"))
                    .andExpect(jsonPath("$.errors[0].field").value("q"))
                    .andExpect(jsonPath("$.trace").doesNotExist());
        }

        // Biên đúng 100 code points (kể cả 100 ký tự supplementary = 200 UTF-16 code units) -> 200 OK
        for (String boundaryQ : List.of("a".repeat(100), supplementary.repeat(100))) {
            mvc.perform(get("/api/public/ingredients/search").param("q", boundaryQ))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$").isEmpty());
        }

        // Truyền lặp q
        mvc.perform(get("/api/public/ingredients/search").param("q", "heo").param("q", "bò"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"))
                .andExpect(jsonPath("$.errors[0].field").value("q"));

        // limit sai định dạng / ngoài miền 1..20 -> 400 VALIDATION_FAILED (tuyệt đối không 500)
        for (String badLimit : List.of(
                "", " ", "0", "-1", "21", "100", "abc", "1.5", " 10 ", "99999999999999999999", "\u0661\u0660")) {
            mvc.perform(get("/api/public/ingredients/search").param("q", "heo").param("limit", badLimit))
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"))
                    .andExpect(jsonPath("$.errors[0].field").value("limit"))
                    .andExpect(jsonPath("$.trace").doesNotExist());
        }

        // Truyền lặp limit
        mvc.perform(get("/api/public/ingredients/search")
                        .param("q", "heo")
                        .param("limit", "5")
                        .param("limit", "10"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"))
                .andExpect(jsonPath("$.errors[0].field").value("limit"));
    }
}
