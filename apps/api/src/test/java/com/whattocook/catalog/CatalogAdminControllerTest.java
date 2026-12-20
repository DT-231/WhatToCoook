package com.whattocook.catalog;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.SerializationFeature;
import com.whattocook.audit.AuditService;
import com.whattocook.catalog.CatalogAdminTxService.CatalogKind;
import com.whattocook.catalog.CatalogRepositories.CuisineRepository;
import com.whattocook.catalog.CatalogRepositories.IngredientRepository;
import com.whattocook.catalog.CatalogRepositories.UnitRepository;
import com.whattocook.common.ApiExceptionHandler;
import jakarta.persistence.EntityManager;
import jakarta.persistence.OptimisticLockException;
import jakarta.persistence.PersistenceException;
import jakarta.persistence.RollbackException;
import java.lang.reflect.Proxy;
import java.sql.SQLException;
import java.util.List;
import org.hibernate.exception.ConstraintViolationException;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.converter.json.Jackson2ObjectMapperBuilder;
import org.springframework.http.converter.json.MappingJackson2HttpMessageConverter;
import org.springframework.security.authentication.TestingAuthenticationToken;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.transaction.TransactionSystemException;
import org.springframework.web.ErrorResponseException;

class CatalogAdminControllerTest {

    private MockMvc mvc;
    private TestingAuthenticationToken adminAuth;

    @BeforeEach
    void setUp() {
        ObjectMapper mapper = Jackson2ObjectMapperBuilder.json()
                .featuresToDisable(SerializationFeature.WRITE_DATES_AS_TIMESTAMPS)
                .build();
        IngredientRepository ingRepo = stubRepo(IngredientRepository.class);
        UnitRepository unitRepo = stubRepo(UnitRepository.class);
        CuisineRepository cuisineRepo = stubRepo(CuisineRepository.class);
        EntityManager em = stubEntityManager();
        AuditService auditService = new AuditService(em);
        CatalogAdminTxService txService = new CatalogAdminTxService(
                ingRepo,
                unitRepo,
                cuisineRepo,
                new CatalogValidator(),
                auditService,
                em,
                mapper);
        CatalogAdminController controller = new CatalogAdminController(new CatalogAdminService(txService));
        mvc = MockMvcBuilders.standaloneSetup(controller)
                .setControllerAdvice(new ApiExceptionHandler())
                .setMessageConverters(new MappingJackson2HttpMessageConverter(mapper))
                .build();
        adminAuth = new TestingAuthenticationToken("po-admin", "n/a", "ROLE_ADMIN");
    }

