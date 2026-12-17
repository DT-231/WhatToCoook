package com.whattocook.importer;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.tuple;

import ch.qos.logback.classic.Level;
import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.PatternLayout;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import com.whattocook.AbstractPostgresIT;
import com.whattocook.WhatToCookApplication;
import com.whattocook.audit.AuditLog;
import com.whattocook.audit.AuditLogRepository;
import com.whattocook.audit.AuditService;
import com.whattocook.catalog.CatalogDraft;
import com.whattocook.catalog.CatalogDraft.IngredientDraft;
import com.whattocook.catalog.CatalogDraft.LocalizedName;
import com.whattocook.catalog.CatalogDraft.RefDraft;
import com.whattocook.catalog.CatalogRepositories.CuisineRepository;
import com.whattocook.catalog.CatalogRepositories.IngredientRepository;
import com.whattocook.catalog.CatalogRepositories.UnitRepository;
import com.whattocook.catalog.CatalogValidator;
import com.whattocook.catalog.Ingredient;
import com.whattocook.common.validation.ValidationResult;
import com.whattocook.importer.ImportReport.Action;
import com.whattocook.importer.ImportReport.Entry;
import com.whattocook.recipe.Recipe;
import com.whattocook.recipe.RecipeIngredient;
import com.whattocook.recipe.RecipeRepository;
import com.whattocook.recipe.RecipeStatus;
import jakarta.persistence.EntityManager;
import jakarta.persistence.PersistenceException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.text.Normalizer;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import java.util.stream.Collectors;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.jdbc.JdbcConnectionDetails;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.ApplicationContext;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.context.annotation.Primary;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.context.WebApplicationContext;

@Import(JsonImportIT.HookableAuditConfig.class)
class JsonImportIT extends AbstractPostgresIT {

    @FunctionalInterface
    interface AuditHook {
        void beforeRecord(String actor, String action, String targetType, String targetId, String detail);
    }

    static class HookableAuditService extends AuditService {
        private final AtomicReference<AuditHook> hook = new AtomicReference<>();

        HookableAuditService(EntityManager entityManager) {
            super(entityManager);
        }

        void setHook(AuditHook h) {
            hook.set(h);
        }

        void clearHook() {
            hook.set(null);
        }

        @Override
        public void record(String actor, String action, String targetType, String targetId, String detail) {
            AuditHook active = hook.get();
            if (active != null) {
                active.beforeRecord(actor, action, targetType, targetId, detail);
            }
            super.record(actor, action, targetType, targetId, detail);
        }
    }

    @TestConfiguration
    static class HookableAuditConfig {
        @Bean
        @Primary
        HookableAuditService hookableAuditService(EntityManager entityManager) {
            return new HookableAuditService(entityManager);
        }
    }

    @Autowired JsonImportService importService;
    @Autowired CatalogValidator catalogValidator;
    @Autowired CuisineRepository cuisineRepository;
    @Autowired UnitRepository unitRepository;
    @Autowired IngredientRepository ingredientRepository;
    @Autowired RecipeRepository recipeRepository;
    @Autowired AuditLogRepository auditLogRepository;
    @Autowired JdbcTemplate jdbc;
    @Autowired ApplicationContext applicationContext;
    @Autowired PlatformTransactionManager txManager;
    @Autowired JdbcConnectionDetails jdbcDetails;
    @Autowired HookableAuditService auditService;

    @BeforeEach
    void resetBefore() {
        auditService.clearHook();
        cleanAllTables();
    }

    @AfterEach
    void resetAfter() {
        auditService.clearHook();
        cleanAllTables();
    }

    private void cleanAllTables() {
        jdbc.execute(
                "TRUNCATE TABLE audit_log, recipe_step, recipe_ingredient, recipe, ingredient_alias, ingredient, unit, cuisine RESTART IDENTITY CASCADE");
    }

    private static String syntheticCatalogWithFourDefaultSpices() {
        return """
                {
                  "ingredients": [
                    {
                      "id": "salt",
                      "name": { "vi": "Muối", "en": "Salt" },
                      "aliases": [],
                      "defaultAvailable": true
                    },
                    {
                      "id": "sugar",
                      "name": { "vi": "Đường", "en": "Sugar" },
                      "aliases": [],
                      "defaultAvailable": true
                    },
                    {
                      "id": "fish-sauce",
                      "name": { "vi": "Nước mắm", "en": "Fish sauce" },
                      "aliases": [],
                      "defaultAvailable": true
                    },
                    {
                      "id": "cooking-oil",
                      "name": { "vi": "Dầu ăn", "en": "Cooking oil" },
                      "aliases": ["dầu thực vật", "vegetable oil"],
                      "defaultAvailable": true
                    },
                    {
                      "id": "tofu",
                      "name": { "vi": "Đậu phụ", "en": "Tofu" },
                      "aliases": ["Đậu hũ", "đậu hũ", "ĐẬU   HŨ", "Đa\\u0323\\u0302u hu\\u0303", "đậu hủ"],
                      "defaultAvailable": false
                    },
                    {
                      "id": "tomato",
                      "name": { "vi": "Cà chua", "en": "Tomato" },
                      "aliases": [],
                      "defaultAvailable": false
                    }
                  ],
                  "units": [
                    { "id": "block", "name": { "vi": "bìa", "en": "block" } },
                    { "id": "piece", "name": { "vi": "quả", "en": "piece" } },
                    { "id": "tbsp", "name": { "vi": "thìa canh", "en": "tablespoon" } }
                  ],
                  "cuisines": [
                    { "id": "vietnamese", "name": { "vi": "Việt", "en": "Vietnamese" } },
                    { "id": "korean", "name": { "vi": "Hàn", "en": "Korean" } }
                  ]
                }
                """;
    }

    private static String syntheticRecipesThreeStatuses() {
        return """
                [
                  {
                    "id": "SYN-R01",
                    "title": "Đậu phụ sốt cà chua thử nghiệm",
                    "language": "vi",
                    "cuisineId": "vietnamese",
                    "servings": 3,
                    "status": "draft",
                    "source": {
                      "title": "Sổ tay bếp tổng hợp",
                      "url": "https://example.com/synth/dau-sot-ca-chua",
                      "accessedOn": "2026-12-15"
                    },
                    "reviewNotes": [
                      "Ghi chú dòng 1 cần PO kiểm.",
                      "Ghi chú dòng 2 khẩu phần thử."
                    ],
                    "ingredients": [
                      { "ingredientId": "tofu", "amountText": "4", "unitId": "block", "role": "main", "optional": false },
                      { "ingredientId": "tomato", "amountText": "3", "unitId": "piece", "role": "main", "optional": false },
                      { "ingredientId": "fish-sauce", "amountText": "Vừa khẩu vị", "unitId": null, "role": "secondary", "optional": true }
                    ],
                    "steps": [
                      "Bước 1: Cắt đậu phụ để ráo.",
                      "Bước 2: Chiên vàng đậu phụ.",
                      "Bước 3: Xào cà chua rồi rim đậu."
                    ]
                  },
                  {
                    "id": "SYN-R02",
                    "title": "Crispy Tofu Bites",
                    "language": "en",
                    "cuisineId": "korean",
                    "servings": 2,
                    "status": "approved",
                    "source": {
                      "title": "Synthetic Kitchen Notes",
                      "url": "https://example.com/synth/crispy-tofu",
                      "accessedOn": null
                    },
                    "reviewNotes": [],
                    "ingredients": [
                      { "ingredientId": "tofu", "amountText": "2", "unitId": "block", "role": "main", "optional": false },
                      { "ingredientId": "cooking-oil", "amountText": "2", "unitId": "tbsp", "role": "secondary", "optional": false }
                    ],
                    "steps": [
                      "Cut tofu into cubes.",
                      "Pan-fry until golden."
                    ]
                  },
                  {
                    "id": "SYN-R03",
                    "title": "Món tạm rút công khai",
                    "language": "vi",
                    "cuisineId": "vietnamese",
                    "servings": 1,
                    "status": "withdrawn",
                    "source": {
                      "title": "Nguồn tổng hợp 3",
                      "url": "https://example.com/synth/withdrawn",
                      "accessedOn": "2026-12-10"
                    },
                    "reviewNotes": ["Tạm rút để hiệu chỉnh lượng muối."],
                    "ingredients": [
                      { "ingredientId": "tomato", "amountText": "1", "unitId": "piece", "role": "main", "optional": false },
                      { "ingredientId": "salt", "amountText": "0.5", "unitId": "tbsp", "role": "secondary", "optional": false }
                    ],
                    "steps": [
                      "Thái cà chua và ướp nhẹ."
                    ]
                  }
                ]
                """;
    }

