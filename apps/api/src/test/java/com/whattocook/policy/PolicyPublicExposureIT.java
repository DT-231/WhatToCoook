package com.whattocook.policy;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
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
import org.springframework.http.HttpHeaders;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;

/**
 * IT bảo mật cho T19 AC2/AC7:
 * đảm bảo không endpoint public chính sách nào lộ bản nháp, bản superseded,
 * tóm tắt thay đổi nội bộ, người tạo/duyệt hoặc metadata nội bộ.
 */
@AutoConfigureMockMvc
class PolicyPublicExposureIT extends AbstractPostgresIT {

    private static final List<String> FORBIDDEN_SENTINELS = List.of(
            "TERMS_DRAFT_SECRET_TITLE",
            "TERMS_DRAFT_SECRET_BODY",
            "TERMS_DRAFT_INTERNAL_SUMMARY",
            "TERMS_SUPERSEDED_SECRET_TITLE",
            "TERMS_SUPERSEDED_SECRET_BODY",
            "TERMS_SUPERSEDED_INTERNAL_SUMMARY",
            "TERMS_PUBLISHED_INTERNAL_SUMMARY",
            "PRIVACY_DRAFT_SECRET_TITLE",
            "PRIVACY_DRAFT_SECRET_BODY",
            "PRIVACY_DRAFT_INTERNAL_SUMMARY",
            "secret-po-creator",
            "secret-po-publisher");

    private static final Set<String> FORBIDDEN_200_KEYS = Set.of(
            "changeSummary",
            "change_summary",
            "createdBy",
            "created_by",
            "publishedBy",
            "published_by",
            "publishedAt",
            "published_at",
            "createdAt",
            "created_at",
            "updatedAt",
            "updated_at",
            "status",
            "version",
            "pageVersion",
            "id",
            "draft",
            "history",
            "trace");

    private static final Set<String> FORBIDDEN_404_KEYS = Set.of(
            "changeSummary",
            "change_summary",
            "createdBy",
            "created_by",
            "publishedBy",
            "published_by",
            "publishedAt",
            "published_at",
            "createdAt",
            "created_at",
            "updatedAt",
            "updated_at",
            "version",
            "pageVersion",
            "id",
            "draft",
            "history",
            "trace");

    @Autowired MockMvc mvc;
    @Autowired JdbcTemplate jdbc;
    @Autowired ObjectMapper objectMapper;

    @BeforeEach
    void resetBefore() {
        cleanTables();
    }

    @AfterEach
    void resetAfter() {
        cleanTables();
    }

    private void cleanTables() {
        jdbc.execute("TRUNCATE TABLE policy_version, audit_log RESTART IDENTITY CASCADE");
        jdbc.update("UPDATE policy_page SET version = 0, updated_at = NOW()");
    }

