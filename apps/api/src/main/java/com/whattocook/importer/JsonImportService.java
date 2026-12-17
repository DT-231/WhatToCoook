package com.whattocook.importer;

import com.fasterxml.jackson.core.JsonParser;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.JsonMappingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.ObjectReader;
import com.whattocook.audit.AuditService;
import com.whattocook.catalog.CatalogDraft;
import com.whattocook.catalog.CatalogDraft.IngredientDraft;
import com.whattocook.catalog.CatalogDraft.LocalizedName;
import com.whattocook.catalog.CatalogDraft.RefDraft;
import com.whattocook.catalog.CatalogLookup;
import com.whattocook.catalog.CatalogRepositories.CuisineRepository;
import com.whattocook.catalog.CatalogRepositories.IngredientRepository;
import com.whattocook.catalog.CatalogRepositories.UnitRepository;
import com.whattocook.catalog.CatalogValidator;
import com.whattocook.catalog.Cuisine;
import com.whattocook.catalog.Ingredient;
import com.whattocook.catalog.NameNormalizer;
import com.whattocook.catalog.Unit;
import com.whattocook.common.validation.ValidationResult;
import com.whattocook.common.validation.ValidationResult.Violation;
import com.whattocook.importer.ImportReport.Action;
import com.whattocook.importer.ImportReport.Entry;
import com.whattocook.recipe.Recipe;
import com.whattocook.recipe.RecipeDraft;
import com.whattocook.recipe.RecipeDraft.IngredientLineDraft;
import com.whattocook.recipe.RecipeIngredient;
import com.whattocook.recipe.RecipeRepository;
import com.whattocook.recipe.RecipeStatus;
import com.whattocook.recipe.RecipeValidator;
import jakarta.persistence.EntityManager;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.TreeSet;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Nhập thư mục JSON danh mục ({@code catalog.json}) và công thức nháp ({@code recipes.sample.json}) vào PostgreSQL
 * (T05 · ADR-004 §Data 2–3 · MVP-14). Chỉ tạo mới ({@code EntityManager.persist}), không bao giờ ghi đè bản DB.
 */
@Service
public class JsonImportService {

    private static final Logger log = LoggerFactory.getLogger(JsonImportService.class);

    public static final String AUDIT_ACTOR = "import";
    public static final String AUDIT_ACTION = "IMPORT_CREATE";
    // Khóa giao dịch PostgreSQL để tuần tự hóa các lượt --apply trước khi đọc snapshot danh mục tới hết COMMIT (BR-08).
    public static final long CATALOG_ADVISORY_LOCK_KEY = 0x575443_434154_4C4BL;
    public static final Set<String> EXPECTED_DEFAULT_SPICES =
            Set.of("cooking-oil", "fish-sauce", "salt", "sugar");

    private static final List<RefDraft> PLACEHOLDER_REFS =
            List.of(new RefDraft("_", new LocalizedName("_", "_")));

    private final ObjectReader catalogReader;
    private final ObjectReader recipesReader;
    private final CatalogValidator catalogValidator;
    private final RecipeValidator recipeValidator;
    private final CuisineRepository cuisineRepository;
    private final UnitRepository unitRepository;
    private final IngredientRepository ingredientRepository;
    private final RecipeRepository recipeRepository;
    private final AuditService auditService;
    private final EntityManager entityManager;

    public JsonImportService(
            ObjectMapper objectMapper,
            CatalogValidator catalogValidator,
            RecipeValidator recipeValidator,
            CuisineRepository cuisineRepository,
            UnitRepository unitRepository,
            IngredientRepository ingredientRepository,
            RecipeRepository recipeRepository,
            AuditService auditService,
            EntityManager entityManager) {
        this.catalogReader = strictReader(objectMapper.readerFor(CatalogDraft.class));
        this.recipesReader = strictReader(objectMapper.readerFor(new TypeReference<List<RecipeDraft>>() {}));
        this.catalogValidator = catalogValidator;
        this.recipeValidator = recipeValidator;
        this.cuisineRepository = cuisineRepository;
        this.unitRepository = unitRepository;
        this.ingredientRepository = ingredientRepository;
        this.recipeRepository = recipeRepository;
        this.auditService = auditService;
        this.entityManager = entityManager;
    }