    private static Path writeFixtureDir(Path dir, String catalogJson, String recipesJson) throws Exception {
        Files.createDirectories(dir);
        Files.writeString(dir.resolve("catalog.json"), catalogJson);
        Files.writeString(dir.resolve("recipes.sample.json"), recipesJson);
        return dir;
    }

    @Test
    void dryRunPlansCreatesWithZeroDatabaseOrAuditWrites(@TempDir Path dir) throws Exception {
        writeFixtureDir(dir, syntheticCatalogWithFourDefaultSpices(), syntheticRecipesThreeStatuses());

        ImportReport dryRun = importService.importPath(dir, false);

        assertThat(dryRun.applyRequested()).isFalse();
        assertThat(dryRun.applied()).isFalse();
        assertThat(dryRun.hasInvalid()).isFalse();
        assertThat(dryRun.warnings()).isEmpty();
        assertThat(dryRun.createCount()).isEqualTo(14);
        assertThat(dryRun.unchangedCount()).isZero();
        assertThat(dryRun.conflictCount()).isZero();
        assertThat(dryRun.formatTable())
                .contains("ACTION")
                .contains("Summary [mode=dry-run, applied=false]: create=14, unchanged=0, conflict=0, invalid=0");

        assertZeroRowsInAllTables();
    }

    @Test
    void applyCreatesAllObjectsAndAuditsAtomicallyDedupesSameOwnerAliasesAndSecondApplyIsUnchanged(
            @TempDir Path dir) throws Exception {
        writeFixtureDir(dir, syntheticCatalogWithFourDefaultSpices(), syntheticRecipesThreeStatuses());

        ImportReport first = importService.importPath(dir, true);

        assertThat(first.applied()).isTrue();
        assertThat(first.hasInvalid()).isFalse();
        assertThat(first.warnings()).isEmpty();
        assertThat(first.createCount()).isEqualTo(14);
        assertThat(first.unchangedCount()).isZero();
        assertThat(first.conflictCount()).isZero();

        assertThat(cuisineRepository.count()).isEqualTo(2);
        assertThat(unitRepository.count()).isEqualTo(3);
        assertThat(ingredientRepository.count()).isEqualTo(6);
        assertThat(recipeRepository.count()).isEqualTo(3);

        Map<String, Ingredient> byIngId = ingredientRepository.findAllWithAliases().stream()
                .collect(Collectors.toMap(Ingredient::getId, i -> i));
        assertThat(byIngId.get("tofu").getAliases()).containsExactlyInAnyOrder("Đậu hũ", "đậu hủ");
        assertThat(byIngId.get("cooking-oil").getAliases()).containsExactlyInAnyOrder("dầu thực vật", "vegetable oil");

        TransactionTemplate readTx = new TransactionTemplate(txManager);
        readTx.setReadOnly(true);
        readTx.executeWithoutResult(status -> {
            Recipe r1 = recipeRepository.findById("SYN-R01").orElseThrow();
            assertThat(r1.getTitle()).isEqualTo("Đậu phụ sốt cà chua thử nghiệm");
            assertThat(r1.getLanguage()).isEqualTo("vi");
            assertThat(r1.getCuisineId()).isEqualTo("vietnamese");
            assertThat(r1.getServings()).isEqualTo(3);
            assertThat(r1.getStatus()).isEqualTo(RecipeStatus.DRAFT);
            assertThat(r1.getSourceTitle()).isEqualTo("Sổ tay bếp tổng hợp");
            assertThat(r1.getSourceUrl()).isEqualTo("https://example.com/synth/dau-sot-ca-chua");
            assertThat(r1.getSourceAccessedOn()).isEqualTo(LocalDate.of(2026, 12, 15));
            assertThat(r1.getReviewNotes())
                    .isEqualTo("Ghi chú dòng 1 cần PO kiểm.\nGhi chú dòng 2 khẩu phần thử.");
            assertThat(r1.getSteps())
                    .containsExactly(
                            "Bước 1: Cắt đậu phụ để ráo.",
                            "Bước 2: Chiên vàng đậu phụ.",
                            "Bước 3: Xào cà chua rồi rim đậu.");
            assertThat(r1.getIngredients())
                    .extracting(
                            RecipeIngredient::getPosition,
                            RecipeIngredient::getIngredientId,
                            RecipeIngredient::getAmountText,
                            RecipeIngredient::getUnitId,
                            RecipeIngredient::getRole,
                            RecipeIngredient::isOptional)
                    .containsExactly(
                            tuple(0, "tofu", "4", "block", "main", false),
                            tuple(1, "tomato", "3", "piece", "main", false),
                            tuple(2, "fish-sauce", "Vừa khẩu vị", null, "secondary", true));

            Recipe r2 = recipeRepository.findById("SYN-R02").orElseThrow();
            assertThat(r2.getStatus()).isEqualTo(RecipeStatus.APPROVED);
            assertThat(r2.getSourceAccessedOn()).isNull();
            assertThat(r2.getReviewNotes()).isNull();

            Recipe r3 = recipeRepository.findById("SYN-R03").orElseThrow();
            assertThat(r3.getStatus()).isEqualTo(RecipeStatus.WITHDRAWN);
            assertThat(r3.getReviewNotes()).isEqualTo("Tạm rút để hiệu chỉnh lượng muối.");
        });

        List<AuditLog> audits = auditLogRepository.findAll();
        assertThat(audits).hasSize(14);
        assertThat(audits).allSatisfy(a -> {
            assertThat(a.getActor()).isEqualTo("import");
            assertThat(a.getAction()).isEqualTo("IMPORT_CREATE");
            assertThat(a.getCreatedAt()).isNotNull();
        });
        assertThat(audits)
                .extracting(AuditLog::getTargetType, AuditLog::getTargetId)
                .containsExactlyInAnyOrder(
                        tuple("cuisine", "vietnamese"),
                        tuple("cuisine", "korean"),
                        tuple("unit", "block"),
                        tuple("unit", "piece"),
                        tuple("unit", "tbsp"),
                        tuple("ingredient", "salt"),
                        tuple("ingredient", "sugar"),
                        tuple("ingredient", "fish-sauce"),
                        tuple("ingredient", "cooking-oil"),
                        tuple("ingredient", "tofu"),
                        tuple("ingredient", "tomato"),
                        tuple("recipe", "SYN-R01"),
                        tuple("recipe", "SYN-R02"),
                        tuple("recipe", "SYN-R03"));

        jdbc.update("UPDATE recipe SET version = 7, updated_at = NOW() + INTERVAL '1 hour' WHERE id = 'SYN-R01'");

        ImportReport second = importService.importPath(dir, true);
        assertThat(second.applied()).isTrue();
        assertThat(second.hasInvalid()).isFalse();
        assertThat(second.createCount()).isZero();
        assertThat(second.conflictCount()).isZero();
        assertThat(second.unchangedCount()).isEqualTo(14);
        assertThat(auditLogRepository.count()).isEqualTo(14);
    }

