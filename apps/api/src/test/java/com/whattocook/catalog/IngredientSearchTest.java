package com.whattocook.catalog;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.tuple;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.whattocook.catalog.CatalogController.IngredientSearchDto;
import com.whattocook.common.ApiExceptionHandler.FieldError;
import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.web.ErrorResponseException;
import org.springframework.web.context.request.ServletWebRequest;

class IngredientSearchTest {

    private record SearchCall(String query, int limit) {}

    private static final class StubCatalogService extends CatalogService {
        final List<SearchCall> calls = new ArrayList<>();

        StubCatalogService() {
            super(null, null);
        }

        @Override
        public CatalogController.CatalogDto getPublicCatalog() {
            return new CatalogController.CatalogDto(List.of(), List.of(), List.of());
        }

        @Override
        public List<IngredientSearchDto> searchIngredients(String query, int limit) {
            calls.add(new SearchCall(query, limit));
            return List.of();
        }
    }

    @Test
    void matchesPorkAcrossViEnAndCuratedAliasesWithEcmaWhitespaceAndNfdNormalization() {
        Ingredient pork = new Ingredient(
                "pork",
                "Thịt heo",
                "Pork",
                false,
                List.of("Heo", "lợn", "thịt lợn"));

        for (String query : List.of("heo", " Heo ", "\uFEFF\u00A0HEO\u3000")) {
            assertThat(CatalogService.rankSearch(List.of(pork), query, 10))
                    .containsExactly(new IngredientSearchDto(
                            "pork", new CatalogController.Name("Thịt heo", "Pork"), "alias", "Heo"));
        }

        // NFD decomposed "lợn" -> matches curated alias "lợn"
        String nfdLon = "lo\u031B\u0323n";
        assertThat(CatalogService.rankSearch(List.of(pork), nfdLon, 10))
                .containsExactly(new IngredientSearchDto(
                        "pork", new CatalogController.Name("Thịt heo", "Pork"), "alias", "lợn"));

        assertThat(CatalogService.rankSearch(List.of(pork), "  pork ", 10))
                .containsExactly(new IngredientSearchDto(
                        "pork", new CatalogController.Name("Thịt heo", "Pork"), "en", "Pork"));

        assertThat(CatalogService.rankSearch(List.of(pork), "thịt   heo", 10))
                .containsExactly(new IngredientSearchDto(
                        "pork", new CatalogController.Name("Thịt heo", "Pork"), "vi", "Thịt heo"));
    }

    @Test
    void keepsVietnameseAccentsAndTreatsSqlAndRegexWildcardsLiterally() {
        List<Ingredient> items = List.of(
                new Ingredient("tomato", "Cà chua", "Tomato", false, List.of()),
                new Ingredient("sugar", "Đường", "Sugar", true, List.of()));

        // Q19 đã chốt (PO 18/12/2026): giữ nguyên dấu tiếng Việt; tìm không dấu ngoài phạm vi đợt này
        assertThat(CatalogService.rankSearch(items, "ca", 10)).isEmpty();
        assertThat(CatalogService.rankSearch(items, "duong", 10)).isEmpty();

        // Không diễn giải % _ .* như wildcard
        assertThat(CatalogService.rankSearch(items, "%", 10)).isEmpty();
        assertThat(CatalogService.rankSearch(items, "_", 10)).isEmpty();
        assertThat(CatalogService.rankSearch(items, ".*", 10)).isEmpty();
    }