    private static ObjectReader strictReader(ObjectReader base) {
        return base.with(
                        DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES,
                        DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
                .with(JsonParser.Feature.STRICT_DUPLICATE_DETECTION);
    }

    @Transactional(rollbackFor = Exception.class)
    public ImportReport importPath(Path inputPath, boolean apply) {
        ParsedFiles parsed = parseInputFiles(inputPath);
        if (!parsed.fileErrors().isEmpty()) {
            return new ImportReport(apply, false, parsed.fileErrors(), List.of());
        }
        return executeImport(parsed.catalog(), parsed.recipes(), apply);
    }

    private ImportReport executeImport(CatalogDraft catalogDraft, List<RecipeDraft> recipeDrafts, boolean apply) {
        if (apply) {
            entityManager
                    .createNativeQuery("SELECT CAST(pg_advisory_xact_lock(:key) AS text)")
                    .setParameter("key", CATALOG_ADVISORY_LOCK_KEY)
                    .getSingleResult();
        }
        Map<String, Cuisine> dbCuisines = indexById(cuisineRepository.findAll(), Cuisine::getId);
        Map<String, Unit> dbUnits = indexById(unitRepository.findAll(), Unit::getId);
        Map<String, Ingredient> dbIngredients = indexById(ingredientRepository.findAllWithAliases(), Ingredient::getId);
        Map<String, Recipe> dbRecipes = indexById(recipeRepository.findAll(), Recipe::getId);

        List<Entry> invalidEntries = new ArrayList<>();
        Set<String> seenCatalogViolations = new HashSet<>();

        ValidationResult catResult = catalogValidator.validate(catalogDraft);
        for (Violation v : catResult.errors()) {
            String path = v.path().isEmpty() ? "catalog" : v.path();
            seenCatalogViolations.add(path + "|" + v.code());
            invalidEntries.add(toCatalogInvalidEntry(catalogDraft, v));
        }
        validateProspectiveCatalog(catalogDraft, dbIngredients, seenCatalogViolations, invalidEntries);

        CatalogLookup combinedLookup = buildCombinedLookup(catalogDraft, dbIngredients, dbUnits, dbCuisines);
        ValidationResult recResult = recipeValidator.validateAll(recipeDrafts, combinedLookup);
        for (Violation v : recResult.errors()) {
            invalidEntries.add(toRecipeInvalidEntry(recipeDrafts, v));
        }

        List<String> warnings = checkDefaultSpicesWarning(catalogDraft, dbIngredients);

        if (!invalidEntries.isEmpty()) {
            return new ImportReport(apply, false, invalidEntries, warnings);
        }

        Objects.requireNonNull(catalogDraft, "catalogDraft");
        Objects.requireNonNull(recipeDrafts, "recipeDrafts");

        List<Entry> planEntries = new ArrayList<>();
        List<Cuisine> cuisinesToCreate = new ArrayList<>();
        List<Unit> unitsToCreate = new ArrayList<>();
        List<Ingredient> ingredientsToCreate = new ArrayList<>();
        List<Recipe> recipesToCreate = new ArrayList<>();

        planCuisines(catalogDraft.cuisines(), dbCuisines, apply, planEntries, cuisinesToCreate);
        planUnits(catalogDraft.units(), dbUnits, apply, planEntries, unitsToCreate);
        planIngredients(catalogDraft.ingredients(), dbIngredients, apply, planEntries, ingredientsToCreate);
        planRecipes(recipeDrafts, dbRecipes, apply, planEntries, recipesToCreate);

        if (apply) {
            for (Cuisine c : cuisinesToCreate) {
                entityManager.persist(c);
                auditService.record(AUDIT_ACTOR, AUDIT_ACTION, "cuisine", c.getId(), null);
            }
            for (Unit u : unitsToCreate) {
                entityManager.persist(u);
                auditService.record(AUDIT_ACTOR, AUDIT_ACTION, "unit", u.getId(), null);
            }
            for (Ingredient ing : ingredientsToCreate) {
                entityManager.persist(ing);
                auditService.record(AUDIT_ACTOR, AUDIT_ACTION, "ingredient", ing.getId(), null);
            }
            if (!cuisinesToCreate.isEmpty() || !unitsToCreate.isEmpty() || !ingredientsToCreate.isEmpty()) {
                entityManager.flush();
            }
            for (Recipe r : recipesToCreate) {
                entityManager.persist(r);
                auditService.record(AUDIT_ACTOR, AUDIT_ACTION, "recipe", r.getId(), "status=" + r.getStatus().dbValue());
            }
            entityManager.flush();
        }

        return new ImportReport(apply, apply, planEntries, warnings);
    }

    /**
     * Kiểm trạng thái danh mục dự kiến sau import (bản DB thực tế + chỉ các mục mới chưa có ID trong DB)
     * bằng chính {@link CatalogValidator} dùng chung — không lặp quy tắc kiểm trùng tên/alias và không chặn
     * các mục đã có trong DB (sẽ chỉ báo conflict, không ghi đè).
     */
    private void validateProspectiveCatalog(
            CatalogDraft catalogDraft,
            Map<String, Ingredient> dbIngredients,
            Set<String> seenCatalogViolations,
            List<Entry> invalidEntries) {
        if (catalogDraft == null || catalogDraft.ingredients() == null || dbIngredients.isEmpty()) {
            return;
        }
        List<IngredientDraft> prospective = new ArrayList<>();
        for (Ingredient existing : dbIngredients.values()) {
            prospective.add(new IngredientDraft(
                    existing.getId(),
                    new LocalizedName(existing.getNameVi(), existing.getNameEn()),
                    List.copyOf(existing.getAliases()),
                    existing.isDefaultAvailable()));
        }
        int dbCount = prospective.size();
        List<Integer> origIndices = new ArrayList<>();
        List<IngredientDraft> incoming = catalogDraft.ingredients();
        for (int i = 0; i < incoming.size(); i++) {
            IngredientDraft item = incoming.get(i);
            if (item != null && (!NameNormalizer.hasText(item.id()) || !dbIngredients.containsKey(item.id()))) {
                prospective.add(item);
                origIndices.add(i);
            }
        }
        if (origIndices.isEmpty()) {
            return;
        }

        ValidationResult prospectiveResult =
                catalogValidator.validate(new CatalogDraft(prospective, PLACEHOLDER_REFS, PLACEHOLDER_REFS));
        for (Violation v : prospectiveResult.errors()) {
            int pIdx = extractLeadingIndex(v.path(), "ingredients[");
            if (pIdx < dbCount) {
                continue;
            }
            int origIdx = origIndices.get(pIdx - dbCount);
            String remappedPath =
                    "ingredients[" + origIdx + "]" + v.path().substring(("ingredients[" + pIdx + "]").length());
            if (seenCatalogViolations.add(remappedPath + "|" + v.code())) {
                invalidEntries.add(toCatalogInvalidEntry(
                        catalogDraft, new Violation(remappedPath, v.code(), v.message())));
            }
        }
    }

    private static CatalogLookup buildCombinedLookup(
            CatalogDraft catalogDraft,
            Map<String, Ingredient> dbIngredients,
            Map<String, Unit> dbUnits,
            Map<String, Cuisine> dbCuisines) {
        Set<String> ingIds = new HashSet<>(dbIngredients.keySet());
        Set<String> unitIds = new HashSet<>(dbUnits.keySet());
        Set<String> cuisineIds = new HashSet<>(dbCuisines.keySet());
        if (catalogDraft != null) {
            if (catalogDraft.ingredients() != null) {
                for (IngredientDraft i : catalogDraft.ingredients()) {
                    if (i != null && i.id() != null) {
                        ingIds.add(i.id());
                    }
                }
            }
            if (catalogDraft.units() != null) {
                for (RefDraft u : catalogDraft.units()) {
                    if (u != null && u.id() != null) {
                        unitIds.add(u.id());
                    }
                }
            }
            if (catalogDraft.cuisines() != null) {
                for (RefDraft c : catalogDraft.cuisines()) {
                    if (c != null && c.id() != null) {
                        cuisineIds.add(c.id());
                    }
                }
            }
        }
        return CatalogLookup.of(ingIds, unitIds, cuisineIds);
    }

    private static List<String> checkDefaultSpicesWarning(
            CatalogDraft catalogDraft, Map<String, Ingredient> dbIngredients) {
        if (catalogDraft == null || catalogDraft.ingredients() == null || catalogDraft.ingredients().isEmpty()) {
            return List.of();
        }
        Set<String> fileDefaults = new TreeSet<>();
        Map<String, Boolean> effectiveAvailability = new HashMap<>();
        for (Ingredient dbIng : dbIngredients.values()) {
            effectiveAvailability.put(dbIng.getId(), dbIng.isDefaultAvailable());
        }
        for (IngredientDraft item : catalogDraft.ingredients()) {
            if (item == null || !NameNormalizer.hasText(item.id()) || item.defaultAvailable() == null) {
                continue;
            }
            String id = item.id();
            if (item.defaultAvailable()) {
                fileDefaults.add(id);
            }
            effectiveAvailability.putIfAbsent(id, item.defaultAvailable());
        }
        Set<String> effectiveDefaults = effectiveAvailability.entrySet().stream()
                .filter(Map.Entry::getValue)
                .map(Map.Entry::getKey)
                .collect(Collectors.toCollection(TreeSet::new));

        if (!fileDefaults.equals(EXPECTED_DEFAULT_SPICES) || !effectiveDefaults.equals(EXPECTED_DEFAULT_SPICES)) {
            Set<String> expectedSorted = new TreeSet<>(EXPECTED_DEFAULT_SPICES);
            String msg = ImportReport.sanitizeCell("Bộ gia vị mặc định khác "
                    + expectedSorted
                    + " (file="
                    + fileDefaults
                    + ", effective="
                    + effectiveDefaults
                    + ")");
            log.warn(msg);
            return List.of(msg);
        }
        return List.of();
    }

    private static void planCuisines(
            List<RefDraft> drafts,
            Map<String, Cuisine> dbCuisines,
            boolean apply,
            List<Entry> entries,
            List<Cuisine> toCreate) {
        for (int i = 0; i < drafts.size(); i++) {
            RefDraft d = drafts.get(i);
            String id = d.id();
            String path = "cuisines[" + i + "]";
            Cuisine existing = dbCuisines.get(id);
            CanonicalRef incoming = CanonicalRef.fromDraft(d);
            if (existing == null) {
                entries.add(new Entry("cuisine", id, path, Action.CREATE, apply ? "created" : "dry-run"));
                toCreate.add(new Cuisine(incoming.id(), incoming.nameVi(), incoming.nameEn()));
            } else {
                CanonicalRef current = new CanonicalRef(existing.getId(), existing.getNameVi(), existing.getNameEn());
                if (incoming.equals(current)) {
                    entries.add(new Entry("cuisine", id, path, Action.UNCHANGED, ""));
                } else {
                    entries.add(new Entry("cuisine", id, path, Action.CONFLICT, describeRefDiff(incoming, current)));
                }
            }
        }
    }

    private static void planUnits(
            List<RefDraft> drafts,
            Map<String, Unit> dbUnits,
            boolean apply,
            List<Entry> entries,
            List<Unit> toCreate) {
        for (int i = 0; i < drafts.size(); i++) {
            RefDraft d = drafts.get(i);
            String id = d.id();
            String path = "units[" + i + "]";
            Unit existing = dbUnits.get(id);
            CanonicalRef incoming = CanonicalRef.fromDraft(d);
            if (existing == null) {
                entries.add(new Entry("unit", id, path, Action.CREATE, apply ? "created" : "dry-run"));
                toCreate.add(new Unit(incoming.id(), incoming.nameVi(), incoming.nameEn()));
            } else {
                CanonicalRef current = new CanonicalRef(existing.getId(), existing.getNameVi(), existing.getNameEn());
                if (incoming.equals(current)) {
                    entries.add(new Entry("unit", id, path, Action.UNCHANGED, ""));
                } else {
                    entries.add(new Entry("unit", id, path, Action.CONFLICT, describeRefDiff(incoming, current)));
                }
            }
        }
    }

    private static void planIngredients(
            List<IngredientDraft> drafts,
            Map<String, Ingredient> dbIngredients,
            boolean apply,
            List<Entry> entries,
            List<Ingredient> toCreate) {
        for (int i = 0; i < drafts.size(); i++) {
            IngredientDraft d = drafts.get(i);
            String id = d.id();
            String path = "ingredients[" + i + "]";
            List<String> dedupedAliases = dedupeAliases(d.aliases());
            CanonicalIngredient incoming = new CanonicalIngredient(
                    id, d.name().vi(), d.name().en(), d.defaultAvailable(), Set.copyOf(dedupedAliases));
            Ingredient existing = dbIngredients.get(id);
            if (existing == null) {
                entries.add(new Entry("ingredient", id, path, Action.CREATE, apply ? "created" : "dry-run"));
                toCreate.add(new Ingredient(
                        incoming.id(), incoming.nameVi(), incoming.nameEn(), incoming.defaultAvailable(), dedupedAliases));
            } else {
                CanonicalIngredient current = new CanonicalIngredient(
                        existing.getId(),
                        existing.getNameVi(),
                        existing.getNameEn(),
                        existing.isDefaultAvailable(),
                        Set.copyOf(existing.getAliases()));
                if (incoming.equals(current)) {
                    entries.add(new Entry("ingredient", id, path, Action.UNCHANGED, ""));
                } else {
                    entries.add(new Entry("ingredient", id, path, Action.CONFLICT, describeIngredientDiff(incoming, current)));
                }
            }
        }
    }

    private static void planRecipes(
            List<RecipeDraft> drafts,
            Map<String, Recipe> dbRecipes,
            boolean apply,
            List<Entry> entries,
            List<Recipe> toCreate) {
        for (int i = 0; i < drafts.size(); i++) {
            RecipeDraft d = drafts.get(i);
            String id = d.id();
            String path = "recipes[" + i + "]";
            CanonicalRecipe incoming = CanonicalRecipe.fromDraft(d);
            Recipe existing = dbRecipes.get(id);
            if (existing == null) {
                entries.add(new Entry("recipe", id, path, Action.CREATE, apply ? "created" : "dry-run"));
                toCreate.add(toRecipeEntity(incoming));
            } else {
                CanonicalRecipe current = CanonicalRecipe.fromEntity(existing);
                if (incoming.equals(current)) {
                    entries.add(new Entry("recipe", id, path, Action.UNCHANGED, ""));
                } else {
                    entries.add(new Entry("recipe", id, path, Action.CONFLICT, describeRecipeDiff(incoming, current)));
                }
            }
        }
    }

    private static Recipe toRecipeEntity(CanonicalRecipe c) {
        List<RecipeIngredient> lines = c.ingredients().stream()
                .map(l -> new RecipeIngredient(
                        l.position(), l.ingredientId(), l.amountText(), l.unitId(), l.role(), l.optional()))
                .toList();
        String persistedNotes = c.reviewNotes().isEmpty() ? null : c.reviewNotes();
        return new Recipe(
                c.id(),
                c.title(),
                c.language(),
                c.cuisineId(),
                c.servings(),
                RecipeStatus.valueOf(c.status().toUpperCase(Locale.ROOT)),
                c.sourceTitle(),
                c.sourceUrl(),
                c.sourceAccessedOn(),
                persistedNotes,
                lines,
                c.steps());
    }

    /** Khử trùng alias cùng một nguyên liệu bằng khóa chuẩn hóa tên và LOWER(alias), giữ nguyên chuỗi gốc. */
    static List<String> dedupeAliases(Collection<String> rawAliases) {
        if (rawAliases == null || rawAliases.isEmpty()) {
            return List.of();
        }
        Set<String> seenNorm = new HashSet<>();
        Set<String> seenLower = new HashSet<>();
        List<String> result = new ArrayList<>();
        for (String raw : rawAliases) {
            String normKey = NameNormalizer.normalize(raw);
            String lowerKey = raw.toLowerCase(Locale.ROOT);
            if (!seenNorm.contains(normKey) && !seenLower.contains(lowerKey)) {
                seenNorm.add(normKey);
                seenLower.add(lowerKey);
                result.add(raw);
            }
        }
        return result;
    }

    static String joinReviewNotes(List<String> notes) {
        if (notes == null || notes.isEmpty()) {
            return "";
        }
        return String.join("\n", notes);
    }

    private ParsedFiles parseInputFiles(Path inputPath) {
        if (inputPath == null || !Files.exists(inputPath)) {
            String p = inputPath == null ? "file" : inputPath.toString();
            return new ParsedFiles(
                    null,
                    null,
                    List.of(new Entry("file", "-", p, Action.INVALID, "FILE_NOT_FOUND: Không tìm thấy đường dẫn " + p)));
        }
        if (!Files.isDirectory(inputPath)) {
            return new ParsedFiles(
                    null,
                    null,
                    List.of(new Entry(
                            "file",
                            "-",
                            inputPath.toString(),
                            Action.INVALID,
                            "INVALID_DIRECTORY: --file phải là thư mục chứa catalog.json và recipes.sample.json")));
        }

        Path catalogFile = inputPath.resolve("catalog.json");
        Path recipesFile = inputPath.resolve("recipes.sample.json");
        List<Entry> errors = new ArrayList<>();
        if (!Files.isRegularFile(catalogFile)) {
            errors.add(new Entry("catalog", "-", "catalog.json", Action.INVALID, "FILE_NOT_FOUND: Thiếu catalog.json"));
        }
        if (!Files.isRegularFile(recipesFile)) {
            errors.add(new Entry(
                    "recipe",
                    "-",
                    "recipes.sample.json",
                    Action.INVALID,
                    "FILE_NOT_FOUND: Thiếu recipes.sample.json"));
        }
        if (!errors.isEmpty()) {
            return new ParsedFiles(null, null, errors);
        }

        CatalogDraft catalog = null;
        try {
            catalog = catalogReader.readValue(catalogFile.toFile());
        } catch (JsonMappingException ex) {
            String path = formatJacksonPath("", "catalog", ex.getPath());
            errors.add(new Entry("catalog", "-", path, Action.INVALID, "INVALID_JSON: " + ex.getOriginalMessage()));
        } catch (JsonProcessingException ex) {
            errors.add(new Entry("catalog", "-", "catalog", Action.INVALID, "INVALID_JSON: " + ex.getOriginalMessage()));
        } catch (IOException ex) {
            errors.add(new Entry("catalog", "-", "catalog.json", Action.INVALID, "IO_ERROR: " + ex.getMessage()));
        }

        List<RecipeDraft> recipes = null;
        try {
            recipes = recipesReader.readValue(recipesFile.toFile());
        } catch (JsonMappingException ex) {
            String path = formatJacksonPath("recipes", "recipes", ex.getPath());
            errors.add(new Entry("recipe", "-", path, Action.INVALID, "INVALID_JSON: " + ex.getOriginalMessage()));
        } catch (JsonProcessingException ex) {
            errors.add(new Entry("recipe", "-", "recipes", Action.INVALID, "INVALID_JSON: " + ex.getOriginalMessage()));
        } catch (IOException ex) {
            errors.add(new Entry("recipe", "-", "recipes.sample.json", Action.INVALID, "IO_ERROR: " + ex.getMessage()));
        }

        return new ParsedFiles(catalog, recipes, errors);
    }

    static String formatJacksonPath(String rootPrefix, String fallback, List<JsonMappingException.Reference> refs) {
        if (refs == null || refs.isEmpty()) {
            return fallback;
        }
        StringBuilder sb = new StringBuilder(rootPrefix);
        for (JsonMappingException.Reference ref : refs) {
            if (ref.getIndex() >= 0) {
                sb.append('[').append(ref.getIndex()).append(']');
            } else if (ref.getFieldName() != null) {
                if (!sb.isEmpty()) {
                    sb.append('.');
                }
                sb.append(ref.getFieldName());
            }
        }
        return sb.isEmpty() ? fallback : sb.toString();
    }

    private static Entry toCatalogInvalidEntry(CatalogDraft catalog, Violation v) {
        String path = v.path().isEmpty() ? "catalog" : v.path();
        String type = "catalog";
        String id = "-";
        int idx = extractLeadingIndex(path, "ingredients[");
        if (idx >= 0) {
            type = "ingredient";
            if (catalog != null
                    && catalog.ingredients() != null
                    && idx < catalog.ingredients().size()
                    && catalog.ingredients().get(idx) != null) {
                String rawId = catalog.ingredients().get(idx).id();
                if (NameNormalizer.hasText(rawId)) {
                    id = rawId;
                }
            }
        } else if ((idx = extractLeadingIndex(path, "units[")) >= 0) {
            type = "unit";
            if (catalog != null
                    && catalog.units() != null
                    && idx < catalog.units().size()
                    && catalog.units().get(idx) != null) {
                String rawId = catalog.units().get(idx).id();
                if (NameNormalizer.hasText(rawId)) {
                    id = rawId;
                }
            }
        } else if ((idx = extractLeadingIndex(path, "cuisines[")) >= 0) {
            type = "cuisine";
            if (catalog != null
                    && catalog.cuisines() != null
                    && idx < catalog.cuisines().size()
                    && catalog.cuisines().get(idx) != null) {
                String rawId = catalog.cuisines().get(idx).id();
                if (NameNormalizer.hasText(rawId)) {
                    id = rawId;
                }
            }
        }
        return new Entry(type, id, path, Action.INVALID, v.code() + ": " + v.message());
    }

    private static Entry toRecipeInvalidEntry(List<RecipeDraft> recipes, Violation v) {
        String path = v.path().isEmpty() ? "recipes" : v.path();
        String id = "-";
        int idx = extractLeadingIndex(path, "recipes[");
        if (recipes != null && idx >= 0 && idx < recipes.size() && recipes.get(idx) != null) {
            String rawId = recipes.get(idx).id();
            if (NameNormalizer.hasText(rawId)) {
                id = rawId;
            }
        }
        return new Entry("recipe", id, path, Action.INVALID, v.code() + ": " + v.message());
    }

    private static int extractLeadingIndex(String path, String prefix) {
        if (!path.startsWith(prefix)) {
            return -1;
        }
        int close = path.indexOf(']', prefix.length());
        if (close < 0) {
            return -1;
        }
        try {
            return Integer.parseInt(path.substring(prefix.length(), close));
        } catch (NumberFormatException ex) {
            return -1;
        }
    }

    private static String describeRefDiff(CanonicalRef incoming, CanonicalRef current) {
        List<String> diffs = new ArrayList<>();
        if (!Objects.equals(incoming.nameVi(), current.nameVi())) {
            diffs.add("name.vi");
        }
        if (!Objects.equals(incoming.nameEn(), current.nameEn())) {
            diffs.add("name.en");
        }
        return "DB differs (preserved): " + String.join(", ", diffs);
    }

    private static String describeIngredientDiff(CanonicalIngredient incoming, CanonicalIngredient current) {
        List<String> diffs = new ArrayList<>();
        if (!Objects.equals(incoming.nameVi(), current.nameVi())) {
            diffs.add("name.vi");
        }
        if (!Objects.equals(incoming.nameEn(), current.nameEn())) {
            diffs.add("name.en");
        }
        if (incoming.defaultAvailable() != current.defaultAvailable()) {
            diffs.add("defaultAvailable");
        }
        if (!Objects.equals(incoming.aliases(), current.aliases())) {
            diffs.add("aliases");
        }
        return "DB differs (preserved): " + String.join(", ", diffs);
    }

    private static String describeRecipeDiff(CanonicalRecipe incoming, CanonicalRecipe current) {
        List<String> diffs = new ArrayList<>();
        if (!Objects.equals(incoming.title(), current.title())) {
            diffs.add("title");
        }
        if (!Objects.equals(incoming.language(), current.language())) {
            diffs.add("language");
        }
        if (!Objects.equals(incoming.cuisineId(), current.cuisineId())) {
            diffs.add("cuisineId");
        }
        if (incoming.servings() != current.servings()) {
            diffs.add("servings");
        }
        if (!Objects.equals(incoming.status(), current.status())) {
            diffs.add("status");
        }
        if (!Objects.equals(incoming.sourceTitle(), current.sourceTitle())) {
            diffs.add("source.title");
        }
        if (!Objects.equals(incoming.sourceUrl(), current.sourceUrl())) {
            diffs.add("source.url");
        }
        if (!Objects.equals(incoming.sourceAccessedOn(), current.sourceAccessedOn())) {
            diffs.add("source.accessedOn");
        }
        if (!Objects.equals(incoming.reviewNotes(), current.reviewNotes())) {
            diffs.add("reviewNotes");
        }
        if (!Objects.equals(incoming.ingredients(), current.ingredients())) {
            diffs.add("ingredients");
        }
        if (!Objects.equals(incoming.steps(), current.steps())) {
            diffs.add("steps");
        }
        return "DB differs (preserved): " + String.join(", ", diffs);
    }

    private static <T> Map<String, T> indexById(List<T> items, Function<T, String> idFn) {
        Map<String, T> map = new LinkedHashMap<>();
        for (T item : items) {
            map.put(idFn.apply(item), item);
        }
        return map;
    }

    private record ParsedFiles(CatalogDraft catalog, List<RecipeDraft> recipes, List<Entry> fileErrors) {}

    private record CanonicalRef(String id, String nameVi, String nameEn) {
        static CanonicalRef fromDraft(RefDraft d) {
            return new CanonicalRef(d.id(), d.name().vi(), d.name().en());
        }
    }

    private record CanonicalIngredient(
            String id, String nameVi, String nameEn, boolean defaultAvailable, Set<String> aliases) {}

    private record CanonicalIngredientLine(
            int position, String ingredientId, String amountText, String unitId, String role, boolean optional) {}

    private record CanonicalRecipe(
            String id,
            String title,
            String language,
            String cuisineId,
            int servings,
            String status,
            String sourceTitle,
            String sourceUrl,
            LocalDate sourceAccessedOn,
            String reviewNotes,
            List<CanonicalIngredientLine> ingredients,
            List<String> steps) {

        static CanonicalRecipe fromDraft(RecipeDraft d) {
            List<CanonicalIngredientLine> lines = new ArrayList<>(d.ingredients().size());
            for (int i = 0; i < d.ingredients().size(); i++) {
                IngredientLineDraft l = d.ingredients().get(i);
                lines.add(new CanonicalIngredientLine(
                        i, l.ingredientId(), l.amountText(), l.unitId(), l.role(), l.optional()));
            }
            return new CanonicalRecipe(
                    d.id(),
                    d.title(),
                    d.language(),
                    d.cuisineId(),
                    d.servings(),
                    d.status(),
                    d.source().title(),
                    d.source().url(),
                    d.source().accessedOn(),
                    joinReviewNotes(d.reviewNotes()),
                    List.copyOf(lines),
                    List.copyOf(d.steps()));
        }

        static CanonicalRecipe fromEntity(Recipe r) {
            List<CanonicalIngredientLine> lines = r.getIngredients().stream()
                    .map(l -> new CanonicalIngredientLine(
                            l.getPosition(),
                            l.getIngredientId(),
                            l.getAmountText(),
                            l.getUnitId(),
                            l.getRole(),
                            l.isOptional()))
                    .toList();
            String notes = r.getReviewNotes() == null ? "" : r.getReviewNotes();
            return new CanonicalRecipe(
                    r.getId(),
                    r.getTitle(),
                    r.getLanguage(),
                    r.getCuisineId(),
                    r.getServings(),
                    r.getStatus().dbValue(),
                    r.getSourceTitle(),
                    r.getSourceUrl(),
                    r.getSourceAccessedOn(),
                    notes,
                    lines,
                    List.copyOf(r.getSteps()));
        }
    }
}