    @Test
    void editedDbRowsReportConflictsAndPreserveEverySingleEditedFieldWhileCreatingOnlyNewItems(
            @TempDir Path dir) throws Exception {
        writeFixtureDir(dir, syntheticCatalogWithFourDefaultSpices(), syntheticRecipesThreeStatuses());
        importService.importPath(dir, true);

        jdbc.update("UPDATE cuisine SET name_vi = 'Việt Nam (PO sửa)' WHERE id = 'vietnamese'");
        jdbc.update("UPDATE unit SET name_en = 'tofu block (PO)' WHERE id = 'block'");
        jdbc.update("UPDATE ingredient SET name_vi = 'Đậu phụ làng Mơ', default_available = TRUE WHERE id = 'tofu'");
        jdbc.update("DELETE FROM ingredient_alias WHERE ingredient_id = 'tofu'");
        jdbc.update("INSERT INTO ingredient_alias (ingredient_id, alias) VALUES ('tofu', 'đậu mơ')");

        jdbc.update(
                """
                UPDATE recipe
                   SET title = 'Đậu sốt cà chua (PO đã duyệt)',
                       status = 'approved',
                       servings = 5,
                       source_title = 'Bếp PO tự nấu',
                       source_url = 'https://example.com/po-verified/dau-sot',
                       source_accessed_on = DATE '2026-12-17',
                       review_notes = NULL,
                       version = 3
                 WHERE id = 'SYN-R01'
                """);
        jdbc.update("DELETE FROM recipe_step WHERE recipe_id = 'SYN-R01'");
        jdbc.update("INSERT INTO recipe_step (recipe_id, position, content) VALUES ('SYN-R01', 0, 'PO bước A')");
        jdbc.update("INSERT INTO recipe_step (recipe_id, position, content) VALUES ('SYN-R01', 1, 'PO bước B')");

        jdbc.update("DELETE FROM recipe_ingredient WHERE recipe_id = 'SYN-R01'");
        jdbc.update(
                """
                INSERT INTO recipe_ingredient (recipe_id, position, ingredient_id, amount_text, unit_id, role, optional)
                VALUES ('SYN-R01', 0, 'tomato', '5', 'piece', 'main', FALSE),
                       ('SYN-R01', 1, 'tofu', '3', 'block', 'secondary', TRUE)
                """);

        jdbc.update("UPDATE recipe SET source_accessed_on = DATE '2026-12-16' WHERE id = 'SYN-R02'");
        jdbc.update("UPDATE recipe SET review_notes = 'PO thêm ghi chú mới' WHERE id = 'SYN-R03'");

        String recipesWithNewR04 = syntheticRecipesThreeStatuses().replaceFirst(
                "\\]\\s*$",
                """
                  ,
                  {
                    "id": "SYN-R04",
                    "title": "Cà chua dầm muối mới",
                    "language": "vi",
                    "cuisineId": "vietnamese",
                    "servings": 1,
                    "status": "draft",
                    "source": {
                      "title": "Nguồn mới",
                      "url": "https://example.com/synth/r04",
                      "accessedOn": "2026-12-17"
                    },
                    "reviewNotes": ["Món mới thêm từ file"],
                    "ingredients": [
                      { "ingredientId": "tomato", "amountText": "2", "unitId": "piece", "role": "main", "optional": false }
                    ],
                    "steps": ["Dầm cà chua."]
                  }
                ]
                """);
        Files.writeString(dir.resolve("recipes.sample.json"), recipesWithNewR04);

        ImportReport report = importService.importPath(dir, true);

        assertThat(report.applied()).isTrue();
        assertThat(report.hasInvalid()).isFalse();
        assertThat(report.createCount()).isEqualTo(1);
        assertThat(report.conflictCount()).isEqualTo(6);
        assertThat(report.unchangedCount()).isEqualTo(8);

        assertThat(report.entries().stream().filter(e -> e.action() == Action.CONFLICT))
                .extracting(Entry::targetType, Entry::targetId)
                .containsExactlyInAnyOrder(
                        tuple("cuisine", "vietnamese"),
                        tuple("unit", "block"),
                        tuple("ingredient", "tofu"),
                        tuple("recipe", "SYN-R01"),
                        tuple("recipe", "SYN-R02"),
                        tuple("recipe", "SYN-R03"));

        assertThat(auditLogRepository.count()).isEqualTo(15);
        assertThat(recipeRepository.findById("SYN-R04")).isPresent();

        assertThat(cuisineRepository.findById("vietnamese").orElseThrow().getNameVi())
                .isEqualTo("Việt Nam (PO sửa)");
        assertThat(unitRepository.findById("block").orElseThrow().getNameEn())
                .isEqualTo("tofu block (PO)");
        Ingredient dbTofu = ingredientRepository.findAllWithAliases().stream()
                .filter(i -> "tofu".equals(i.getId()))
                .findFirst()
                .orElseThrow();
        assertThat(dbTofu.getNameVi()).isEqualTo("Đậu phụ làng Mơ");
        assertThat(dbTofu.isDefaultAvailable()).isTrue();
        assertThat(dbTofu.getAliases()).containsExactly("đậu mơ");

        TransactionTemplate readTx = new TransactionTemplate(txManager);
        readTx.setReadOnly(true);
        readTx.executeWithoutResult(status -> {
            Recipe r1 = recipeRepository.findById("SYN-R01").orElseThrow();
            assertThat(r1.getTitle()).isEqualTo("Đậu sốt cà chua (PO đã duyệt)");
            assertThat(r1.getStatus()).isEqualTo(RecipeStatus.APPROVED);
            assertThat(r1.getServings()).isEqualTo(5);
            assertThat(r1.getSourceTitle()).isEqualTo("Bếp PO tự nấu");
            assertThat(r1.getSourceUrl()).isEqualTo("https://example.com/po-verified/dau-sot");
            assertThat(r1.getSourceAccessedOn()).isEqualTo(LocalDate.of(2026, 12, 17));
            assertThat(r1.getReviewNotes()).isNull();
            assertThat(r1.getVersion()).isEqualTo(3L);
            assertThat(r1.getSteps()).containsExactly("PO bước A", "PO bước B");
            assertThat(r1.getIngredients())
                    .extracting(
                            RecipeIngredient::getPosition,
                            RecipeIngredient::getIngredientId,
                            RecipeIngredient::getAmountText,
                            RecipeIngredient::getUnitId,
                            RecipeIngredient::getRole,
                            RecipeIngredient::isOptional)
                    .containsExactly(
                            tuple(0, "tomato", "5", "piece", "main", false),
                            tuple(1, "tofu", "3", "block", "secondary", true));

            assertThat(recipeRepository.findById("SYN-R02").orElseThrow().getSourceAccessedOn())
                    .isEqualTo(LocalDate.of(2026, 12, 16));
            assertThat(recipeRepository.findById("SYN-R03").orElseThrow().getReviewNotes())
                    .isEqualTo("PO thêm ghi chú mới");
        });
    }

    @Test
    void prospectiveCatalogValidationReportsConflictOnLabelSwapAndRejectsNewCollisionAgainstActualDb(
            @TempDir Path seedDir, @TempDir Path swapDir, @TempDir Path collideDir) throws Exception {
        writeFixtureDir(seedDir, syntheticCatalogWithFourDefaultSpices(), syntheticRecipesThreeStatuses());
        importService.importPath(seedDir, true);
        jdbc.update("INSERT INTO ingredient_alias (ingredient_id, alias) VALUES ('tomato', 'cà bi')");

        // 1. Swapping labels/aliases across 2 existing ingredients ('tofu' <-> 'tomato') + adding 1 new valid 'scallion'
        //    Both DB and incoming file are independently valid; existing rows skip, so result MUST be CONFLICT, not INVALID!
        String swappedCatalogWithNewScallion = """
                {
                  "ingredients": [
                    { "id": "salt", "name": { "vi": "Muối", "en": "Salt" }, "aliases": [], "defaultAvailable": true },
                    { "id": "sugar", "name": { "vi": "Đường", "en": "Sugar" }, "aliases": [], "defaultAvailable": true },
                    { "id": "fish-sauce", "name": { "vi": "Nước mắm", "en": "Fish sauce" }, "aliases": [], "defaultAvailable": true },
                    { "id": "cooking-oil", "name": { "vi": "Dầu ăn", "en": "Cooking oil" }, "aliases": ["dầu thực vật", "vegetable oil"], "defaultAvailable": true },
                    {
                      "id": "tofu",
                      "name": { "vi": "Cà chua", "en": "Tomato" },
                      "aliases": ["cà bi"],
                      "defaultAvailable": false
                    },
                    {
                      "id": "tomato",
                      "name": { "vi": "Đậu phụ", "en": "Tofu" },
                      "aliases": ["Đậu hũ", "đậu hủ"],
                      "defaultAvailable": false
                    },
                    {
                      "id": "scallion",
                      "name": { "vi": "Hành lá", "en": "Scallion" },
                      "aliases": ["hành hoa"],
                      "defaultAvailable": false
                    }
                  ],
                  "units": [
                    { "id": "block", "name": { "vi": "bìa", "en": "block" } },
                    { "id": "piece", "name": { "vi": "quả", "en": "piece" } },
                    { "id": "tbsp", "name": { "vi": "thìa canh", "en": "tablespoon" } }
                  ],
                  "cuisines": [
                    { "id": "vietnamese", "name": { "vi": "Việt", "en": "Vietnamese" } },
                    { "id": "korean", "name": { "vi": "Hàn", "en": "Korean" } }
                  ]
                }
                """;
        writeFixtureDir(swapDir, swappedCatalogWithNewScallion, syntheticRecipesThreeStatuses());

        ImportReport swapReport = importService.importPath(swapDir, true);
        assertThat(swapReport.hasInvalid()).isFalse();
        assertThat(swapReport.applied()).isTrue();
        assertThat(swapReport.createCount()).isEqualTo(1);
        assertThat(swapReport.entries().stream().filter(e -> e.action() == Action.CONFLICT))
                .extracting(Entry::targetType, Entry::targetId)
                .containsExactlyInAnyOrder(tuple("ingredient", "tofu"), tuple("ingredient", "tomato"));

        Map<String, Ingredient> afterSwap = ingredientRepository.findAllWithAliases().stream()
                .collect(Collectors.toMap(Ingredient::getId, i -> i));
        assertThat(afterSwap.get("tofu").getNameVi()).isEqualTo("Đậu phụ");
        assertThat(afterSwap.get("tofu").getAliases()).containsExactlyInAnyOrder("Đậu hũ", "đậu hủ");
        assertThat(afterSwap.get("tomato").getNameVi()).isEqualTo("Cà chua");
        assertThat(afterSwap.get("tomato").getAliases()).containsExactly("cà bi");
        assertThat(afterSwap).containsKey("scallion");
        assertThat(auditLogRepository.count()).isEqualTo(15);

        // 2. New incoming ingredient 'cherry-tomato' collides with actual DB 'tomato' alias 'cà bi'
        //    (even though incoming file's 'tomato' entry does NOT list 'cà bi')
        String collidingCatalog = syntheticCatalogWithFourDefaultSpices().replace(
                "\"id\": \"tomato\",",
                """
                "id": "cherry-tomato",
                      "name": { "vi": "Cà chua nhỏ", "en": "Cherry tomato" },
                      "aliases": ["  CÀ   BI "],
                      "defaultAvailable": false
                    },
                    {
                      "id": "tomato",
                """);
        writeFixtureDir(collideDir, collidingCatalog, syntheticRecipesThreeStatuses());

        ImportReport collideReport = importService.importPath(collideDir, true);
        assertThat(collideReport.applied()).isFalse();
        assertThat(collideReport.hasInvalid()).isTrue();
        assertThat(collideReport.entries())
                .extracting(Entry::targetId, Entry::path, Entry::action)
                .containsExactly(tuple("cherry-tomato", "ingredients[5].aliases[0]", Action.INVALID));
        assertThat(collideReport.entries().get(0).detail()).contains("AMBIGUOUS_ALIAS").contains("tomato");
        assertThat(ingredientRepository.findById("cherry-tomato")).isEmpty();
        assertThat(auditLogRepository.count()).isEqualTo(15);
    }

