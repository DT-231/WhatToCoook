package com.whattocook.recipe;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.whattocook.AbstractPostgresIT;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.RequestBuilder;

/**
 * IT bảo mật dùng chung cho SEC-43 (T06, T07, T08; T11/T21 tham chiếu và mở rộng khi thêm endpoint public mới):
 * đảm bảo không response nào dưới {@code /api/public/**} lộ id/slug, tên, nguồn, bước, ghi chú duyệt,
 * version, status nghiệp vụ hay email/audit của món {@code draft} hoặc {@code withdrawn}.
 */
@AutoConfigureMockMvc
class PublicExposureIT extends AbstractPostgresIT {

    private static final String APPROVED_ID = "pub-approved-pho-bo";
    private static final String DRAFT_ID = "sec43-draft-bun-bo-secret";
    private static final String PENDING_ID = "sec43-pending-lau-thai-secret";
    private static final String REJECTED_ID = "sec43-rejected-mi-quang-secret";
    private static final String WITHDRAWN_ID = "sec43-withdrawn-com-tam-secret";
    private static final String UNKNOWN_ID = "sec43-unknown-nonexistent-slug";

    private static final List<String> FORBIDDEN_SENTINELS = List.of(
            DRAFT_ID,
            PENDING_ID,
            REJECTED_ID,
            WITHDRAWN_ID,
            UNKNOWN_ID,
            "Bún bò Huế nháp nội bộ SEC43",
            "Lẩu Thái chờ duyệt SEC43",
            "Mì Quảng bị từ chối SEC43",
            "Cơm tấm sườn đã rút SEC43",
            "Nguồn nháp mật SEC43",
            "Nguồn chờ duyệt mật SEC43",
            "Nguồn từ chối mật SEC43",
            "https://example.com/sec43-internal-draft-url",
            "https://example.com/sec43-internal-pending-url",
            "https://example.com/sec43-internal-rejected-url",
            "Nguồn đã rút mật SEC43",
            "https://example.com/sec43-internal-withdrawn-url",
            "777 lượng nháp mật SEC43",
            "778 lượng chờ duyệt mật SEC43",
            "779 lượng từ chối mật SEC43",
            "888 lượng rút mật SEC43",
            "Bước nấu mật chỉ dành cho bản nháp SEC43",
            "Bước nấu mật chờ duyệt SEC43",
            "Bước nấu mật bị từ chối SEC43",
            "Bước nấu mật của món đã rút SEC43",
            "SEC43_DRAFT_REVIEW_NOTES_PRIVATE",
            "SEC43_PENDING_REVIEW_NOTES_PRIVATE",
            "SEC43_REJECTED_REVIEW_NOTES_PRIVATE",
            "SEC43_WITHDRAWN_REVIEW_NOTES_PRIVATE",
            "SEC43_APPROVED_RESIDUAL_NOTE_PRIVATE",
            "po-reviewer@whattocook.internal",
            "author-secret@whattocook.internal",
            "SEC43_AUDIT_DETAIL_PRIVATE");

    private static final Set<String> FORBIDDEN_200_KEYS = Set.of(
            "reviewNotes",
            "review_notes",
            "status",
            "version",
            "email",
            "createdAt",
            "created_at",
            "updated_at",
            "audit",
            "auditLog",
            "actor",
            "trace");

