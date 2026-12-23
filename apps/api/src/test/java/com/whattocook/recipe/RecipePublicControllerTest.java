package com.whattocook.recipe;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.SerializationFeature;
import com.whattocook.common.ApiExceptionHandler;
import com.whattocook.recipe.RecipeRepository.ApprovedIdRow;
import com.whattocook.recipe.RecipeRepository.PublicIngredientLineRow;
import com.whattocook.recipe.RecipeRepository.PublicRecipeHeaderRow;
import com.whattocook.recipe.RecipeRepository.PublicStepRow;
import java.lang.reflect.Method;
import java.lang.reflect.Proxy;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import org.antlr.v4.runtime.BaseErrorListener;
import org.antlr.v4.runtime.RecognitionException;
import org.antlr.v4.runtime.Recognizer;
import org.hibernate.grammars.hql.HqlLexer;
import org.hibernate.grammars.hql.HqlParser;
import org.hibernate.query.hql.internal.HqlParseTreeBuilder;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.data.jpa.repository.Query;
import org.springframework.http.HttpHeaders;
import org.springframework.http.converter.json.Jackson2ObjectMapperBuilder;
import org.springframework.http.converter.json.MappingJackson2HttpMessageConverter;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.security.web.firewall.RequestRejectedException;
import org.springframework.security.web.firewall.StrictHttpFirewall;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.ErrorResponseException;
import org.springframework.web.util.UriUtils;
import java.nio.charset.StandardCharsets;

class RecipePublicControllerTest {

    private record RepoCall(String method, List<Object> args) {}

    private static final class StubRepoState {
        final List<RepoCall> calls = new ArrayList<>();
        final Map<String, PublicRecipeHeaderRow> approvedHeaders = new HashMap<>();
        final Map<String, List<PublicIngredientLineRow>> approvedIngredients = new HashMap<>();
        final Map<String, List<PublicStepRow>> approvedSteps = new HashMap<>();
        List<ApprovedIdRow> approvedIds = List.of();

        RecipeRepository proxy() {
            return (RecipeRepository) Proxy.newProxyInstance(
                    RecipeRepository.class.getClassLoader(),
                    new Class<?>[] {RecipeRepository.class},
                    (proxy, method, args) -> {
                        if (method.getDeclaringClass() == Object.class) {
                            return switch (method.getName()) {
                                case "toString" -> "StubRecipeRepository";
                                case "hashCode" -> System.identityHashCode(proxy);
                                case "equals" -> proxy == args[0];
                                default -> throw new UnsupportedOperationException(method.getName());
                            };
                        }
                        List<Object> argList = args == null ? List.of() : List.of(args);
                        calls.add(new RepoCall(method.getName(), argList));
                        return switch (method.getName()) {
                            case "findApprovedIds" -> {
                                assertThat(args[0]).isEqualTo(RecipeStatus.APPROVED);
                                yield approvedIds;
                            }
                            case "findPublicHeaderByIdAndStatus" -> {
                                assertThat(args[1]).isEqualTo(RecipeStatus.APPROVED);
                                yield Optional.ofNullable(approvedHeaders.get((String) args[0]));
                            }
                            case "findPublicIngredientsByRecipeIdAndStatus" -> {
                                assertThat(args[1]).isEqualTo(RecipeStatus.APPROVED);
                                yield approvedIngredients.getOrDefault((String) args[0], List.of());
                            }
                            case "findPublicStepsByRecipeIdAndStatus" -> {
                                assertThat(args[1]).isEqualTo("approved");
                                yield approvedSteps.getOrDefault((String) args[0], List.of());
                            }
                            default -> throw new UnsupportedOperationException("Unexpected call: " + method.getName());
                        };
                    });
        }
    }

    private ObjectMapper objectMapper;
    private StubRepoState repoState;
    private MockMvc mvc;

    @BeforeEach
    void setUp() {
        objectMapper = Jackson2ObjectMapperBuilder.json()
                .featuresToDisable(SerializationFeature.WRITE_DATES_AS_TIMESTAMPS)
                .build();
        repoState = new StubRepoState();
        RecipePublicService service = new RecipePublicService(repoState.proxy());
        RecipePublicController controller = new RecipePublicController(service);
        mvc = MockMvcBuilders.standaloneSetup(controller)
                .setControllerAdvice(new ApiExceptionHandler())
                .setMessageConverters(new MappingJackson2HttpMessageConverter(objectMapper))
                .build();
    }