    @Test
    void validatesPaginationAndQueryBounds() throws Exception {
        mvc.perform(get("/api/admin/ingredients").param("page", "-1").principal(adminAuth))
                .andExpect(status().isBadRequest())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"))
                .andExpect(jsonPath("$.errors[0].field").value("page"));

        mvc.perform(get("/api/admin/units").param("size", "101").principal(adminAuth))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"))
                .andExpect(jsonPath("$.errors[0].field").value("size"))
                .andExpect(jsonPath("$.errors[0].code").value("LIMIT_EXCEEDED"));

        mvc.perform(get("/api/admin/cuisines")
                        .param("page", "107374183")
                        .param("size", "20")
                        .principal(adminAuth))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"))
                .andExpect(jsonPath("$.errors[0].field").value("page"))
                .andExpect(jsonPath("$.errors[0].code").value("LIMIT_EXCEEDED"));

        mvc.perform(get("/api/admin/units").param("q", "a".repeat(101)).principal(adminAuth))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("q"))
                .andExpect(jsonPath("$.errors[0].code").value("TOO_LONG"));
    }

    @Test
    void rejectsStrictJsonTypeCoercionAndInvalidVersionOrSlug() throws Exception {
        mvc.perform(post("/api/admin/ingredients")
                        .principal(adminAuth)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "id": "pork",
                                  "name": { "vi": "Thịt heo", "en": "Pork" },
                                  "aliases": [],
                                  "defaultAvailable": "true"
                                }
                                """))
                .andExpect(status().isBadRequest());

        mvc.perform(post("/api/admin/units")
                        .principal(adminAuth)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "id": "Bad Slug!",
                                  "name": { "vi": "gam", "en": "gram" }
                                }
                                """))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"))
                .andExpect(jsonPath("$.errors[0].field").value("id"))
                .andExpect(jsonPath("$.errors[0].code").value("INVALID_ID"));

        mvc.perform(put("/api/admin/cuisines/vietnamese")
                        .principal(adminAuth)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "id": "korean",
                                  "name": { "vi": "Việt", "en": "Vietnamese" }
                                }
                                """))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"))
                .andExpect(jsonPath("$.errors[0].field").value("version"))
                .andExpect(jsonPath("$.errors[1].field").value("id"));

        mvc.perform(delete("/api/admin/ingredients/   ").principal(adminAuth))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("NOT_FOUND"));
    }

    @Test
    void mapsCommitTimeForeignKeyViolationToInUseAndNeverDisguisesAuditErrors() {
        SQLException fkSqlEx = new SQLException(
                "update or delete on table \"ingredient\" violates foreign key constraint \"recipe_ingredient_ingredient_id_fkey\"",
                "23503");
        ConstraintViolationException cve = new ConstraintViolationException(
                "could not execute statement", fkSqlEx, "recipe_ingredient_ingredient_id_fkey");
        TransactionSystemException commitFkEx = new TransactionSystemException(
                "Could not commit JPA transaction",
                new RollbackException("Commit failed", new PersistenceException(cve)));

        CatalogAdminTxService fkStubTx = new CatalogAdminTxService(
                stubRepo(IngredientRepository.class),
                stubRepo(UnitRepository.class),
                stubRepo(CuisineRepository.class),
                new CatalogValidator(),
                new AuditService(stubEntityManager()),
                stubEntityManager(),
                new ObjectMapper()) {
            @Override
            public void deleteInTransaction(CatalogKind kind, String actor, String id) {
                throw commitFkEx;
            }

            @Override
            public long countDistinctRecipesInNewTx(CatalogKind kind, String id) {
                return 3L;
            }
        };

        CatalogAdminService svc = new CatalogAdminService(fkStubTx);
        assertThatThrownBy(() -> svc.deleteIngredient("po", "pork"))
                .isInstanceOf(ErrorResponseException.class)
                .satisfies(ex -> {
                    ErrorResponseException ere = (ErrorResponseException) ex;
                    assertThat(ere.getStatusCode().value()).isEqualTo(409);
                    assertThat(ere.getBody().getProperties()).containsEntry("code", "IN_USE");
                    assertThat(ere.getBody().getProperties()).containsEntry("recipeCount", 3L);
                });

        // Arbitrary DB / audit errors (non-23503 or unrelated constraint) must propagate, never IN_USE
        DataIntegrityViolationException auditDbEx = new DataIntegrityViolationException(
                "null value in column \"actor\" of relation \"audit_log\" violates not-null constraint",
                new ConstraintViolationException(
                        "not null",
                        new SQLException("null value in audit_log", "23502"),
                        "audit_log_actor_not_null"));
        CatalogAdminTxService auditFailTx = new CatalogAdminTxService(
                stubRepo(IngredientRepository.class),
                stubRepo(UnitRepository.class),
                stubRepo(CuisineRepository.class),
                new CatalogValidator(),
                new AuditService(stubEntityManager()),
                stubEntityManager(),
                new ObjectMapper()) {
            @Override
            public void deleteInTransaction(CatalogKind kind, String actor, String id) {
                throw auditDbEx;
            }
        };
        CatalogAdminService auditFailSvc = new CatalogAdminService(auditFailTx);
        assertThatThrownBy(() -> auditFailSvc.deleteIngredient("po", "pork"))
                .isSameAs(auditDbEx);

        // Optimistic lock conflict on delete (flush or commit) maps to 409 STALE_VERSION, never 500 or IN_USE
        TransactionSystemException commitStaleEx = new TransactionSystemException(
                "Could not commit JPA transaction",
                new RollbackException("Commit failed", new OptimisticLockException("Row updated concurrently")));
        CatalogAdminTxService staleDeleteTx = new CatalogAdminTxService(
                stubRepo(IngredientRepository.class),
                stubRepo(UnitRepository.class),
                stubRepo(CuisineRepository.class),
                new CatalogValidator(),
                new AuditService(stubEntityManager()),
                stubEntityManager(),
                new ObjectMapper()) {
            @Override
            public void deleteInTransaction(CatalogKind kind, String actor, String id) {
                throw commitStaleEx;
            }
        };
        CatalogAdminService staleDeleteSvc = new CatalogAdminService(staleDeleteTx);
        assertThatThrownBy(() -> staleDeleteSvc.deleteUnit("po", "tbsp"))
                .isInstanceOf(ErrorResponseException.class)
                .satisfies(ex -> {
                    ErrorResponseException ere = (ErrorResponseException) ex;
                    assertThat(ere.getStatusCode().value()).isEqualTo(409);
                    assertThat(ere.getBody().getProperties()).containsEntry("code", "STALE_VERSION");
                    assertThat(ere.getBody().getProperties()).doesNotContainKey("recipeCount");
                });
    }

    @Test
    void cleanAndDedupeAliasesTrimsAndDeduplicatesByNormalizedAndLowercaseKey() {
        List<String> cleaned = CatalogAdminTxService.cleanAndDedupeAliases(
                List.of("  heo  ", "Heo", "LỢN", "lơ\u0323n", "  thịt\u00A0heo "));
        assertThat(cleaned).containsExactly("heo", "LỢN", "thịt\u00A0heo");
    }

    @SuppressWarnings("unchecked")
    private static <T> T stubRepo(Class<T> type) {
        return (T) Proxy.newProxyInstance(
                type.getClassLoader(),
                new Class<?>[] {type},
                (proxy, method, args) -> {
                    if (method.getDeclaringClass() == Object.class) {
                        return switch (method.getName()) {
                            case "toString" -> "Stub" + type.getSimpleName();
                            case "hashCode" -> System.identityHashCode(proxy);
                            case "equals" -> proxy == args[0];
                            default -> null;
                        };
                    }
                    throw new UnsupportedOperationException("Unexpected call: " + method.getName());
                });
    }

    private static EntityManager stubEntityManager() {
        return (EntityManager) Proxy.newProxyInstance(
                EntityManager.class.getClassLoader(),
                new Class<?>[] {EntityManager.class},
                (proxy, method, args) -> {
                    if (method.getDeclaringClass() == Object.class) {
                        return switch (method.getName()) {
                            case "toString" -> "StubEntityManager";
                            case "hashCode" -> System.identityHashCode(proxy);
                            case "equals" -> proxy == args[0];
                            default -> null;
                        };
                    }
                    throw new UnsupportedOperationException("Unexpected EM call: " + method.getName());
                });
    }
}
