package com.whattocook.admin;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.SerializationFeature;
import com.whattocook.catalog.CatalogRepositories.CatalogCountsRow;
import com.whattocook.catalog.CatalogRepositories.UnitRepository;
import com.whattocook.common.ApiExceptionHandler;
import com.whattocook.recipe.RecipeAdminRepository;
import com.whattocook.recipe.RecipeAdminRepository.AdminRecipeSummaryRow;
import com.whattocook.recipe.RecipeAdminRepository.RecipeStatusCountRow;
import java.lang.reflect.Proxy;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.http.HttpHeaders;
import org.springframework.http.converter.json.Jackson2ObjectMapperBuilder;
import org.springframework.http.converter.json.MappingJackson2HttpMessageConverter;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

class AdminDashboardControllerTest {

    private static final Instant FIXED_NOW = Instant.parse("2026-12-20T15:45:12.123Z");

    private static final class StubState {
        List<RecipeStatusCountRow> statusRows = List.of();
        CatalogCountsRow catalogRow = catalogRow(0, 0, 0);
        List<AdminRecipeSummaryRow> recentRows = List.of();
        RuntimeException recipeFailure;
        RuntimeException catalogFailure;
        RuntimeException recentFailure;
        Integer lastRecentLimit;

        RecipeAdminRepository recipeRepo() {
            return (RecipeAdminRepository) Proxy.newProxyInstance(
                    RecipeAdminRepository.class.getClassLoader(),
                    new Class<?>[] {RecipeAdminRepository.class},
                    (proxy, method, args) -> {
                        if (method.getDeclaringClass() == Object.class) {
                            return switch (method.getName()) {
                                case "toString" -> "StubRecipeAdminRepository";
                                case "hashCode" -> System.identityHashCode(proxy);
                                case "equals" -> proxy == args[0];
                                default -> throw new UnsupportedOperationException(method.getName());
                            };
                        }
                        return switch (method.getName()) {
                            case "countRecipesByStatus" -> {
                                if (recipeFailure != null) throw recipeFailure;
                                yield statusRows;
                            }
                            case "findRecentAdminRecipes" -> {
                                lastRecentLimit = (Integer) args[0];
                                if (recentFailure != null) throw recentFailure;
                                yield recentRows;
                            }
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
                        if ("countCatalogItems".equals(method.getName())) {
                            if (catalogFailure != null) throw catalogFailure;
                            return catalogRow;
                        }
                        throw new UnsupportedOperationException("Unexpected: " + method.getName());
                    });
        }
    }

    private StubState state;
    private MockMvc mvc;

    @BeforeEach
    void setUp() {
        state = new StubState();
        mvc = buildMvc(AdminDashboardService.DEFAULT_RECENT_LIMIT);
    }

    private MockMvc buildMvc(int recentLimit) {
        AdminDashboardBlockReader reader = new AdminDashboardBlockReader(state.recipeRepo(), state.unitRepo());
        AdminDashboardService service =
                new AdminDashboardService(reader, Clock.fixed(FIXED_NOW, ZoneOffset.UTC), recentLimit);
        AdminDashboardController controller = new AdminDashboardController(service);
        ObjectMapper objectMapper = Jackson2ObjectMapperBuilder.json()
                .featuresToDisable(SerializationFeature.WRITE_DATES_AS_TIMESTAMPS)
                .build();
        return MockMvcBuilders.standaloneSetup(controller)
                .setControllerAdvice(new ApiExceptionHandler())
                .setMessageConverters(new MappingJackson2HttpMessageConverter(objectMapper))
                .build();
    }

    @Test
    void returnsAllFiveRecipeStatusesCatalogCountsBoundedRecentEditsAndNoStore() throws Exception {
        state.statusRows = List.of(
                statusRow("draft", 2),
                statusRow("pending_review", 3),
                statusRow("approved", 10),
                statusRow("rejected", 1));
        // withdrawn omitted from GROUP BY -> must default to 0
        state.catalogRow = catalogRow(42, 11, 5);
        List<AdminRecipeSummaryRow> fiveRows = new ArrayList<>();
        for (int i = 1; i <= 5; i++) {
            fiveRows.add(summaryRow(
                    "mon-" + i,
                    "Món " + i,
                    i == 1 ? "pending_review" : "approved",
                    "vietnamese",
                    "Việt Nam",
                    "Vietnamese",
                    Instant.parse("2026-12-20T1" + i + ":00:00Z")));
        }
        state.recentRows = fiveRows;

        MvcResult result = mvc.perform(get("/api/admin/dashboard"))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.generatedAt").value(FIXED_NOW.toString()))
                .andExpect(jsonPath("$.timezone").value("Asia/Ho_Chi_Minh"))
                .andExpect(jsonPath("$.recipes.status").value("ok"))
                .andExpect(jsonPath("$.recipes.data.draft").value(2))
                .andExpect(jsonPath("$.recipes.data.pendingReview").value(3))
                .andExpect(jsonPath("$.recipes.data.approved").value(10))
                .andExpect(jsonPath("$.recipes.data.rejected").value(1))
                .andExpect(jsonPath("$.recipes.data.withdrawn").value(0))
                .andExpect(jsonPath("$.recipes.data.total").value(16))
                .andExpect(jsonPath("$.recipes.data.pendingCount").value(3))
                .andExpect(jsonPath("$.catalog.status").value("ok"))
                .andExpect(jsonPath("$.catalog.data.ingredients").value(42))
                .andExpect(jsonPath("$.catalog.data.units").value(11))
                .andExpect(jsonPath("$.catalog.data.cuisines").value(5))
                .andExpect(jsonPath("$.recentEdits.status").value("ok"))
                .andExpect(jsonPath("$.recentEdits.data.length()").value(5))
                .andExpect(jsonPath("$.recentEdits.data[0].id").value("mon-1"))
                .andExpect(jsonPath("$.recentEdits.data[0].cuisine.name.vi").value("Việt Nam"))
                .andExpect(jsonPath("$.views.status").value("unavailable"))
                .andExpect(jsonPath("$.views.windowDays").value(7))
                .andExpect(jsonPath("$.views.timezone").value("Asia/Ho_Chi_Minh"))
                .andReturn();

        assertThat(state.lastRecentLimit).isEqualTo(5);
        String body = result.getResponse().getContentAsString();
        assertThat(body).doesNotContain("reviewNotes", "password", "email", "steps");
    }

