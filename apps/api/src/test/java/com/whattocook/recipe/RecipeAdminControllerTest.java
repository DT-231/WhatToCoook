package com.whattocook.recipe;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.SerializationFeature;
import com.whattocook.audit.AuditService;
import com.whattocook.catalog.CatalogRepositories.CatalogIdProjection;
import com.whattocook.catalog.CatalogRepositories.UnitRepository;
import com.whattocook.common.ApiExceptionHandler;
import com.whattocook.recipe.RecipeAdminRepository.AdminRecipeHeaderRow;
import com.whattocook.recipe.RecipeAdminRepository.AdminRecipeSummaryRow;
import com.whattocook.recipe.RecipeRepository.PublicIngredientLineRow;
import com.whattocook.recipe.RecipeRepository.PublicStepRow;
import jakarta.persistence.EntityManager;
import java.lang.reflect.Proxy;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Optional;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.Pageable;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.converter.json.Jackson2ObjectMapperBuilder;
import org.springframework.http.converter.json.MappingJackson2HttpMessageConverter;
import org.springframework.security.authentication.TestingAuthenticationToken;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

class RecipeAdminControllerTest {

    private record RepoCall(String method, List<Object> args) {}

    private static final class StubState {
        final List<RepoCall> calls = new ArrayList<>();
        List<AdminRecipeSummaryRow> listRows = List.of();
        AdminRecipeHeaderRow headerRow;
        List<PublicIngredientLineRow> ingredientRows = List.of();
        List<PublicStepRow> stepRows = List.of();
        List<CatalogIdProjection> catalogIds = List.of();

        RecipeAdminRepository recipeRepo() {
            return (RecipeAdminRepository) Proxy.newProxyInstance(
                    RecipeAdminRepository.class.getClassLoader(),
                    new Class<?>[] {RecipeAdminRepository.class},
                    (proxy, method, args) -> {
                        if (method.getDeclaringClass() == Object.class) {
                            return switch (method.getName()) {
                                case "toString" -> "StubRecipeRepository";
                                case "hashCode" -> System.identityHashCode(proxy);
                                case "equals" -> proxy == args[0];
                                default -> throw new UnsupportedOperationException(method.getName());
                            };
                        }
                        List<Object> argList = args == null ? List.of() : Collections.unmodifiableList(Arrays.asList(args));
                        calls.add(new RepoCall(method.getName(), argList));
                        return switch (method.getName()) {
                            case "findAdminRecipesPage" -> new PageImpl<>(
                                    listRows, (Pageable) args[3], listRows.size());
                            case "findAdminHeaderById" -> Optional.ofNullable(headerRow);
                            case "findAdminIngredientsByRecipeId" -> ingredientRows;
                            case "findAdminStepsByRecipeId" -> stepRows;
                            default -> throw new UnsupportedOperationException("Unexpected: " + method.getName());
                        };
                    });
        }

        UnitRepository unitRepo() {
            return (UnitRepository) Proxy.newProxyInstance(
                    UnitRepository.class.getClassLoader(),
                    new Class<?>[] {UnitRepository.class},
                    (proxy, method, args) -> {
                        if (method.getDeclaringClass() == Object.class) {
                            return switch (method.getName()) {
                                case "toString" -> "StubUnitRepository";
                                case "hashCode" -> System.identityHashCode(proxy);
                                case "equals" -> proxy == args[0];
                                default -> throw new UnsupportedOperationException(method.getName());
                            };
                        }
                        if ("findAllCatalogIds".equals(method.getName())) {
                            return catalogIds;
                        }
                        throw new UnsupportedOperationException("Unexpected: " + method.getName());
                    });
        }

        EntityManager entityManager() {
            return (EntityManager) Proxy.newProxyInstance(
                    EntityManager.class.getClassLoader(),
                    new Class<?>[] {EntityManager.class},
                    (proxy, method, args) -> {
                        if (method.getDeclaringClass() == Object.class) {
                            return switch (method.getName()) {
                                case "toString" -> "StubEntityManager";
                                case "hashCode" -> System.identityHashCode(proxy);
                                case "equals" -> proxy == args[0];
                                default -> throw new UnsupportedOperationException(method.getName());
                            };
                        }
                        throw new UnsupportedOperationException("Unexpected EM call: " + method.getName());
                    });
        }
    }