    @Test
    void publicPolicyEndpointsNeverLeakDraftSupersededSummaryOrEditors() throws Exception {
        // Seed superseded + published + draft for terms; draft-only for privacy
        jdbc.update(
                """
                INSERT INTO policy_version
                    (type, locale, title, body_markdown, change_summary, status, version_number, effective_from, created_by, published_by, published_at)
                VALUES
                    ('terms', 'vi', 'TERMS_SUPERSEDED_SECRET_TITLE', 'TERMS_SUPERSEDED_SECRET_BODY', 'TERMS_SUPERSEDED_INTERNAL_SUMMARY', 'superseded', 1, '2026-12-01T00:00:00Z', 'secret-po-creator', 'secret-po-publisher', '2026-12-01T00:00:00Z'),
                    ('terms', 'vi', 'Điều khoản sử dụng thử', '# Giới thiệu\n\nNội dung hiệu lực hiện tại.', 'TERMS_PUBLISHED_INTERNAL_SUMMARY', 'published', 2, '2026-12-15T00:00:00Z', 'secret-po-creator', 'secret-po-publisher', '2026-12-15T00:00:00Z'),
                    ('terms', 'vi', 'TERMS_DRAFT_SECRET_TITLE', 'TERMS_DRAFT_SECRET_BODY', 'TERMS_DRAFT_INTERNAL_SUMMARY', 'draft', NULL, NULL, 'secret-po-creator', NULL, NULL),
                    ('privacy', 'vi', 'PRIVACY_DRAFT_SECRET_TITLE', 'PRIVACY_DRAFT_SECRET_BODY', 'PRIVACY_DRAFT_INTERNAL_SUMMARY', 'draft', NULL, NULL, 'secret-po-creator', NULL, NULL)
                """);

        String listBody = mvc.perform(get("/api/public/policies"))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.items.length()").value(1))
                .andExpect(jsonPath("$.items[0].type").value("terms"))
                .andExpect(jsonPath("$.items[0].versionNumber").value(2))
                .andReturn()
                .getResponse()
                .getContentAsString();
        assertNoSuccessLeak(listBody);
        JsonNode listRoot = objectMapper.readTree(listBody);
        assertThat(topLevelKeys(listRoot)).containsExactly("items");
        assertThat(topLevelKeys(listRoot.get("items").get(0)))
                .containsExactlyInAnyOrder("type", "title", "versionNumber", "effectiveFrom");

        String termsBody = mvc.perform(get("/api/public/policies/terms"))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.title").value("Điều khoản sử dụng thử"))
                .andExpect(jsonPath("$.versionNumber").value(2))
                .andReturn()
                .getResponse()
                .getContentAsString();
        assertNoSuccessLeak(termsBody);
        JsonNode termsRoot = objectMapper.readTree(termsBody);
        assertThat(topLevelKeys(termsRoot))
                .containsExactlyInAnyOrder(
                        "type", "locale", "title", "bodyMarkdown", "versionNumber", "effectiveFrom");

        // Draft-only privacy MUST return 404 RFC 9457 ProblemDetail matching unknown policy type, without leaking draft content
        String privacyBody = mvc.perform(get("/api/public/policies/privacy"))
                .andExpect(status().isNotFound())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.code").value("NOT_FOUND"))
                .andReturn()
                .getResponse()
                .getContentAsString();
        assertError404Contract(privacyBody, "/api/public/policies/privacy");

        String unknownBody = mvc.perform(get("/api/public/policies/nonexistent"))
                .andExpect(status().isNotFound())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.code").value("NOT_FOUND"))
                .andReturn()
                .getResponse()
                .getContentAsString();
        assertError404Contract(unknownBody, "/api/public/policies/nonexistent");
        assertThat(objectMapper.readTree(privacyBody).get("detail").asText())
                .isEqualTo(objectMapper.readTree(unknownBody).get("detail").asText());
    }

    private void assertNoSuccessLeak(String json) throws Exception {
        for (String sentinel : FORBIDDEN_SENTINELS) {
            assertThat(json).doesNotContain(sentinel);
        }
        JsonNode root = objectMapper.readTree(json);
        Set<String> keys = new LinkedHashSet<>();
        collectKeys(root, keys);
        for (String key : keys) {
            assertThat(FORBIDDEN_200_KEYS).as("Unexpected key leaked: %s", key).doesNotContain(key);
        }
    }

    private void assertError404Contract(String json, String expectedInstance) throws Exception {
        for (String sentinel : FORBIDDEN_SENTINELS) {
            assertThat(json).doesNotContain(sentinel);
        }
        JsonNode root = objectMapper.readTree(json);
        Set<String> keys = new LinkedHashSet<>();
        collectKeys(root, keys);
        for (String key : keys) {
            assertThat(FORBIDDEN_404_KEYS).as("Unexpected key leaked in 404: %s", key).doesNotContain(key);
        }
        assertThat(root.get("status").isInt()).isTrue();
        assertThat(root.get("status").asInt()).isEqualTo(404);
        assertThat(root.get("code").asText()).isEqualTo("NOT_FOUND");
        assertThat(root.get("instance").asText()).isEqualTo(expectedInstance);
    }

    private static Set<String> topLevelKeys(JsonNode node) {
        Set<String> keys = new LinkedHashSet<>();
        if (node != null && node.isObject()) {
            node.fieldNames().forEachRemaining(keys::add);
        }
        return keys;
    }

    private static void collectKeys(JsonNode node, Set<String> keys) {
        if (node == null) {
            return;
        }
        if (node.isObject()) {
            node.fieldNames().forEachRemaining(name -> {
                keys.add(name);
                collectKeys(node.get(name), keys);
            });
        } else if (node.isArray()) {
            for (JsonNode child : node) {
                collectKeys(child, keys);
            }
        }
    }
}