    @Test
    void selectsBestTierAcrossAllFieldsDeduplicatesByIdAndOrdersExactPrefixContainsThenViNameThenId() {
        List<Ingredient> items = List.of(
                new Ingredient("fish-paste", "Mắm cà", "Eggplant paste", false, List.of("mắm cà pháo")),
                new Ingredient("eggplant", "Cà tím", "Eggplant", false, List.of("cà dái dê")),
                new Ingredient("tomato", "Cà chua", "Tomato", false, List.of("trái cà", "cà chua bi")),
                new Ingredient("wild-solanum", "Quả cà dại", "Wild solanum", false, List.of("Cà")),
                // Bản sao cùng ID để xác nhận khử trùng tuyệt đối theo ID
                new Ingredient("tomato", "Cà chua", "Tomato", false, List.of("cà")));

        List<IngredientSearchDto> hits = CatalogService.rankSearch(items, "cà", 10);

        assertThat(hits)
                .extracting(
                        IngredientSearchDto::id,
                        IngredientSearchDto::matchedBy,
                        IngredientSearchDto::matchedText)
                .containsExactly(
                        // Tier 0 (EXACT trên alias "Cà" thắng CONTAINS trên nameVi "Quả cà dại")
                        tuple("wild-solanum", "alias", "Cà"),
                        // Tier 1 (PREFIX): "Cà chua" đứng trước "Cà tím" theo tên VI
                        tuple("tomato", "vi", "Cà chua"),
                        tuple("eggplant", "vi", "Cà tím"),
                        // Tier 2 (CONTAINS)
                        tuple("fish-paste", "vi", "Mắm cà"));
    }

    @Test
    void ordersVietnameseDiacriticsAndBreaksEqualViNameTiesByIdAndPreservesRawNfdMetadata() {
        String rawNfdId = "ca\u0300-phe\u0302-nfd";
        String rawNfdVi = "Ca\u0300   phe\u0302";
        String rawEn = "  Filter Coffee ";
        String rawAlias = "  CA\u0300\u00A0PHE\u0302   ĐEN ";

        Ingredient nfdCoffee = new Ingredient(rawNfdId, rawNfdVi, rawEn, false, List.of(rawAlias));
        List<IngredientSearchDto> nfdHit = CatalogService.rankSearch(List.of(nfdCoffee), "cà phê đen", 10);
        assertThat(nfdHit).hasSize(1);
        assertThat(nfdHit.get(0).id()).isEqualTo(rawNfdId);
        assertThat(nfdHit.get(0).name().vi()).isEqualTo(rawNfdVi);
        assertThat(nfdHit.get(0).name().en()).isEqualTo(rawEn);
        assertThat(nfdHit.get(0).matchedBy()).isEqualTo("alias");
        assertThat(nfdHit.get(0).matchedText()).isEqualTo(rawAlias);

        // Hòa cùng bậc CONTAINS: thứ tự bảng chữ cái tiếng Việt Ă < B < D < Đ < T, rồi hòa tên VI thì theo ID
        List<Ingredient> tieItems = List.of(
                new Ingredient("id-t", "Tỏi rau", "Garlic herb", false, List.of()),
                new Ingredient("id-d-stroke", "Đậu rau", "Bean herb", false, List.of()),
                new Ingredient("id-b-2", "Bắp rau", "Corn herb 2", false, List.of()),
                new Ingredient("id-b-1", "bắp   rau", "Corn herb 1", false, List.of()),
                new Ingredient("id-d", "Dưa rau", "Melon herb", false, List.of()),
                new Ingredient("id-a-breve", "Ăn rau", "Edible herb", false, List.of()));

        assertThat(CatalogService.rankSearch(tieItems, "rau", 10))
                .extracting(IngredientSearchDto::id)
                .containsExactly("id-a-breve", "id-b-1", "id-b-2", "id-d", "id-d-stroke", "id-t");
    }