    private ObjectMapper objectMapper;
    private StubState stub;
    private RecipeAdminService service;
    private MockMvc mvc;
    private TestingAuthenticationToken adminAuth;

    @BeforeEach
    void setUp() {
        objectMapper = Jackson2ObjectMapperBuilder.json()
                .featuresToDisable(SerializationFeature.WRITE_DATES_AS_TIMESTAMPS)
                .build();
        stub = new StubState();
        EntityManager em = stub.entityManager();
        service = new RecipeAdminService(
                stub.recipeRepo(),
                stub.unitRepo(),
                new RecipeValidator(),
                new AuditService(em),
                em,
                objectMapper,
                Clock.fixed(Instant.parse("2026-12-18T12:00:00Z"), ZoneOffset.UTC));
        RecipeAdminController controller = new RecipeAdminController(service);
        mvc = MockMvcBuilders.standaloneSetup(controller)
                .setControllerAdvice(new ApiExceptionHandler())
                .setMessageConverters(new MappingJackson2HttpMessageConverter(objectMapper))
                .build();
        adminAuth = new TestingAuthenticationToken("po-admin", "N/A", "ROLE_ADMIN");
    }

    @Test
    void rejectsInvalidListQueryParametersWithAggregatedErrorsAndEnforcesSizeBounds() throws Exception {
        mvc.perform(get("/api/admin/recipes")
                        .param("status", "pending_review")
                        .param("page", "-1")
                        .param("size", "101")
                        .param("q", "a".repeat(201)))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"))
                .andExpect(jsonPath("$.errors.length()").value(4))
                .andExpect(jsonPath("$.errors[?(@.field=='status')].code").value("INVALID_STATUS"))
                .andExpect(jsonPath("$.errors[?(@.field=='page')].code").value("INVALID_PARAMETER"))
                .andExpect(jsonPath("$.errors[?(@.field=='size')].code").value("LIMIT_EXCEEDED"))
                .andExpect(jsonPath("$.errors[?(@.field=='q')].code").value("TOO_LONG"));

        mvc.perform(get("/api/admin/recipes").param("size", "abc").param("page", "1.5"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors.length()").value(2));

        mvc.perform(get("/api/admin/recipes").param("size", "0"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("size"));

        // Combined page * size overflow (> Integer.MAX_VALUE) -> 400 LIMIT_EXCEEDED
        mvc.perform(get("/api/admin/recipes").param("page", "107374183").param("size", "20"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"))
                .andExpect(jsonPath("$.errors[0].field").value("page"))
                .andExpect(jsonPath("$.errors[0].code").value("LIMIT_EXCEEDED"));

        mvc.perform(get("/api/admin/recipes").param("page", "2147483647").param("size", "20"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"))
                .andExpect(jsonPath("$.errors[0].field").value("page"))
                .andExpect(jsonPath("$.errors[0].code").value("LIMIT_EXCEEDED"));

        mvc.perform(get("/api/admin/recipes").param("page", "21474837").param("size", "100"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("page"))
                .andExpect(jsonPath("$.errors[0].code").value("LIMIT_EXCEEDED"));

        assertThat(stub.calls).isEmpty();

        // Exact boundary below/at Integer.MAX_VALUE passes through
        stub.listRows = List.of();
        mvc.perform(get("/api/admin/recipes").param("page", "107374182").param("size", "20"))
                .andExpect(status().isOk());

        mvc.perform(get("/api/admin/recipes").param("page", "2147483647").param("size", "1"))
                .andExpect(status().isOk());

        mvc.perform(get("/api/admin/recipes").param("page", "21474836").param("size", "100"))
                .andExpect(status().isOk());

        assertThat(stub.calls).hasSize(3);
        stub.calls.clear();

        stub.listRows = List.of(summaryRow(
                "pho-bo",
                "Phở bò",
                "draft",
                "vietnamese",
                "Việt",
                "Vietnamese",
                Instant.parse("2026-12-18T10:00:00Z"),
                0L));

        mvc.perform(get("/api/admin/recipes")
                        .param("status", "draft")
                        .param("cuisineId", "vietnamese")
                        .param("q", "  100%_\\Phở   bò ")
                        .param("page", "0")
                        .param("size", "100"))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.total").value(1))
                .andExpect(jsonPath("$.items[0].id").value("pho-bo"))
                .andExpect(jsonPath("$.items[0].cuisine.name.vi").value("Việt"))
                .andExpect(jsonPath("$.items[0].version").value(0));

        assertThat(stub.calls).hasSize(1);
        assertThat(stub.calls.get(0).args().get(2)).isEqualTo("%100\\%\\_\\\\phở bò%");
    }

    @Test
    void rejectsNonStrictJsonTypesOnCreateUpdateAndStatusTransition() throws Exception {
        mvc.perform(post("/api/admin/recipes")
                        .principal(adminAuth)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"id\":\"pho-bo\",\"servings\":\"2\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("BAD_REQUEST"));

        mvc.perform(put("/api/admin/recipes/pho-bo")
                        .principal(adminAuth)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"version\":\"0\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("BAD_REQUEST"));

        mvc.perform(post("/api/admin/recipes/pho-bo/status")
                        .principal(adminAuth)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"to\":\"approved\",\"version\":1.5}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("BAD_REQUEST"));

        mvc.perform(post("/api/admin/recipes")
                        .principal(adminAuth)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"id\":\"pho-bo\",\"steps\":\"single step\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("BAD_REQUEST"));

        assertThat(stub.calls).isEmpty();
    }

    @Test
    void previewEndpointReturnsPublicDtoOnlyWithNoStoreHeader() throws Exception {
        stub.headerRow = headerRow(
                "pho-bo",
                "Phở bò",
                "vi",
                2,
                RecipeStatus.DRAFT,
                "vietnamese",
                "Việt",
                "Vietnamese",
                "Bếp Việt",
                "https://example.com/pho",
                LocalDate.of(2026, 12, 18),
                "Ghi chú nội bộ cần ẩn ở preview",
                4L,
                Instant.parse("2026-12-18T10:00:00Z"));
        stub.ingredientRows = List.of(ingredientRow(0, "beef", "Thịt bò", "Beef", "200", "g", "gam", "g", "main", false));
        stub.stepRows = List.of(stepRow(0, "Nấu nước dùng."));

        MvcResult res = mvc.perform(get("/api/admin/recipes/pho-bo/preview"))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.id").value("pho-bo"))
                .andExpect(jsonPath("$.status").doesNotExist())
                .andExpect(jsonPath("$.reviewNotes").doesNotExist())
                .andExpect(jsonPath("$.version").doesNotExist())
                .andReturn();

        String body = res.getResponse().getContentAsString();
        assertThat(body).doesNotContain("Ghi chú nội bộ cần ẩn ở preview");
        JsonNode tree = objectMapper.readTree(body);
        assertThat(tree.fieldNames())
                .toIterable()
                .containsExactlyInAnyOrder(
                        "id", "title", "language", "servings", "cuisine", "ingredients", "steps", "source", "updatedAt");
    }

    @Test
    void enforcesBaselineStatusTransitionMatrixAndSlugRules() {
        assertThat(RecipeAdminService.isBaselineTransitionAllowed(RecipeStatus.DRAFT, RecipeStatus.APPROVED))
                .isTrue();
        assertThat(RecipeAdminService.isBaselineTransitionAllowed(RecipeStatus.APPROVED, RecipeStatus.WITHDRAWN))
                .isTrue();
        assertThat(RecipeAdminService.isBaselineTransitionAllowed(RecipeStatus.WITHDRAWN, RecipeStatus.DRAFT))
                .isTrue();

        assertThat(RecipeAdminService.isBaselineTransitionAllowed(RecipeStatus.WITHDRAWN, RecipeStatus.APPROVED))
                .isFalse();
        assertThat(RecipeAdminService.isBaselineTransitionAllowed(RecipeStatus.DRAFT, RecipeStatus.WITHDRAWN))
                .isFalse();
        assertThat(RecipeAdminService.isBaselineTransitionAllowed(RecipeStatus.APPROVED, RecipeStatus.DRAFT))
                .isFalse();
        assertThat(RecipeAdminService.isBaselineTransitionAllowed(RecipeStatus.DRAFT, RecipeStatus.DRAFT))
                .isFalse();
        assertThat(RecipeAdminService.isBaselineTransitionAllowed(RecipeStatus.APPROVED, RecipeStatus.APPROVED))
                .isFalse();
        assertThat(RecipeAdminService.isBaselineTransitionAllowed(RecipeStatus.WITHDRAWN, RecipeStatus.WITHDRAWN))
                .isFalse();

        assertThat(RecipeValidator.isValidSlug("pho-bo-1")).isTrue();
        assertThat(RecipeValidator.isValidSlug("abc")).isTrue();
        assertThat(RecipeValidator.isValidSlug("ab")).isFalse();
        assertThat(RecipeValidator.isValidSlug("Pho-Bo")).isFalse();
        assertThat(RecipeValidator.isValidSlug("pho_bo")).isFalse();
        assertThat(RecipeValidator.isValidSlug("pho bo")).isFalse();
        assertThat(RecipeValidator.isValidSlug("a".repeat(65))).isFalse();
    }

    @Test
    void sqlEcmaWhitespaceSetMatchesNameNormalizerAcrossAllUnicodeCodePoints() {
        List<Integer> actual = new ArrayList<>();
        for (int cp = 0; cp <= Character.MAX_CODE_POINT; cp++) {
            if (com.whattocook.catalog.NameNormalizer.isEcmaWhitespace(cp)) {
                actual.add(cp);
            }
        }
        assertThat(actual).containsExactly(
                0x0009, 0x000A, 0x000B, 0x000C, 0x000D,
                0x0020, 0x00A0, 0x1680,
                0x2000, 0x2001, 0x2002, 0x2003, 0x2004, 0x2005, 0x2006, 0x2007, 0x2008, 0x2009, 0x200A,
                0x2028, 0x2029, 0x202F, 0x205F, 0x3000, 0xFEFF);
    }

    @Test
    void createAggregatesSlugAndMultipleValidationErrorsBeforeTouchingDb() throws Exception {
        stub.catalogIds = List.of(
                catalogRow("C", "vietnamese"),
                catalogRow("I", "beef"),
                catalogRow("U", "g"));

        String badJson = """
                {
                  "id": "Bad_Slug",
                  "title": "",
                  "language": "fr",
                  "cuisineId": "unknown-cuisine",
                  "servings": 0,
                  "source": {
                    "title": "Src",
                    "url": "http://insecure.example",
                    "accessedOn": null
                  },
                  "reviewNotes": [],
                  "ingredients": [
                    { "ingredientId": "beef", "amountText": "0", "unitId": "g", "role": "main", "optional": false }
                  ],
                  "steps": ["Step 1"]
                }
                """;

        MvcResult res = mvc.perform(post("/api/admin/recipes")
                        .principal(adminAuth)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(badJson))
                .andExpect(status().isBadRequest())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"))
                .andReturn();

        JsonNode tree = objectMapper.readTree(res.getResponse().getContentAsString());
        List<String> fields = new ArrayList<>();
        tree.get("errors").forEach(e -> fields.add(e.get("field").asText()));
        assertThat(fields).contains("id", "title", "language", "cuisineId", "servings", "source.url", "ingredients[0].amountText");
        assertThat(stub.calls).isEmpty();
    }

    @Test
    void recipeTouchUpdatedAtAdvancesMonotonicallyAcrossSameOrEarlierClock() {
        Recipe recipe = new Recipe(
                "pho-bo",
                "Phở bò",
                "vi",
                "vietnamese",
                2,
                RecipeStatus.DRAFT,
                "Src",
                "https://example.com",
                null,
                null,
                List.of(),
                List.of("Step 1"));
        Instant initial = recipe.getUpdatedAt();
        assertThat(initial).isNotNull();

        recipe.changeStatus(RecipeStatus.APPROVED, initial);
        assertThat(recipe.getUpdatedAt()).isAfter(initial);

        Instant bumped = recipe.getUpdatedAt();
        recipe.changeStatus(RecipeStatus.WITHDRAWN, initial.minusSeconds(60));
        assertThat(recipe.getUpdatedAt()).isAfter(bumped);
    }

    private static CatalogIdProjection catalogRow(String kind, String id) {
        return new CatalogIdProjection() {
            @Override
            public String getKind() {
                return kind;
            }

            @Override
            public String getId() {
                return id;
            }
        };
    }

    private static AdminRecipeSummaryRow summaryRow(
            String id,
            String title,
            String status,
            String cuisineId,
            String cuisineNameVi,
            String cuisineNameEn,
            Instant updatedAt,
            long version) {
        return new AdminRecipeSummaryRow() {
            @Override public String getId() { return id; }
            @Override public String getTitle() { return title; }
            @Override public String getStatus() { return status; }
            @Override public String getCuisineId() { return cuisineId; }
            @Override public String getCuisineNameVi() { return cuisineNameVi; }
            @Override public String getCuisineNameEn() { return cuisineNameEn; }
            @Override public Instant getUpdatedAt() { return updatedAt; }
            @Override public Long getVersion() { return version; }
        };
    }

    private static AdminRecipeHeaderRow headerRow(
            String id,
            String title,
            String language,
            int servings,
            RecipeStatus status,
            String cuisineId,
            String cuisineNameVi,
            String cuisineNameEn,
            String sourceTitle,
            String sourceUrl,
            LocalDate sourceAccessedOn,
            String reviewNotes,
            long version,
            Instant updatedAt) {
        return new AdminRecipeHeaderRow() {
            @Override public String getId() { return id; }
            @Override public String getTitle() { return title; }
            @Override public String getLanguage() { return language; }
            @Override public Integer getServings() { return servings; }
            @Override public RecipeStatus getStatus() { return status; }
            @Override public String getCuisineId() { return cuisineId; }
            @Override public String getCuisineNameVi() { return cuisineNameVi; }
            @Override public String getCuisineNameEn() { return cuisineNameEn; }
            @Override public String getSourceTitle() { return sourceTitle; }
            @Override public String getSourceUrl() { return sourceUrl; }
            @Override public LocalDate getSourceAccessedOn() { return sourceAccessedOn; }
            @Override public String getReviewNotes() { return reviewNotes; }
            @Override public Long getVersion() { return version; }
            @Override public Instant getUpdatedAt() { return updatedAt; }
        };
    }

    private static PublicIngredientLineRow ingredientRow(
            int position,
            String ingredientId,
            String ingVi,
            String ingEn,
            String amountText,
            String unitId,
            String unitVi,
            String unitEn,
            String role,
            boolean optional) {
        return new PublicIngredientLineRow() {
            @Override public Integer getPosition() { return position; }
            @Override public String getIngredientId() { return ingredientId; }
            @Override public String getIngredientNameVi() { return ingVi; }
            @Override public String getIngredientNameEn() { return ingEn; }
            @Override public String getAmountText() { return amountText; }
            @Override public String getUnitId() { return unitId; }
            @Override public String getUnitNameVi() { return unitVi; }
            @Override public String getUnitNameEn() { return unitEn; }
            @Override public String getRole() { return role; }
            @Override public Boolean getOptional() { return optional; }
        };
    }

    private static PublicStepRow stepRow(int position, String content) {
        return new PublicStepRow() {
            @Override public Integer getPosition() { return position; }
            @Override public String getContent() { return content; }
        };
    }
}