    @Test
    void returnsApprovedRecipeDetailWithVerbatimAmountTextOrderedPositionsNullableUnitAndNoStore() throws Exception {
        String id = "tomato-egg-stir-fry";
        String rawVerbatimAmount = "  Theo\u00A0thích — 1 cu\u0309 nho\u0309 ";
        repoState.approvedHeaders.put(
                id,
                headerRow(
                        id,
                        "Trứng xào cà chua",
                        "vi",
                        2,
                        "vietnamese",
                        "Việt",
                        "Vietnamese",
                        "Bếp Gia Đình",
                        "https://example.com/tomato-egg",
                        LocalDate.of(2026, 12, 15),
                        Instant.parse("2026-12-17T10:20:30Z")));
        repoState.approvedIngredients.put(
                id,
                List.of(
                        ingredientRow(10, "scallion", "Hành lá", "Scallion", rawVerbatimAmount, null, null, null, "secondary", true),
                        ingredientRow(1, "egg", "Trứng", "Egg", "3", "piece", "quả", "piece", "main", false),
                        ingredientRow(2, "tomato", "Cà chua", "Tomato", "5–6", "piece", "quả", "piece", "main", false)));
        repoState.approvedSteps.put(
                id,
                List.of(
                        stepRow(5, "Rắc hành lá và tắt bếp."),
                        stepRow(1, "Đánh trứng, xào cà chua mềm.")));

        String body = mvc.perform(get("/api/public/recipes/{id}", id))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.id").value(id))
                .andExpect(jsonPath("$.title").value("Trứng xào cà chua"))
                .andExpect(jsonPath("$.language").value("vi"))
                .andExpect(jsonPath("$.servings").value(2))
                .andExpect(jsonPath("$.cuisine.id").value("vietnamese"))
                .andExpect(jsonPath("$.cuisine.name.vi").value("Việt"))
                .andExpect(jsonPath("$.cuisine.name.en").value("Vietnamese"))
                .andExpect(jsonPath("$.ingredients.length()").value(3))
                .andExpect(jsonPath("$.ingredients[0].position").value(1))
                .andExpect(jsonPath("$.ingredients[0].ingredient.id").value("egg"))
                .andExpect(jsonPath("$.ingredients[0].ingredient.name.vi").value("Trứng"))
                .andExpect(jsonPath("$.ingredients[0].ingredient.name.en").value("Egg"))
                .andExpect(jsonPath("$.ingredients[0].amountText").value("3"))
                .andExpect(jsonPath("$.ingredients[0].unit.id").value("piece"))
                .andExpect(jsonPath("$.ingredients[0].unit.name.vi").value("quả"))
                .andExpect(jsonPath("$.ingredients[0].unit.name.en").value("piece"))
                .andExpect(jsonPath("$.ingredients[0].role").value("main"))
                .andExpect(jsonPath("$.ingredients[0].optional").value(false))
                .andExpect(jsonPath("$.ingredients[1].position").value(2))
                .andExpect(jsonPath("$.ingredients[1].amountText").value("5–6"))
                .andExpect(jsonPath("$.ingredients[2].position").value(10))
                .andExpect(jsonPath("$.ingredients[2].ingredient.id").value("scallion"))
                .andExpect(jsonPath("$.ingredients[2].amountText").value(rawVerbatimAmount))
                .andExpect(jsonPath("$.ingredients[2].unit").value((Object) null))
                .andExpect(jsonPath("$.ingredients[2].role").value("secondary"))
                .andExpect(jsonPath("$.ingredients[2].optional").value(true))
                .andExpect(jsonPath("$.steps.length()").value(2))
                .andExpect(jsonPath("$.steps[0].position").value(1))
                .andExpect(jsonPath("$.steps[0].content").value("Đánh trứng, xào cà chua mềm."))
                .andExpect(jsonPath("$.steps[1].position").value(5))
                .andExpect(jsonPath("$.steps[1].content").value("Rắc hành lá và tắt bếp."))
                .andExpect(jsonPath("$.source.title").value("Bếp Gia Đình"))
                .andExpect(jsonPath("$.source.url").value("https://example.com/tomato-egg"))
                .andExpect(jsonPath("$.source.accessedOn").value("2026-12-15"))
                .andExpect(jsonPath("$.updatedAt").value("2026-12-17T10:20:30Z"))
                .andExpect(jsonPath("$..reviewNotes").doesNotExist())
                .andExpect(jsonPath("$..status").doesNotExist())
                .andExpect(jsonPath("$..version").doesNotExist())
                .andExpect(jsonPath("$..email").doesNotExist())
                .andReturn()
                .getResponse()
                .getContentAsString();

        assertThat(repoState.calls).hasSize(3);
        JsonNode root = objectMapper.readTree(body);
        assertThat(directFieldNames(root))
                .containsExactlyInAnyOrder(
                        "id", "title", "language", "servings", "cuisine", "ingredients", "steps", "source", "updatedAt");
        assertThat(directFieldNames(root.get("cuisine"))).containsExactlyInAnyOrder("id", "name");
        assertThat(directFieldNames(root.get("cuisine").get("name"))).containsExactlyInAnyOrder("vi", "en");
        assertThat(directFieldNames(root.get("ingredients").get(0)))
                .containsExactlyInAnyOrder("position", "ingredient", "amountText", "unit", "role", "optional");
        assertThat(directFieldNames(root.get("steps").get(0))).containsExactlyInAnyOrder("position", "content");
        assertThat(directFieldNames(root.get("source"))).containsExactlyInAnyOrder("title", "url", "accessedOn");
        assertThat(collectAllFieldNames(root))
                .doesNotContain("reviewNotes", "review_notes", "status", "version", "email", "createdAt", "audit");

        // Khi tất cả cột source_* đều null (fixture SQL tối giản) -> source là null nhưng vẫn giữ đúng schema khóa
        repoState.calls.clear();
        repoState.approvedHeaders.put(
                "no-source",
                headerRow(
                        "no-source",
                        "Món tối giản",
                        "en",
                        1,
                        "vietnamese",
                        "Việt",
                        "Vietnamese",
                        null,
                        null,
                        null,
                        Instant.parse("2026-12-17T11:00:00Z")));
        mvc.perform(get("/api/public/recipes/{id}", "no-source"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.source").value((Object) null));
    }

    @Test
    void returnsIdentical404NotFoundWithNoStoreForMissingNonApprovedAndInvalidIdsWithoutEchoingSlug() throws Exception {
        String boundary64Emoji = "\uD83E\uDD5A".repeat(64); // 64 Unicode code points (128 UTF-16 chars)
        String overlong65Emoji = "\uD83E\uDD5A".repeat(65);
        String ecmaSpaces = "\t\n\u000B\f\r \u00A0\u2000\u2028\u2029\u3000\uFEFF";

        List<String> repoLookupsThatReturnEmpty =
                List.of("draft-hidden", "withdrawn-hidden", "unknown-recipe-id", boundary64Emoji);
        List<String> rejectedBeforeRepo = List.of("   ", ecmaSpaces, "a".repeat(65), overlong65Emoji, "bad\0id");

        String baseline404Body = null;
        for (String id : repoLookupsThatReturnEmpty) {
            repoState.calls.clear();
            MvcResult res = mvc.perform(get("/api/public/recipes/{id}", id))
                    .andExpect(status().isNotFound())
                    .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                    .andExpect(jsonPath("$.code").value("NOT_FOUND"))
                    .andExpect(jsonPath("$.instance").value("/api/public/recipes"))
                    .andExpect(jsonPath("$.trace").doesNotExist())
                    .andExpect(jsonPath("$..reviewNotes").doesNotExist())
                    .andExpect(jsonPath("$..version").doesNotExist())
                    .andExpect(jsonPath("$..email").doesNotExist())
                    .andReturn();
            assertThat(repoState.calls)
                    .extracting(RepoCall::method)
                    .containsExactly("findPublicHeaderByIdAndStatus");
            String body = res.getResponse().getContentAsString();
            assertThat(body).doesNotContain(id);
            if (baseline404Body == null) {
                baseline404Body = body;
            } else {
                assertThat(body).isEqualTo(baseline404Body);
            }
        }

        for (String invalidId : rejectedBeforeRepo) {
            repoState.calls.clear();
            String body = mvc.perform(get("/api/public/recipes/{id}", invalidId))
                    .andExpect(status().isNotFound())
                    .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                    .andExpect(jsonPath("$.code").value("NOT_FOUND"))
                    .andReturn()
                    .getResponse()
                    .getContentAsString();
            assertThat(repoState.calls).isEmpty();
            assertThat(body).isEqualTo(baseline404Body);
        }

        // Phòng thủ chiều sâu: gọi trực tiếp service với ID không hợp lệ cũng ném cùng 404 NOT_FOUND và 0 repo call
        RecipePublicService directService = new RecipePublicService(repoState.proxy());
        for (String invalidId : List.of("", "   ", "bad\0id", "a".repeat(65))) {
            assertThatThrownBy(() -> directService.getApprovedRecipe(invalidId))
                    .isInstanceOf(ErrorResponseException.class);
        }
        assertThat(repoState.calls).isEmpty();

        // Kiểm StrictHttpFirewall của Spring Security chấp nhận mọi path hợp lệ/biên dùng ở IT và chặn NUL byte
        StrictHttpFirewall firewall = new StrictHttpFirewall();
        for (String allowedSegment : List.of(
                "tomato-egg-nfd-ca\u0300", "   ", "\u00A0\u3000", "x".repeat(65), "\uD83E\uDD5A".repeat(65))) {
            String encoded = "/api/public/recipes/" + UriUtils.encodePathSegment(allowedSegment, StandardCharsets.UTF_8);
            MockHttpServletRequest req = new MockHttpServletRequest("GET", encoded);
            req.setServletPath("/api/public/recipes/" + allowedSegment);
            assertThat(firewall.getFirewalledRequest(req)).isNotNull();
        }
        MockHttpServletRequest nulReq = new MockHttpServletRequest("GET", "/api/public/recipes/bad%00id");
        nulReq.setServletPath("/api/public/recipes/bad\0id");
        assertThatThrownBy(() -> firewall.getFirewalledRequest(nulReq))
                .isInstanceOf(RequestRejectedException.class);
    }

    @Test
    void returnsApprovedIdsOnlyWithExactIdShapeAndNoStore() throws Exception {
        mvc.perform(get("/api/public/recipes/ids"))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$").isEmpty());
        assertThat(repoState.calls).extracting(RepoCall::method).containsExactly("findApprovedIds");

        repoState.calls.clear();
        repoState.approvedIds = List.of(
                idRow("canh-ca-chua"),
                idRow("kimchi-stew"));

        String body = mvc.perform(get("/api/public/recipes/ids"))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.length()").value(2))
                .andExpect(jsonPath("$[0].id").value("canh-ca-chua"))
                .andExpect(jsonPath("$[1].id").value("kimchi-stew"))
                .andExpect(jsonPath("$..reviewNotes").doesNotExist())
                .andExpect(jsonPath("$..status").doesNotExist())
                .andExpect(jsonPath("$..version").doesNotExist())
                .andExpect(jsonPath("$..title").doesNotExist())
                .andExpect(jsonPath("$..email").doesNotExist())
                .andReturn()
                .getResponse()
                .getContentAsString();

        assertThat(repoState.calls).extracting(RepoCall::method).containsExactly("findApprovedIds");
        JsonNode arr = objectMapper.readTree(body);
        for (JsonNode item : arr) {
            assertThat(directFieldNames(item)).containsExactly("id");
        }
    }

    @Test
    void validatesAllRecipeRepositoryJpqlSyntaxAndApprovedStatusFilters() {
        int checkedQueries = 0;
        for (Method method : RecipeRepository.class.getDeclaredMethods()) {
            Query query = method.getAnnotation(Query.class);
            if (query == null) {
                continue;
            }
            checkedQueries++;
            String sqlOrHql = query.value();
            assertThat(sqlOrHql.toLowerCase(Locale.ROOT))
                    .as(method.getName())
                    .contains(":status")
                    .contains("not exists")
                    .contains("post")
                    .doesNotContain("reviewnotes", "review_notes", "version");

            if (!query.nativeQuery()) {
                List<String> syntaxErrors = new ArrayList<>();
                BaseErrorListener failFast = new BaseErrorListener() {
                    @Override
                    public void syntaxError(
                            Recognizer<?, ?> recognizer,
                            Object offendingSymbol,
                            int line,
                            int charPositionInLine,
                            String msg,
                            RecognitionException e) {
                        syntaxErrors.add(line + ":" + charPositionInLine + " " + msg);
                    }
                };
                HqlLexer lexer = HqlParseTreeBuilder.INSTANCE.buildHqlLexer(sqlOrHql);
                lexer.removeErrorListeners();
                lexer.addErrorListener(failFast);
                HqlParser parser = HqlParseTreeBuilder.INSTANCE.buildHqlParser(sqlOrHql, lexer);
                parser.removeErrorListeners();
                parser.addErrorListener(failFast);
                parser.statement();
                assertThat(syntaxErrors).as("HQL syntax for " + method.getName()).isEmpty();
            }
        }
        assertThat(checkedQueries).isEqualTo(8);
    }

    private static ApprovedIdRow idRow(String id) {
        return () -> id;
    }

    private static PublicRecipeHeaderRow headerRow(
            String id,
            String title,
            String language,
            int servings,
            String cuisineId,
            String cuisineVi,
            String cuisineEn,
            String sourceTitle,
            String sourceUrl,
            LocalDate accessedOn,
            Instant updatedAt) {
        return new PublicRecipeHeaderRow() {
            @Override
            public String getId() {
                return id;
            }

            @Override
            public String getTitle() {
                return title;
            }

            @Override
            public String getLanguage() {
                return language;
            }

            @Override
            public Integer getServings() {
                return servings;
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
            public String getSourceTitle() {
                return sourceTitle;
            }

            @Override
            public String getSourceUrl() {
                return sourceUrl;
            }

            @Override
            public LocalDate getSourceAccessedOn() {
                return accessedOn;
            }

            @Override
            public Instant getUpdatedAt() {
                return updatedAt;
            }
        };
    }

    private static PublicIngredientLineRow ingredientRow(
            int position,
            String ingredientId,
            String ingredientVi,
            String ingredientEn,
            String amountText,
            String unitId,
            String unitVi,
            String unitEn,
            String role,
            boolean optional) {
        return new PublicIngredientLineRow() {
            @Override
            public Integer getPosition() {
                return position;
            }

            @Override
            public String getIngredientId() {
                return ingredientId;
            }

            @Override
            public String getIngredientNameVi() {
                return ingredientVi;
            }

            @Override
            public String getIngredientNameEn() {
                return ingredientEn;
            }

            @Override
            public String getAmountText() {
                return amountText;
            }

            @Override
            public String getUnitId() {
                return unitId;
            }

            @Override
            public String getUnitNameVi() {
                return unitVi;
            }

            @Override
            public String getUnitNameEn() {
                return unitEn;
            }

            @Override
            public String getRole() {
                return role;
            }

            @Override
            public Boolean getOptional() {
                return optional;
            }
        };
    }

    private static PublicStepRow stepRow(int position, String content) {
        return new PublicStepRow() {
            @Override
            public Integer getPosition() {
                return position;
            }

            @Override
            public String getContent() {
                return content;
            }
        };
    }

    private static List<String> directFieldNames(JsonNode node) {
        List<String> names = new ArrayList<>();
        node.fieldNames().forEachRemaining(names::add);
        return names;
    }

    private static Set<String> collectAllFieldNames(JsonNode node) {
        Set<String> keys = new LinkedHashSet<>();
        if (node == null) {
            return keys;
        }
        if (node.isObject()) {
            node.fieldNames().forEachRemaining(name -> {
                keys.add(name);
                keys.addAll(collectAllFieldNames(node.get(name)));
            });
        } else if (node.isArray()) {
            for (JsonNode child : node) {
                keys.addAll(collectAllFieldNames(child));
            }
        }
        return keys;
    }
}