    @Test
    void preservesExactNfdIdsForeignRefsSourceUrlAndAmountTextAcrossPersistenceAndComparison(
            @TempDir Path nfdDir, @TempDir Path nfcDiffDir, @TempDir Path nfcBadRefDir) throws Exception {
        String nfdCuisineId = "vie\u0323\u0302t-nfd";
        String nfdUnitId = "muo\u0302\u0309ng-nfd";
        String nfdIngredientId = "ca\u0300-phe\u0302-nfd";
        String nfdRecipeId = "MO\u0301N-NFD-01";
        String nfdSourceUrl = "https://example.com/cafe\u0301/cong-thuc";
        String nfcSourceUrl = Normalizer.normalize(nfdSourceUrl, Normalizer.Form.NFC);
        String nfdAmountText = "1/2 muo\u0302\u0309ng đa\u0302\u0300y";
        String nfcAmountText = Normalizer.normalize(nfdAmountText, Normalizer.Form.NFC);

        assertThat(Normalizer.isNormalized(nfdCuisineId, Normalizer.Form.NFC)).isFalse();
        assertThat(Normalizer.isNormalized(nfdUnitId, Normalizer.Form.NFC)).isFalse();
        assertThat(Normalizer.isNormalized(nfdIngredientId, Normalizer.Form.NFC)).isFalse();
        assertThat(Normalizer.isNormalized(nfdRecipeId, Normalizer.Form.NFC)).isFalse();
        assertThat(nfdSourceUrl).isNotEqualTo(nfcSourceUrl);
        assertThat(nfdAmountText).isNotEqualTo(nfcAmountText);

        String nfdCatalog = """
                {
                  "ingredients": [
                    {
                      "id": "%s",
                      "name": { "vi": "Cà phê phin", "en": "Filter coffee" },
                      "aliases": [],
                      "defaultAvailable": false
                    }
                  ],
                  "units": [{ "id": "%s", "name": { "vi": "muỗng", "en": "spoon" } }],
                  "cuisines": [{ "id": "%s", "name": { "vi": "Việt NFD", "en": "Vietnamese NFD" } }]
                }
                """.formatted(nfdIngredientId, nfdUnitId, nfdCuisineId);

        String nfdRecipes = """
                [
                  {
                    "id": "%s",
                    "title": "Cà phê pha phin",
                    "language": "vi",
                    "cuisineId": "%s",
                    "servings": 1,
                    "status": "draft",
                    "source": {
                      "title": "Nguồn NFD",
                      "url": "%s",
                      "accessedOn": "2026-12-17"
                    },
                    "reviewNotes": [],
                    "ingredients": [
                      {
                        "ingredientId": "%s",
                        "amountText": "%s",
                        "unitId": "%s",
                        "role": "main",
                        "optional": false
                      }
                    ],
                    "steps": ["Ủ cà phê với nước sôi."]
                  }
                ]
                """.formatted(nfdRecipeId, nfdCuisineId, nfdSourceUrl, nfdIngredientId, nfdAmountText, nfdUnitId);

        writeFixtureDir(nfdDir, nfdCatalog, nfdRecipes);

        ImportReport first = importService.importPath(nfdDir, true);
        assertThat(first.hasInvalid()).isFalse();
        assertThat(first.applied()).isTrue();
        assertThat(first.createCount()).isEqualTo(4);

        assertThat(jdbc.queryForObject("SELECT id FROM cuisine", String.class)).isEqualTo(nfdCuisineId);
        assertThat(jdbc.queryForObject("SELECT id FROM unit", String.class)).isEqualTo(nfdUnitId);
        assertThat(jdbc.queryForObject("SELECT id FROM ingredient", String.class)).isEqualTo(nfdIngredientId);

        TransactionTemplate readTx = new TransactionTemplate(txManager);
        readTx.setReadOnly(true);
        readTx.executeWithoutResult(status -> {
            Recipe persisted = recipeRepository.findById(nfdRecipeId).orElseThrow();
            assertThat(persisted.getId()).isEqualTo(nfdRecipeId);
            assertThat(persisted.getCuisineId()).isEqualTo(nfdCuisineId);
            assertThat(persisted.getSourceUrl()).isEqualTo(nfdSourceUrl);
            RecipeIngredient line = persisted.getIngredients().get(0);
            assertThat(line.getIngredientId()).isEqualTo(nfdIngredientId);
            assertThat(line.getUnitId()).isEqualTo(nfdUnitId);
            assertThat(line.getAmountText()).isEqualTo(nfdAmountText);
        });
        assertThat(auditLogRepository.findAll())
                .extracting(AuditLog::getTargetType, AuditLog::getTargetId)
                .containsExactlyInAnyOrder(
                        tuple("cuisine", nfdCuisineId),
                        tuple("unit", nfdUnitId),
                        tuple("ingredient", nfdIngredientId),
                        tuple("recipe", nfdRecipeId));

        // Second apply on identical NFD files is UNCHANGED
        ImportReport second = importService.importPath(nfdDir, true);
        assertThat(second.hasInvalid()).isFalse();
        assertThat(second.unchangedCount()).isEqualTo(4);
        assertThat(second.conflictCount()).isZero();
        assertThat(auditLogRepository.count()).isEqualTo(4);

        // NFC source.url ('café') and NFC amountText against persisted NFD ('cafe + combining') MUST report CONFLICT
        String nfcChangedRecipes = nfdRecipes
                .replace(nfdSourceUrl, nfcSourceUrl)
                .replace(nfdAmountText, nfcAmountText);
        writeFixtureDir(nfcDiffDir, nfdCatalog, nfcChangedRecipes);
        ImportReport diffReport = importService.importPath(nfcDiffDir, true);
        assertThat(diffReport.hasInvalid()).isFalse();
        assertThat(diffReport.conflictCount()).isEqualTo(1);
        Entry recipeConflict = diffReport.entries().stream()
                .filter(e -> e.action() == Action.CONFLICT)
                .findFirst()
                .orElseThrow();
        assertThat(recipeConflict.targetId()).isEqualTo(nfdRecipeId);
        assertThat(recipeConflict.detail()).contains("source.url").contains("ingredients");
        assertThat(jdbc.queryForObject("SELECT source_url FROM recipe WHERE id = ?", String.class, nfdRecipeId))
                .isEqualTo(nfdSourceUrl);

        // NFC foreign ingredientId ref does NOT falsely match NFD ingredientId
        String nfcIngredientId = Normalizer.normalize(nfdIngredientId, Normalizer.Form.NFC);
        String mismatchedRefRecipes = nfdRecipes
                .replace("\"" + nfdRecipeId + "\"", "\"MO\\u0301N-NFD-02\"")
                .replace("\"ingredientId\": \"" + nfdIngredientId + "\"", "\"ingredientId\": \"" + nfcIngredientId + "\"");
        writeFixtureDir(nfcBadRefDir, nfdCatalog, mismatchedRefRecipes);
        ImportReport badRefReport = importService.importPath(nfcBadRefDir, true);
        assertThat(badRefReport.applied()).isFalse();
        assertThat(badRefReport.hasInvalid()).isTrue();
        assertThat(badRefReport.entries())
                .extracting(Entry::path, Entry::action)
                .containsExactly(tuple("recipes[0].ingredients[0].ingredientId", Action.INVALID));
        assertThat(recipeRepository.count()).isEqualTo(1);
    }