    @Test
    void returnsRealZeroSnapshotWhenDatabaseIsEmpty() throws Exception {
        mvc.perform(get("/api/admin/dashboard"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.recipes.status").value("ok"))
                .andExpect(jsonPath("$.recipes.data.total").value(0))
                .andExpect(jsonPath("$.recipes.data.pendingCount").value(0))
                .andExpect(jsonPath("$.catalog.status").value("ok"))
                .andExpect(jsonPath("$.catalog.data.ingredients").value(0))
                .andExpect(jsonPath("$.recentEdits.status").value("ok"))
                .andExpect(jsonPath("$.recentEdits.data").isEmpty())
                .andExpect(jsonPath("$.views.status").value("unavailable"));
    }

    @Test
    void isolatesSingleBlockFailureWithoutReturningFalseZerosOrBreakingOtherBlocks() throws Exception {
        state.statusRows = List.of(statusRow("approved", 4), statusRow("pending_review", 2));
        state.catalogRow = catalogRow(18, 7, 3);
        state.recentRows = List.of(summaryRow(
                "pho-bo", "Phở bò", "approved", "vietnamese", "Việt Nam", "Vietnamese", FIXED_NOW));

        state.recipeFailure = new DataAccessResourceFailureException("db down for recipes");
        mvc.perform(get("/api/admin/dashboard"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.recipes.status").value("error"))
                .andExpect(jsonPath("$.recipes.data").doesNotExist())
                .andExpect(jsonPath("$.catalog.status").value("ok"))
                .andExpect(jsonPath("$.catalog.data.ingredients").value(18))
                .andExpect(jsonPath("$.recentEdits.status").value("ok"))
                .andExpect(jsonPath("$.recentEdits.data[0].id").value("pho-bo"))
                .andExpect(jsonPath("$.views.status").value("unavailable"));

        state.recipeFailure = null;
        state.catalogFailure = new DataAccessResourceFailureException("db down for catalog");
        mvc.perform(get("/api/admin/dashboard"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.recipes.status").value("ok"))
                .andExpect(jsonPath("$.recipes.data.approved").value(4))
                .andExpect(jsonPath("$.catalog.status").value("error"))
                .andExpect(jsonPath("$.catalog.data").doesNotExist())
                .andExpect(jsonPath("$.recentEdits.status").value("ok"));

        state.catalogFailure = null;
        state.recentFailure = new DataAccessResourceFailureException("db down for recent");
        mvc.perform(get("/api/admin/dashboard"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.recipes.status").value("ok"))
                .andExpect(jsonPath("$.catalog.status").value("ok"))
                .andExpect(jsonPath("$.recentEdits.status").value("error"))
                .andExpect(jsonPath("$.recentEdits.data").doesNotExist());
    }

    @Test
    void rejectsInvalidRecentLimitConfiguration() {
        AdminDashboardBlockReader reader = new AdminDashboardBlockReader(state.recipeRepo(), state.unitRepo());
        Clock clock = Clock.fixed(FIXED_NOW, ZoneOffset.UTC);
        assertThatThrownBy(() -> new AdminDashboardService(reader, clock, 0))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new AdminDashboardService(reader, clock, 21))
                .isInstanceOf(IllegalArgumentException.class);
    }

    private static RecipeStatusCountRow statusRow(String status, long count) {
        return new RecipeStatusCountRow() {
            @Override
            public String getStatus() {
                return status;
            }

            @Override
            public long getCount() {
                return count;
            }
        };
    }

    private static CatalogCountsRow catalogRow(long ingredients, long units, long cuisines) {
        return new CatalogCountsRow() {
            @Override
            public long getIngredients() {
                return ingredients;
            }

            @Override
            public long getUnits() {
                return units;
            }

            @Override
            public long getCuisines() {
                return cuisines;
            }
        };
    }

    private static AdminRecipeSummaryRow summaryRow(
            String id,
            String title,
            String status,
            String cuisineId,
            String cuisineVi,
            String cuisineEn,
            Instant updatedAt) {
        return new AdminRecipeSummaryRow() {
            @Override
            public String getId() {
                return id;
            }

            @Override
            public String getTitle() {
                return title;
            }

            @Override
            public String getStatus() {
                return status;
            }

            @Override
            public String getCuisineId() {
                return cuisineId;
            }

            @Override
            public String getCuisineNameVi() {
                return cuisineVi;
            }

            @Override
            public String getCuisineNameEn() {
                return cuisineEn;
            }

            @Override
            public Instant getUpdatedAt() {
                return updatedAt;
            }

            @Override
            public Long getVersion() {
                return 1L;
            }
        };
    }
}