    private static final Set<String> FORBIDDEN_404_KEYS = Set.of(
            "reviewNotes",
            "review_notes",
            "version",
            "email",
            "createdAt",
            "created_at",
            "updated_at",
            "audit",
            "auditLog",
            "actor",
            "trace");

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
    void noPublicEndpointEverExposesDraftOrWithdrawnDataReviewNotesAuditEmailsOrInternalKeys() throws Exception {
        jdbc.update(
                """
                INSERT INTO cuisine (id, name_vi, name_en) VALUES
                    ('vietnamese', 'Việt', 'Vietnamese'),
                    ('korean', 'Hàn', 'Korean')
                """);
        jdbc.update("INSERT INTO unit (id, name_vi, name_en) VALUES ('bowl', 'tô', 'bowl'), ('g', 'gam', 'g')");
        jdbc.update(
                """
                INSERT INTO ingredient (id, name_vi, name_en, default_available) VALUES
                    ('salt', 'Muối', 'Salt', TRUE),
                    ('sugar', 'Đường', 'Sugar', TRUE),
                    ('fish-sauce', 'Nước mắm', 'Fish sauce', TRUE),
                    ('cooking-oil', 'Dầu ăn', 'Cooking oil', TRUE),
                    ('beef', 'Thịt bò', 'Beef', FALSE),
                    ('rice-noodle', 'Bánh phở', 'Rice noodle', FALSE)
                """);
        jdbc.update("INSERT INTO ingredient_alias (ingredient_id, alias) VALUES ('beef', 'bò')");

        // Seed 1 approved (kèm review_notes giả định sót ở DB để chắc chắn allowlist DTO vẫn chặn), 1 draft, 1 pending_review, 1 rejected, 1 withdrawn
        jdbc.update(
                """
                INSERT INTO recipe (
                    id, title, language, cuisine_id, servings, status,
                    source_title, source_url, source_accessed_on, review_notes, version
                ) VALUES (
                    ?, 'Phở bò gia truyền công khai', 'vi', 'vietnamese', 2, 'approved',
                    'Bếp Việt Công Khai', 'https://example.com/public-pho-bo', DATE '2026-12-15',
                    'SEC43_APPROVED_RESIDUAL_NOTE_PRIVATE', 12
                ), (
                    ?, 'Bún bò Huế nháp nội bộ SEC43', 'vi', 'vietnamese', 2, 'draft',
                    'Nguồn nháp mật SEC43', 'https://example.com/sec43-internal-draft-url', DATE '2026-12-16',
                    'SEC43_DRAFT_REVIEW_NOTES_PRIVATE', 5
                ), (
                    ?, 'Lẩu Thái chờ duyệt SEC43', 'vi', 'vietnamese', 2, 'pending_review',
                    'Nguồn chờ duyệt mật SEC43', 'https://example.com/sec43-internal-pending-url', DATE '2026-12-16',
                    'SEC43_PENDING_REVIEW_NOTES_PRIVATE', 6
                ), (
                    ?, 'Mì Quảng bị từ chối SEC43', 'vi', 'korean', 2, 'rejected',
                    'Nguồn từ chối mật SEC43', 'https://example.com/sec43-internal-rejected-url', DATE '2026-12-16',
                    'SEC43_REJECTED_REVIEW_NOTES_PRIVATE', 7
                ), (
                    ?, 'Cơm tấm sườn đã rút SEC43', 'en', 'korean', 2, 'withdrawn',
                    'Nguồn đã rút mật SEC43', 'https://example.com/sec43-internal-withdrawn-url', DATE '2026-12-16',
                    'SEC43_WITHDRAWN_REVIEW_NOTES_PRIVATE', 9
                )
                """,
                APPROVED_ID,
                DRAFT_ID,
                PENDING_ID,
                REJECTED_ID,
                WITHDRAWN_ID);

        // Cả 5 món dùng chung nguyên liệu hợp lệ để nếu thiếu filter approved, match sẽ chấm thiếu 0 (group 0) và làm lộ ngay
        jdbc.update(
                """
                INSERT INTO recipe_ingredient (recipe_id, position, ingredient_id, amount_text, unit_id, role, optional)
                VALUES
                    (?, 1, 'beef', '200', 'g', 'main', FALSE),
                    (?, 2, 'rice-noodle', '1', 'bowl', 'main', FALSE),
                    (?, 1, 'beef', '777 lượng nháp mật SEC43', 'g', 'main', FALSE),
                    (?, 1, 'beef', '778 lượng chờ duyệt mật SEC43', 'g', 'main', FALSE),
                    (?, 1, 'beef', '779 lượng từ chối mật SEC43', 'g', 'main', FALSE),
                    (?, 1, 'beef', '888 lượng rút mật SEC43', 'g', 'main', FALSE)
                """,
                APPROVED_ID,
                APPROVED_ID,
                DRAFT_ID,
                PENDING_ID,
                REJECTED_ID,
                WITHDRAWN_ID);

        jdbc.update(
                """
                INSERT INTO recipe_step (recipe_id, position, content) VALUES
                    (?, 1, 'Chần bánh phở và chan nước dùng bò.'),
                    (?, 1, 'Bước nấu mật chỉ dành cho bản nháp SEC43'),
                    (?, 1, 'Bước nấu mật chờ duyệt SEC43'),
                    (?, 1, 'Bước nấu mật bị từ chối SEC43'),
                    (?, 1, 'Bước nấu mật của món đã rút SEC43')
                """,
                APPROVED_ID,
                DRAFT_ID,
                PENDING_ID,
                REJECTED_ID,
                WITHDRAWN_ID);

        jdbc.update(
                """
                INSERT INTO audit_log (actor, action, target_type, target_id, detail) VALUES
                    ('po-reviewer@whattocook.internal', 'APPROVE', 'recipe', ?, 'SEC43_AUDIT_DETAIL_PRIVATE'),
                    ('author-secret@whattocook.internal', 'CREATE_DRAFT', 'recipe', ?, 'SEC43_AUDIT_DETAIL_PRIVATE'),
                    ('po-reviewer@whattocook.internal', 'RECIPE_REJECT', 'recipe', ?, 'SEC43_AUDIT_DETAIL_PRIVATE'),
                    ('po-reviewer@whattocook.internal', 'WITHDRAW', 'recipe', ?, 'SEC43_AUDIT_DETAIL_PRIVATE')
                """,
                APPROVED_ID,
                DRAFT_ID,
                REJECTED_ID,
                WITHDRAWN_ID);

        // 1. Mọi endpoint public trả 200 hiện có: catalog, ingredient search, match, recipes/ids, recipes/{approvedId}
        List<RequestBuilder> okEndpoints = List.of(
                get("/api/public/catalog"),
                get("/api/public/ingredients/search").param("q", "bò"),
                get("/api/public/ingredients/search").param("q", "SEC43"),
                get("/api/public/ingredients/search").param("q", "nháp"),
                post("/api/public/recipes/match")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"available\":[]}"),
                post("/api/public/recipes/match")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"available\":[\"beef\",\"rice-noodle\",\"salt\",\"sugar\",\"fish-sauce\",\"cooking-oil\"]}"),
                post("/api/public/recipes/match")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"available\":[\"beef\"],\"cuisineId\":\"vietnamese\"}"),
                post("/api/public/recipes/match")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"available\":[\"beef\"],\"cuisineId\":\"korean\"}"),
                post("/api/public/recipes/match")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"q\":\"SEC43\"}"),
                post("/api/public/recipes/match")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"q\":\"Bún bò\"}"),
                post("/api/public/recipes/match")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"q\":\"Lẩu Thái\"}"),
                post("/api/public/recipes/match")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"q\":\"Mì Quảng\"}"),
                post("/api/public/recipes/match")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"q\":\"Cơm tấm\"}"),
                post("/api/public/recipes/match")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"q\":\"Phở\"}"),
                post("/api/public/recipes/match")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"q\":\"SEC43\",\"available\":[\"beef\"]}"),
                post("/api/public/recipes/match")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"q\":\"Phở\",\"available\":[\"beef\",\"rice-noodle\"]}"),
                get("/api/public/recipes/ids"),
                get("/api/public/recipes/{id}", APPROVED_ID));

        for (RequestBuilder req : okEndpoints) {
            String body = mvc.perform(req)
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$..reviewNotes").doesNotExist())
                    .andExpect(jsonPath("$..status").doesNotExist())
                    .andExpect(jsonPath("$..version").doesNotExist())
                    .andExpect(jsonPath("$..email").doesNotExist())
                    .andReturn()
                    .getResponse()
                    .getContentAsString();
            assertThat(body).doesNotContain(FORBIDDEN_SENTINELS);
            JsonNode tree = objectMapper.readTree(body);
            Set<String> allKeys = collectAllObjectKeys(tree);
            assertThat(allKeys).doesNotContainAnyElementsOf(FORBIDDEN_200_KEYS);
        }

        // Xác nhận món approved thật sự có mặt ở match, /ids và detail (đảm bảo fixture không rỗng giả tạo)
        String matchBody = mvc.perform(post("/api/public/recipes/match")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"available\":[\"beef\",\"rice-noodle\"]}"))
                .andExpect(status().isOk())
                .andReturn()
                .getResponse()
                .getContentAsString();
        assertThat(matchBody).contains(APPROVED_ID);

        String idsBody = mvc.perform(get("/api/public/recipes/ids"))
                .andExpect(status().isOk())
                .andReturn()
                .getResponse()
                .getContentAsString();
        assertThat(idsBody).contains(APPROVED_ID);

        String approvedDetailBody = mvc.perform(get("/api/public/recipes/{id}", APPROVED_ID))
                .andExpect(status().isOk())
                .andReturn()
                .getResponse()
                .getContentAsString();
        assertThat(approvedDetailBody).contains(APPROVED_ID, "Phở bò gia truyền công khai");

        // 2. Detail cho món draft, pending_review, rejected, withdrawn và unknown: đều trả 404 NOT_FOUND giống hệt nhau
        String unknown404 = mvc.perform(get("/api/public/recipes/{id}", UNKNOWN_ID))
                .andExpect(status().isNotFound())
                .andReturn()
                .getResponse()
                .getContentAsString();

        for (String hiddenId : List.of(DRAFT_ID, PENDING_ID, REJECTED_ID, WITHDRAWN_ID, UNKNOWN_ID)) {
            String errBody = mvc.perform(get("/api/public/recipes/{id}", hiddenId))
                    .andExpect(status().isNotFound())
                    .andExpect(jsonPath("$.code").value("NOT_FOUND"))
                    .andExpect(jsonPath("$..reviewNotes").doesNotExist())
                    .andExpect(jsonPath("$..version").doesNotExist())
                    .andExpect(jsonPath("$..email").doesNotExist())
                    .andReturn()
                    .getResponse()
                    .getContentAsString();
            assertThat(errBody).isEqualTo(unknown404);
            assertThat(errBody).doesNotContain(FORBIDDEN_SENTINELS);
            JsonNode errTree = objectMapper.readTree(errBody);
            Set<String> errKeys = collectAllObjectKeys(errTree);
            assertThat(errKeys).doesNotContainAnyElementsOf(FORBIDDEN_404_KEYS);
            assertThat(errTree.get("status").isInt()).isTrue();
            assertThat(errTree.get("status").asInt()).isEqualTo(404);
            assertThat(errTree.get("instance").asText()).isEqualTo("/api/public/recipes");
            assertThat(errTree.get("code").asText()).isEqualTo("NOT_FOUND");
        }
    }

    private static Set<String> collectAllObjectKeys(JsonNode node) {
        Set<String> keys = new LinkedHashSet<>();
        collectKeysRecursive(node, keys);
        return keys;
    }

    private static void collectKeysRecursive(JsonNode node, Set<String> out) {
        if (node == null) {
            return;
        }
        if (node.isObject()) {
            for (var entry : node.properties()) {
                out.add(entry.getKey());
                collectKeysRecursive(entry.getValue(), out);
            }
        } else if (node.isArray()) {
            for (JsonNode child : node) {
                collectKeysRecursive(child, out);
            }
        }
    }
}