    @Test
    void rejectsNullRootsAndNonDirectoryOrMissingMandatoryFilesWithZeroChangesEvenWithExistingDbRefs(
            @TempDir Path seedDir,
            @TempDir Path nullRecipesDir,
            @TempDir Path nullCatalogDir,
            @TempDir Path bothNullDir,
            @TempDir Path badLayoutDir)
            throws Exception {
        // Seed DB first so existing DB refs (vietnamese, tomato, piece) are already present
        writeFixtureDir(seedDir, syntheticCatalogWithFourDefaultSpices(), syntheticRecipesThreeStatuses());
        assertThat(importService.importPath(seedDir, true).applied()).isTrue();
        assertThat(auditLogRepository.count()).isEqualTo(14);

        // 1. recipes.sample.json root is null, catalog.json has a valid brand-new ingredient 'garlic' -> ZERO writes/audits
        String catalogWithNewGarlic = syntheticCatalogWithFourDefaultSpices().replace(
                "\"id\": \"tomato\",",
                """
                "id": "garlic",
                      "name": { "vi": "Tỏi", "en": "Garlic" },
                      "aliases": [],
                      "defaultAvailable": false
                    },
                    {
                      "id": "tomato",
                """);
        writeFixtureDir(nullRecipesDir, catalogWithNewGarlic, "null\n");
        ImportReport nullRecipesReport = importService.importPath(nullRecipesDir, true);
        assertThat(nullRecipesReport.applied()).isFalse();
        assertThat(nullRecipesReport.hasInvalid()).isTrue();
        assertThat(nullRecipesReport.entries())
                .extracting(Entry::targetType, Entry::path, Entry::action)
                .containsExactly(tuple("recipe", "recipes", Action.INVALID));
        assertThat(ingredientRepository.findById("garlic")).isEmpty();
        assertThat(auditLogRepository.count()).isEqualTo(14);

        // 2. catalog.json root is null, recipes.sample.json has a valid new recipe using ONLY existing DB refs -> ZERO writes/audits
        String recipeUsingExistingDbRefs = """
                [
                  {
                    "id": "SYN-DBREF-ONLY",
                    "title": "Cà chua ăn liền",
                    "language": "vi",
                    "cuisineId": "vietnamese",
                    "servings": 1,
                    "status": "draft",
                    "source": { "title": "Nguồn", "url": "https://example.com/dbref", "accessedOn": null },
                    "reviewNotes": [],
                    "ingredients": [
                      { "ingredientId": "tomato", "amountText": "1", "unitId": "piece", "role": "main", "optional": false }
                    ],
                    "steps": ["Rửa sạch cà chua."]
                  }
                ]
                """;
        writeFixtureDir(nullCatalogDir, "null", recipeUsingExistingDbRefs);
        ImportReport nullCatalogReport = importService.importPath(nullCatalogDir, true);
        assertThat(nullCatalogReport.applied()).isFalse();
        assertThat(nullCatalogReport.hasInvalid()).isTrue();
        assertThat(nullCatalogReport.entries())
                .extracting(Entry::targetType, Entry::path, Entry::action)
                .containsExactly(tuple("catalog", "catalog", Action.INVALID));
        assertThat(recipeRepository.findById("SYN-DBREF-ONLY")).isEmpty();
        assertThat(auditLogRepository.count()).isEqualTo(14);

        // 3. Both roots null -> reports BOTH 'catalog' and 'recipes' as INVALID
        writeFixtureDir(bothNullDir, "null", "null");
        ImportReport bothNullReport = importService.importPath(bothNullDir, true);
        assertThat(bothNullReport.applied()).isFalse();
        assertThat(bothNullReport.entries())
                .extracting(Entry::targetType, Entry::path, Entry::action)
                .containsExactly(
                        tuple("catalog", "catalog", Action.INVALID),
                        tuple("recipe", "recipes", Action.INVALID));
        assertThat(auditLogRepository.count()).isEqualTo(14);

        // 4. Single JSON file (not directory) AND directory with recipes.json instead of mandatory recipes.sample.json
        Path singleCatalogFile = seedDir.resolve("catalog.json");
        ImportReport singleFileReport = importService.importPath(singleCatalogFile, true);
        assertThat(singleFileReport.applied()).isFalse();
        assertThat(singleFileReport.entries())
                .extracting(Entry::targetType, Entry::path, Entry::action)
                .containsExactly(tuple("file", singleCatalogFile.toString(), Action.INVALID));

        Files.writeString(badLayoutDir.resolve("catalog.json"), catalogWithNewGarlic);
        Files.writeString(badLayoutDir.resolve("recipes.json"), recipeUsingExistingDbRefs);
        ImportReport missingMandatoryRecipesSample = importService.importPath(badLayoutDir, true);
        assertThat(missingMandatoryRecipesSample.applied()).isFalse();
        assertThat(missingMandatoryRecipesSample.entries())
                .extracting(Entry::targetType, Entry::path, Entry::action)
                .containsExactly(tuple("recipe", "recipes.sample.json", Action.INVALID));
        assertThat(ingredientRepository.findById("garlic")).isEmpty();
        assertThat(recipeRepository.findById("SYN-DBREF-ONLY")).isEmpty();
        assertThat(auditLogRepository.count()).isEqualTo(14);
    }

    @Test
    void emitsNonBlockingWarningWhenDefaultSpicesDifferFromExpectedFour(@TempDir Path dir) throws Exception {
        String customDefaultSpicesCatalog = """
                {
                  "ingredients": [
                    {
                      "id": "garlic",
                      "name": { "vi": "Tỏi", "en": "Garlic" },
                      "aliases": [],
                      "defaultAvailable": true
                    }
                  ],
                  "units": [{ "id": "clove", "name": { "vi": "tép", "en": "clove" } }],
                  "cuisines": [{ "id": "vietnamese", "name": { "vi": "Việt", "en": "Vietnamese" } }]
                }
                """;
        String oneRecipe = """
                [
                  {
                    "id": "SYN-GARLIC",
                    "title": "Tỏi nướng",
                    "language": "vi",
                    "cuisineId": "vietnamese",
                    "servings": 1,
                    "status": "draft",
                    "source": { "title": "Nguồn", "url": "https://example.com/garlic", "accessedOn": null },
                    "reviewNotes": [],
                    "ingredients": [
                      { "ingredientId": "garlic", "amountText": "3", "unitId": "clove", "role": "main", "optional": false }
                    ],
                    "steps": ["Nướng thơm tỏi."]
                  }
                ]
                """;
        writeFixtureDir(dir, customDefaultSpicesCatalog, oneRecipe);

        ImportReport report = importService.importPath(dir, true);

        assertThat(report.hasInvalid()).isFalse();
        assertThat(report.applied()).isTrue();
        assertThat(report.warnings()).hasSize(1);
        assertThat(report.warnings().get(0))
                .contains("[cooking-oil, fish-sauce, salt, sugar]")
                .contains("[garlic]");
        assertThat(report.formatTable()).contains("WARN:");
        assertThat(recipeRepository.count()).isEqualTo(1);
    }

    @Test
    void invalidDomainOrStrictJsonFileReportsExactPathsAndPerformsZeroWritesOrAudits(
            @TempDir Path domainErrDir, @TempDir Path jsonErrDir) throws Exception {
        String brokenRecipes = syntheticRecipesThreeStatuses()
                .replace("\"amountText\": \"2\", \"unitId\": \"tbsp\"", "\"amountText\": \"-5\", \"unitId\": \"unknown-unit\"");
        writeFixtureDir(domainErrDir, syntheticCatalogWithFourDefaultSpices(), brokenRecipes);

        ImportReport domainReport = importService.importPath(domainErrDir, true);
        assertThat(domainReport.applied()).isFalse();
        assertThat(domainReport.hasInvalid()).isTrue();
        assertThat(domainReport.entries())
                .extracting(Entry::targetId, Entry::path, Entry::action)
                .containsExactly(
                        tuple("SYN-R02", "recipes[1].ingredients[1].unitId", Action.INVALID),
                        tuple("SYN-R02", "recipes[1].ingredients[1].amountText", Action.INVALID));
        assertZeroRowsInAllTables();

        String strictJsonBroken = syntheticRecipesThreeStatuses().replace("\"servings\": 3", "\"servings\": \"3\"");
        writeFixtureDir(jsonErrDir, syntheticCatalogWithFourDefaultSpices(), strictJsonBroken);

        ImportReport jsonReport = importService.importPath(jsonErrDir, true);
        assertThat(jsonReport.applied()).isFalse();
        assertThat(jsonReport.hasInvalid()).isTrue();
        assertThat(jsonReport.entries())
                .extracting(Entry::path, Entry::action)
                .containsExactly(tuple("recipes[0].servings", Action.INVALID));
        assertZeroRowsInAllTables();
    }