    @Test
    void prioritizesViOverEnOverAliasOnSameTierAndOrdersEqualTierAliasesDeterministically() {
        Ingredient sameTierAll = new Ingredient("tofu", "Tofu", "tofu", false, List.of("TOFU"));
        assertThat(CatalogService.rankSearch(List.of(sameTierAll), "tofu", 10))
                .extracting(IngredientSearchDto::matchedBy, IngredientSearchDto::matchedText)
                .containsExactly(tuple("vi", "Tofu"));

        Ingredient enVsAlias = new Ingredient("soft-tofu", "Đậu non", "Soft tofu", false, List.of("firm tofu"));
        assertThat(CatalogService.rankSearch(List.of(enVsAlias), "tofu", 10))
                .extracting(IngredientSearchDto::matchedBy, IngredientSearchDto::matchedText)
                .containsExactly(tuple("en", "Soft tofu"));

        Ingredient orderA = new Ingredient("pork-a", "Thịt băm", "Pork", false, List.of("thịt lợn xay", "thịt lợn băm"));
        Ingredient orderB = new Ingredient("pork-b", "Thịt băm", "Pork", false, List.of("thịt lợn băm", "thịt lợn xay"));
        assertThat(CatalogService.rankSearch(List.of(orderA), "thịt lợn", 10).get(0).matchedText())
                .isEqualTo("thịt lợn băm")
                .isEqualTo(CatalogService.rankSearch(List.of(orderB), "thịt lợn", 10).get(0).matchedText());
    }

    @Test
    void enforcesConfiguredQueryAndLimitBoundariesWithoutCallingServiceOnInvalidInput() {
        StubCatalogService service = new StubCatalogService();
        CatalogController controller = new CatalogController(service, new ObjectMapper(), 120, 5, 12, 8);

        // Cấu hình custom: defaultLimit=5, maxLimit=12, maxQueryLength=8 code points
        String eightEmoji = "\uD83E\uDD69".repeat(8); // 8 code points, 16 UTF-16 chars
        MockHttpServletRequest validReq = new MockHttpServletRequest();
        validReq.setParameter("q", eightEmoji);
        assertThat(controller.searchIngredients(new ServletWebRequest(validReq, new MockHttpServletResponse())))
                .isEmpty();
        assertThat(service.calls).containsExactly(new SearchCall(eightEmoji, 5));

        var catRes = controller.getCatalog();
        assertThat(catRes.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(catRes.getHeaders().getFirst("Cache-Control")).isEqualTo("public, max-age=120");

        // 9 code points (> custom maxQueryLength 8) + limit=13 (> custom maxLimit 12) -> 400 VALIDATION_FAILED, gom đủ 2 lỗi
        StubCatalogService untouched = new StubCatalogService();
        CatalogController strictController = new CatalogController(untouched, new ObjectMapper(), 120, 5, 12, 8);
        MockHttpServletRequest invalidReq = new MockHttpServletRequest();
        invalidReq.setParameter("q", "\uD83E\uDD69".repeat(9));
        invalidReq.setParameter("limit", "13");

        assertThatThrownBy(() -> strictController.searchIngredients(new ServletWebRequest(invalidReq)))
                .isInstanceOfSatisfying(ErrorResponseException.class, ex -> {
                    assertThat(ex.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
                    ProblemDetail pd = ex.getBody();
                    assertThat(pd.getProperties()).containsEntry("code", "VALIDATION_FAILED");
                    @SuppressWarnings("unchecked")
                    List<FieldError> fieldErrors = (List<FieldError>) pd.getProperties().get("errors");
                    assertThat(fieldErrors)
                            .extracting(FieldError::field, FieldError::code)
                            .containsExactly(tuple("q", "TOO_LONG"), tuple("limit", "LIMIT_EXCEEDED"));
                });
        assertThat(untouched.calls).isEmpty();

        // Chặn cấu hình sai ngay khi khởi tạo
        assertThatThrownBy(() -> new CatalogController(untouched, new ObjectMapper(), -1, 10, 20, 100))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new CatalogController(untouched, new ObjectMapper(), 300, 0, 20, 100))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new CatalogController(untouched, new ObjectMapper(), 300, 21, 20, 100))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new CatalogController(untouched, new ObjectMapper(), 300, 10, 20, 0))
                .isInstanceOf(IllegalArgumentException.class);
    }
}