    @Test
    void rollsBackEntireCatalogRecipesAndEarlierAuditsWhenMidWriteAuditFails(@TempDir Path dir) throws Exception {
        writeFixtureDir(dir, syntheticCatalogWithFourDefaultSpices(), syntheticRecipesThreeStatuses());

        AtomicInteger calls = new AtomicInteger();
        auditService.setHook((actor, action, targetType, targetId, detail) -> {
            if (calls.incrementAndGet() == 13) {
                throw new IllegalStateException("Injected mid-transaction audit failure");
            }
        });

        assertThatThrownBy(() -> importService.importPath(dir, true))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("Injected mid-transaction audit failure");

        assertZeroRowsInAllTables();
    }

    @Test
    void concurrentPrimaryKeyInsertRaceRollsBackWithoutOverwritingConcurrentRow(@TempDir Path dir) throws Exception {
        writeFixtureDir(dir, syntheticCatalogWithFourDefaultSpices(), syntheticRecipesThreeStatuses());

        CountDownLatch importerReachedPersist = new CountDownLatch(1);
        CountDownLatch concurrentRowCommitted = new CountDownLatch(1);

        auditService.setHook((actor, action, targetType, targetId, detail) -> {
            if ("cuisine".equals(targetType) && "korean".equals(targetId)) {
                importerReachedPersist.countDown();
                try {
                    assertThat(concurrentRowCommitted.await(10, TimeUnit.SECONDS)).isTrue();
                } catch (InterruptedException ex) {
                    Thread.currentThread().interrupt();
                    throw new RuntimeException(ex);
                }
            }
        });

        ExecutorService pool = Executors.newSingleThreadExecutor();
        try {
            Future<?> racer = pool.submit(() -> {
                try {
                    assertThat(importerReachedPersist.await(10, TimeUnit.SECONDS)).isTrue();
                    TransactionTemplate newTx = new TransactionTemplate(txManager);
                    newTx.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
                    newTx.executeWithoutResult(status -> jdbc.update(
                            "INSERT INTO cuisine (id, name_vi, name_en) VALUES ('korean', 'Hàn Quốc (PO song song)', 'Korean Concurrent')"));
                } catch (InterruptedException ex) {
                    Thread.currentThread().interrupt();
                    throw new RuntimeException(ex);
                } finally {
                    concurrentRowCommitted.countDown();
                }
            });

            assertThatThrownBy(() -> importService.importPath(dir, true))
                    .isInstanceOfAny(PersistenceException.class, DataIntegrityViolationException.class)
                    .hasMessageContaining("cuisine_pkey");

            racer.get(10, TimeUnit.SECONDS);
        } finally {
            pool.shutdownNow();
        }

        assertThat(cuisineRepository.count()).isEqualTo(1);
        assertThat(cuisineRepository.findById("korean").orElseThrow().getNameVi())
                .isEqualTo("Hàn Quốc (PO song song)");
        assertThat(unitRepository.count()).isZero();
        assertThat(ingredientRepository.count()).isZero();
        assertThat(recipeRepository.count()).isZero();
        assertThat(auditLogRepository.count()).isZero();

        // Also verify concurrent Recipe PK race (entity WITH primitive @Version = 0) never merges/overwrites
        auditService.clearHook();
        cleanAllTables();
        jdbc.update("INSERT INTO cuisine (id, name_vi, name_en) VALUES ('vietnamese', 'Việt', 'Vietnamese')");
        String oneRecipe = """
                [
                  {
                    "id": "SYN-R01",
                    "title": "Bản từ file import",
                    "language": "vi",
                    "cuisineId": "vietnamese",
                    "servings": 2,
                    "status": "draft",
                    "source": { "title": "Nguồn", "url": "https://example.com/r1", "accessedOn": null },
                    "reviewNotes": [],
                    "ingredients": [
                      { "ingredientId": "tomato", "amountText": "2", "unitId": "piece", "role": "main", "optional": false }
                    ],
                    "steps": ["Bước file"]
                  }
                ]
                """;
        writeFixtureDir(dir, syntheticCatalogWithFourDefaultSpices(), oneRecipe);

        CountDownLatch recipeReachedPersist = new CountDownLatch(1);
        CountDownLatch concurrentRecipeCommitted = new CountDownLatch(1);
        auditService.setHook((actor, action, targetType, targetId, detail) -> {
            if ("cuisine".equals(targetType) && "korean".equals(targetId)) {
                recipeReachedPersist.countDown();
                try {
                    assertThat(concurrentRecipeCommitted.await(10, TimeUnit.SECONDS)).isTrue();
                } catch (InterruptedException ex) {
                    Thread.currentThread().interrupt();
                    throw new RuntimeException(ex);
                }
            }
        });

        ExecutorService pool2 = Executors.newSingleThreadExecutor();
        try {
            Future<?> racer2 = pool2.submit(() -> {
                try {
                    assertThat(recipeReachedPersist.await(10, TimeUnit.SECONDS)).isTrue();
                    TransactionTemplate newTx = new TransactionTemplate(txManager);
                    newTx.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
                    newTx.executeWithoutResult(status -> {
                        jdbc.update(
                                """
                                INSERT INTO recipe (id, title, language, cuisine_id, servings, status, source_title, source_url, version)
                                VALUES ('SYN-R01', 'Bản PO tạo song song', 'vi', 'vietnamese', 6, 'approved', 'PO', 'https://example.com/po', 0)
                                """);
                        jdbc.update(
                                "INSERT INTO recipe_step (recipe_id, position, content) VALUES ('SYN-R01', 0, 'Bước PO giữ nguyên')");
                    });
                } catch (InterruptedException ex) {
                    Thread.currentThread().interrupt();
                    throw new RuntimeException(ex);
                } finally {
                    concurrentRecipeCommitted.countDown();
                }
            });

            assertThatThrownBy(() -> importService.importPath(dir, true))
                    .isInstanceOfAny(PersistenceException.class, DataIntegrityViolationException.class)
                    .hasMessageContaining("recipe_pkey");
            racer2.get(10, TimeUnit.SECONDS);
        } finally {
            pool2.shutdownNow();
        }

        Recipe preserved = recipeRepository.findById("SYN-R01").orElseThrow();
        assertThat(preserved.getTitle()).isEqualTo("Bản PO tạo song song");
        assertThat(preserved.getStatus()).isEqualTo(RecipeStatus.APPROVED);
        assertThat(preserved.getServings()).isEqualTo(6);
        assertThat(auditLogRepository.count()).isZero();
    }

    @Test
    void dedicatedImportProfileRunsNonWebCliDistinguishesTrailingSpaceDirectoryAndNormalStartupSkipsRunner(
            @TempDir Path parentDir) throws Exception {
        assertThat(applicationContext).isInstanceOf(WebApplicationContext.class);
        assertThat(applicationContext.getBeansOfType(ImportCliRunner.class)).isEmpty();

        Path plainBatchDir = parentDir.resolve("batch");
        Path trailingSpaceBatchDir = parentDir.resolve("batch ");
        writeFixtureDir(
                plainBatchDir,
                syntheticCatalogWithFourDefaultSpices(),
                syntheticRecipesThreeStatuses().replace("SYN-R01", "SYN-BATCH-PLAIN"));
        writeFixtureDir(
                trailingSpaceBatchDir,
                syntheticCatalogWithFourDefaultSpices(),
                syntheticRecipesThreeStatuses().replace("SYN-R01", "SYN-BATCH-SPACE"));

        String dsUrlArg = "--spring.datasource.url=" + jdbcDetails.getJdbcUrl();
        String dsUserArg = "--spring.datasource.username=" + jdbcDetails.getUsername();
        String dsPassArg = "--spring.datasource.password=" + jdbcDetails.getPassword();

        // 1. Dry-run (--apply=false) on trailing-space directory writes zero rows
        SpringApplication dryRunApp = new SpringApplication(WhatToCookApplication.class);
        dryRunApp.setAdditionalProfiles("import");
        ConfigurableApplicationContext dryCtx = dryRunApp.run(
                "--file=" + trailingSpaceBatchDir.toAbsolutePath(), "--apply=false", dsUrlArg, dsUserArg, dsPassArg);
        assertThat(dryCtx).isNotInstanceOf(WebApplicationContext.class);
        assertThat(SpringApplication.exit(dryCtx)).isZero();
        assertZeroRowsInAllTables();

        // 2. --apply on trailing-space directory imports 'batch ' (SYN-BATCH-SPACE), NOT 'batch' (SYN-BATCH-PLAIN)
        SpringApplication validApp = new SpringApplication(WhatToCookApplication.class);
        validApp.setAdditionalProfiles("import");
        ConfigurableApplicationContext cliCtx = validApp.run(
                "--file=" + trailingSpaceBatchDir.toAbsolutePath(), "--apply", dsUrlArg, dsUserArg, dsPassArg);
        assertThat(cliCtx).isNotInstanceOf(WebApplicationContext.class);
        assertThat(cliCtx.getBeansOfType(ImportCliRunner.class)).hasSize(1);
        assertThat(SpringApplication.exit(cliCtx)).isZero();
        assertThat(recipeRepository.findById("SYN-BATCH-SPACE")).isPresent();
        assertThat(recipeRepository.findById("SYN-BATCH-PLAIN")).isEmpty();
        assertThat(auditLogRepository.count()).isEqualTo(14);

        // 3. Invalid CLI run under 'import' profile returns non-zero exit code
        SpringApplication invalidApp = new SpringApplication(WhatToCookApplication.class);
        invalidApp.setAdditionalProfiles("import");
        ConfigurableApplicationContext badCtx = invalidApp.run(
                "--file=" + parentDir.resolve("missing-dir").toAbsolutePath(), "--apply", dsUrlArg, dsUserArg, dsPassArg);
        assertThat(SpringApplication.exit(badCtx)).isNotZero();
    }

    @Test
    void defaultSpiceWarningSanitizesNewlinesBeforeLoggingWhilePreservingRawBusinessIdInStorage(
            @TempDir Path dir) throws Exception {
        String rawIdWithNewlines = "salt\nFORGED\rEXTRA";
        String catalogJson = """
                {
                  "ingredients": [
                    {
                      "id": "salt\\nFORGED\\rEXTRA",
                      "name": { "vi": "Muối mỏ", "en": "Rock salt" },
                      "aliases": [],
                      "defaultAvailable": true
                    }
                  ],
                  "units": [{ "id": "pinch", "name": { "vi": "nhúm", "en": "pinch" } }],
                  "cuisines": [{ "id": "vietnamese", "name": { "vi": "Việt", "en": "Vietnamese" } }]
                }
                """;
        String recipesJson = """
                [
                  {
                    "id": "SYN-SEC47",
                    "title": "Muối rang",
                    "language": "vi",
                    "cuisineId": "vietnamese",
                    "servings": 1,
                    "status": "draft",
                    "source": { "title": "Nguồn", "url": "https://example.com/sec47", "accessedOn": null },
                    "reviewNotes": [],
                    "ingredients": [
                      { "ingredientId": "salt\\nFORGED\\rEXTRA", "amountText": "1", "unitId": "pinch", "role": "main", "optional": false }
                    ],
                    "steps": ["Rang khô."]
                  }
                ]
                """;
        writeFixtureDir(dir, catalogJson, recipesJson);

        Logger serviceLogger = (Logger) LoggerFactory.getLogger(JsonImportService.class);
        ListAppender<ILoggingEvent> appender = new ListAppender<>();
        appender.start();
        serviceLogger.addAppender(appender);
        try {
            ImportReport first = importService.importPath(dir, true);
            assertThat(first.hasInvalid()).isFalse();
            assertThat(first.applied()).isTrue();
            assertThat(first.createCount()).isEqualTo(4);
            assertThat(first.warnings()).hasSize(1);
            assertThat(first.warnings().get(0))
                    .contains("salt FORGED EXTRA")
                    .doesNotContain("\n", "\r");

            assertThat(appender.list).hasSize(1);
            ILoggingEvent warnEvent = appender.list.get(0);
            assertThat(warnEvent.getLevel()).isEqualTo(Level.WARN);
            assertThat(warnEvent.getFormattedMessage())
                    .contains("salt FORGED EXTRA")
                    .doesNotContain("\n", "\r", rawIdWithNewlines);

            PatternLayout layout = new PatternLayout();
            layout.setContext(serviceLogger.getLoggerContext());
            layout.setPattern("%d{HH:mm:ss.SSS} %-5level %logger -- %msg%n");
            layout.start();
            String renderedLine = layout.doLayout(warnEvent);
            assertThat(renderedLine.stripTrailing().split("\\R", -1)).hasSize(1);
        } finally {
            serviceLogger.detachAppender(appender);
        }

        // Exact raw business ID (including newline/CR) must be preserved in DB and audit_log
        assertThat(jdbc.queryForObject("SELECT id FROM ingredient", String.class)).isEqualTo(rawIdWithNewlines);
        assertThat(jdbc.queryForObject("SELECT ingredient_id FROM recipe_ingredient", String.class))
                .isEqualTo(rawIdWithNewlines);
        assertThat(jdbc.queryForObject(
                        "SELECT target_id FROM audit_log WHERE target_type = 'ingredient'", String.class))
                .isEqualTo(rawIdWithNewlines);

        ImportReport second = importService.importPath(dir, true);
        assertThat(second.hasInvalid()).isFalse();
        assertThat(second.unchangedCount()).isEqualTo(4);
        assertThat(second.conflictCount()).isZero();
    }

    @Test
    void concurrentDistinctIdApplyImportsSerializeInPostgresPreventingAmbiguousCatalogWhileAllowingDisjointBatches(
            @TempDir Path baseDir) throws Exception {
        // Case 1: Name ("Garlic") vs Alias ("garlic") across distinct IDs
        Path c1A = writeSingleItemBatch(
                baseDir.resolve("c1-a"), "ing-garlic-a", "Tỏi ta", "Garlic", "[]", "unit-1a", "cuisine-1a", "REC-1A");
        Path c1B = writeSingleItemBatch(
                baseDir.resolve("c1-b"),
                "ing-leek-b",
                "Tỏi tây",
                "Leek",
                "[\"garlic\"]",
                "unit-1b",
                "cuisine-1b",
                "REC-1B");
        assertOneCommitsAndOtherIsInvalidWithValidCatalog(
                "name-vs-alias", runConcurrentApplyWithVerifiedPgAdvisoryContention(c1A, c1B));

        // Case 2: Normalized Name collision ("Hành tây" vs NFD + extra spaces "Ha\u0300nh   ta\u0302y") across distinct IDs
        Path c2A = writeSingleItemBatch(
                baseDir.resolve("c2-a"), "ing-name-a", "Hành tây", "Onion", "[]", "unit-2a", "cuisine-2a", "REC-2A");
        Path c2B = writeSingleItemBatch(
                baseDir.resolve("c2-b"),
                "ing-name-b",
                "Ha\\u0300nh   ta\\u0302y",
                "Yellow onion",
                "[]",
                "unit-2b",
                "cuisine-2b",
                "REC-2B");
        assertOneCommitsAndOtherIsInvalidWithValidCatalog(
                "normalized-names", runConcurrentApplyWithVerifiedPgAdvisoryContention(c2A, c2B));

        // Case 3: Normalized Alias collision ("đậu  hũ" vs "đậu hũ") bypassing raw LOWER(alias) unique index
        Path c3A = writeSingleItemBatch(
                baseDir.resolve("c3-a"),
                "ing-alias-a",
                "Đậu phụ A",
                "Tofu A",
                "[\"đậu  hũ\"]",
                "unit-3a",
                "cuisine-3a",
                "REC-3A");
        Path c3B = writeSingleItemBatch(
                baseDir.resolve("c3-b"),
                "ing-alias-b",
                "Đậu non B",
                "Silken tofu B",
                "[\"đậu hũ\"]",
                "unit-3b",
                "cuisine-3b",
                "REC-3B");
        assertOneCommitsAndOtherIsInvalidWithValidCatalog(
                "normalized-aliases", runConcurrentApplyWithVerifiedPgAdvisoryContention(c3A, c3B));

        // Case 4: Non-conflicting concurrent distinct-ID imports both succeed after serialization
        Path c4A = writeSingleItemBatch(
                baseDir.resolve("c4-a"), "ing-ginger-a", "Gừng", "Ginger", "[]", "unit-4a", "cuisine-4a", "REC-4A");
        Path c4B = writeSingleItemBatch(
                baseDir.resolve("c4-b"),
                "ing-turmeric-b",
                "Nghệ",
                "Turmeric",
                "[\"nghệ tươi\"]",
                "unit-4b",
                "cuisine-4b",
                "REC-4B");
        List<ImportReport> disjointReports = runConcurrentApplyWithVerifiedPgAdvisoryContention(c4A, c4B);
        assertThat(disjointReports).allSatisfy(r -> {
            assertThat(r.applied()).isTrue();
            assertThat(r.hasInvalid()).isFalse();
            assertThat(r.createCount()).isEqualTo(4);
        });
        assertThat(cuisineRepository.count()).isEqualTo(2);
        assertThat(unitRepository.count()).isEqualTo(2);
        assertThat(ingredientRepository.count()).isEqualTo(2);
        assertThat(recipeRepository.count()).isEqualTo(2);
        assertThat(auditLogRepository.count()).isEqualTo(8);
        assertThat(validateCommittedCatalog().isValid()).isTrue();

        // Case 5: Dry-run remains strictly read-only and does not block on the apply advisory lock
        cleanAllTables();
        CountDownLatch lockHeld = new CountDownLatch(1);
        CountDownLatch releaseLock = new CountDownLatch(1);
        ExecutorService lockHolder = Executors.newSingleThreadExecutor();
        try {
            Future<?> holderFuture = lockHolder.submit(() -> {
                TransactionTemplate tx = new TransactionTemplate(txManager);
                tx.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
                tx.executeWithoutResult(status -> {
                    jdbc.queryForObject(
                            "SELECT CAST(pg_advisory_xact_lock(?) AS text)",
                            String.class,
                            JsonImportService.CATALOG_ADVISORY_LOCK_KEY);
                    lockHeld.countDown();
                    try {
                        assertThat(releaseLock.await(10, TimeUnit.SECONDS)).isTrue();
                    } catch (InterruptedException ex) {
                        Thread.currentThread().interrupt();
                        throw new RuntimeException(ex);
                    }
                });
            });
            assertThat(lockHeld.await(10, TimeUnit.SECONDS)).isTrue();
            ImportReport dryWhileLocked = importService.importPath(c4A, false);
            assertThat(dryWhileLocked.applied()).isFalse();
            assertThat(dryWhileLocked.hasInvalid()).isFalse();
            assertThat(dryWhileLocked.createCount()).isEqualTo(4);
            assertZeroRowsInAllTables();
            releaseLock.countDown();
            holderFuture.get(10, TimeUnit.SECONDS);
        } finally {
            releaseLock.countDown();
            lockHolder.shutdownNow();
        }
    }

    private static Path writeSingleItemBatch(
            Path dir,
            String ingId,
            String nameVi,
            String nameEn,
            String aliasesJson,
            String unitId,
            String cuisineId,
            String recipeId)
            throws Exception {
        String catalog = """
                {
                  "ingredients": [
                    { "id": "%s", "name": { "vi": "%s", "en": "%s" }, "aliases": %s, "defaultAvailable": false }
                  ],
                  "units": [{ "id": "%s", "name": { "vi": "đơn vị %s", "en": "unit %s" } }],
                  "cuisines": [{ "id": "%s", "name": { "vi": "ẩm thực %s", "en": "cuisine %s" } }]
                }
                """.formatted(ingId, nameVi, nameEn, aliasesJson, unitId, unitId, unitId, cuisineId, cuisineId, cuisineId);
        String recipes = """
                [
                  {
                    "id": "%s",
                    "title": "Món %s",
                    "language": "vi",
                    "cuisineId": "%s",
                    "servings": 2,
                    "status": "draft",
                    "source": { "title": "Nguồn", "url": "https://example.com/%s", "accessedOn": null },
                    "reviewNotes": [],
                    "ingredients": [
                      { "ingredientId": "%s", "amountText": "1", "unitId": "%s", "role": "main", "optional": false }
                    ],
                    "steps": ["Chế biến."]
                  }
                ]
                """.formatted(recipeId, recipeId, cuisineId, recipeId, ingId, unitId);
        return writeFixtureDir(dir, catalog, recipes);
    }

    private List<ImportReport> runConcurrentApplyWithVerifiedPgAdvisoryContention(Path dirA, Path dirB)
            throws Exception {
        cleanAllTables();
        AtomicBoolean firstEnteredWrite = new AtomicBoolean(false);
        CountDownLatch winnerHoldingLockInWrite = new CountDownLatch(1);
        CountDownLatch releaseWinner = new CountDownLatch(1);
        CyclicBarrier startGate = new CyclicBarrier(2);

        auditService.setHook((actor, action, targetType, targetId, detail) -> {
            if (firstEnteredWrite.compareAndSet(false, true)) {
                winnerHoldingLockInWrite.countDown();
                try {
                    assertThat(releaseWinner.await(10, TimeUnit.SECONDS)).isTrue();
                } catch (InterruptedException ex) {
                    Thread.currentThread().interrupt();
                    throw new RuntimeException(ex);
                }
            }
        });

        ExecutorService pool = Executors.newFixedThreadPool(2);
        try {
            Future<ImportReport> fA = pool.submit(() -> {
                startGate.await(10, TimeUnit.SECONDS);
                return importService.importPath(dirA, true);
            });
            Future<ImportReport> fB = pool.submit(() -> {
                startGate.await(10, TimeUnit.SECONDS);
                return importService.importPath(dirB, true);
            });

            try {
                assertThat(winnerHoldingLockInWrite.await(10, TimeUnit.SECONDS)).isTrue();
                long deadlineNanos = System.nanoTime() + TimeUnit.SECONDS.toNanos(5);
                int waitingAdvisory = 0;
                while (System.nanoTime() < deadlineNanos) {
                    Integer waiting = jdbc.queryForObject(
                            "SELECT count(*) FROM pg_locks WHERE locktype = 'advisory' AND NOT granted",
                            Integer.class);
                    waitingAdvisory = waiting == null ? 0 : waiting;
                    if (waitingAdvisory == 1) {
                        break;
                    }
                    Thread.sleep(10);
                }
                assertThat(waitingAdvisory)
                        .as("Second session must block on PostgreSQL transaction advisory lock before reading snapshot")
                        .isEqualTo(1);
            } finally {
                releaseWinner.countDown();
                auditService.clearHook();
            }

            return List.of(fA.get(15, TimeUnit.SECONDS), fB.get(15, TimeUnit.SECONDS));
        } finally {
            releaseWinner.countDown();
            auditService.clearHook();
            pool.shutdownNow();
        }
    }

    private void assertOneCommitsAndOtherIsInvalidWithValidCatalog(String scenario, List<ImportReport> reports) {
        List<ImportReport> applied = reports.stream().filter(ImportReport::applied).toList();
        List<ImportReport> rejected = reports.stream().filter(r -> !r.applied()).toList();
        assertThat(applied).as("%s committed count", scenario).hasSize(1);
        assertThat(rejected).as("%s rejected count", scenario).hasSize(1);

        ImportReport winner = applied.get(0);
        assertThat(winner.hasInvalid()).isFalse();
        assertThat(winner.createCount()).isEqualTo(4);

        ImportReport loser = rejected.get(0);
        assertThat(loser.hasInvalid()).isTrue();
        assertThat(loser.createCount()).isZero();
        assertThat(loser.entries())
                .allMatch(e -> e.action() == Action.INVALID && e.detail().contains("AMBIGUOUS_ALIAS"));

        assertThat(cuisineRepository.count()).as("%s cuisines", scenario).isEqualTo(1);
        assertThat(unitRepository.count()).as("%s units", scenario).isEqualTo(1);
        assertThat(ingredientRepository.count()).as("%s ingredients", scenario).isEqualTo(1);
        assertThat(recipeRepository.count()).as("%s recipes", scenario).isEqualTo(1);
        assertThat(auditLogRepository.count()).as("%s audits", scenario).isEqualTo(4);

        ValidationResult committedValidation = validateCommittedCatalog();
        assertThat(committedValidation.isValid())
                .as("%s global CatalogValidator errors=%s", scenario, committedValidation.errors())
                .isTrue();
    }

    private ValidationResult validateCommittedCatalog() {
        List<IngredientDraft> ingredients = new ArrayList<>();
        for (Ingredient ing : ingredientRepository.findAllWithAliases()) {
            ingredients.add(new IngredientDraft(
                    ing.getId(),
                    new LocalizedName(ing.getNameVi(), ing.getNameEn()),
                    List.copyOf(ing.getAliases()),
                    ing.isDefaultAvailable()));
        }
        List<RefDraft> units = unitRepository.findAll().stream()
                .map(u -> new RefDraft(u.getId(), new LocalizedName(u.getNameVi(), u.getNameEn())))
                .toList();
        List<RefDraft> cuisines = cuisineRepository.findAll().stream()
                .map(c -> new RefDraft(c.getId(), new LocalizedName(c.getNameVi(), c.getNameEn())))
                .toList();
        return catalogValidator.validate(new CatalogDraft(ingredients, units, cuisines));
    }

    private void assertZeroRowsInAllTables() {
        for (String table : List.of(
                "cuisine",
                "unit",
                "ingredient",
                "ingredient_alias",
                "recipe",
                "recipe_ingredient",
                "recipe_step",
                "audit_log")) {
            assertThat(jdbc.queryForObject("SELECT count(*) FROM " + table, Integer.class))
                    .as("table %s count", table)
                    .isZero();
        }
    }
}
