package com.whattocook.catalog;

import static com.whattocook.common.validation.ValidationResult.AMBIGUOUS_ALIAS;
import static com.whattocook.common.validation.ValidationResult.DUPLICATE_ID;
import static com.whattocook.common.validation.ValidationResult.REQUIRED;
import static com.whattocook.common.validation.ValidationResult.TOO_LONG;

import com.whattocook.catalog.CatalogDraft.IngredientDraft;
import com.whattocook.catalog.CatalogDraft.LocalizedName;
import com.whattocook.catalog.CatalogDraft.RefDraft;
import com.whattocook.common.validation.ValidationResult;
import com.whattocook.common.validation.ValidationResult.Violation;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import org.springframework.stereotype.Component;

/**
 * Kiểm danh mục nguyên liệu, đơn vị và nhóm ẩm thực (T04 · BR-08, BR-09, BR-17).
 * Không khóa cứng 4 gia vị mặc định trong validator (chuyển thành cảnh báo ở T05).
 */
@Component
public class CatalogValidator {

    public static final int MAX_ID_LENGTH = 64;
    public static final int MAX_INGREDIENT_NAME_LENGTH = 150;
    public static final int MAX_REF_NAME_LENGTH = 100;

    private record Owner(int index, String label) {}

    public ValidationResult validate(CatalogDraft catalog) {
        if (catalog == null) {
            return new ValidationResult(List.of(new Violation("", REQUIRED, "Danh mục không được để trống")));
        }
        List<Violation> errors = new ArrayList<>();
        validateIngredients(catalog.ingredients(), errors);
        validateRefs(catalog.units(), "units", errors);
        validateRefs(catalog.cuisines(), "cuisines", errors);
        return new ValidationResult(errors);
    }

    /** Kiểm một nguyên liệu đơn lẻ theo quy tắc T04 và đối chiếu trùng tên/alias với các nguyên liệu khác. */
    public ValidationResult validateSingleIngredient(
            IngredientDraft item, Collection<IngredientDraft> existingOthers) {
        if (item == null) {
            return new ValidationResult(List.of(new Violation("", REQUIRED, "Nguyên liệu không được để trống")));
        }
        List<Violation> errors = new ArrayList<>();
        Set<String> ids = new HashSet<>();
        validateId(item.id(), "id", ids, errors);

        Map<String, Owner> owners = new HashMap<>();
        if (existingOthers != null) {
            for (IngredientDraft other : existingOthers) {
                if (other == null || (item.id() != null && Objects.equals(other.id(), item.id()))) {
                    continue;
                }
                String label = formatOwnerLabel(other);
                Owner otherOwner = new Owner(-1, label);
                if (other.name() != null) {
                    indexExistingOwner(other.name().vi(), otherOwner, owners);
                    indexExistingOwner(other.name().en(), otherOwner, owners);
                }
                if (other.aliases() != null) {
                    for (String alias : other.aliases()) {
                        indexExistingOwner(alias, otherOwner, owners);
                    }
                }
            }
        }

        Owner selfOwner = new Owner(0, NameNormalizer.hasText(item.id()) ? item.id() : "ingredient");
        validateIngredientFields(item, "", selfOwner, owners, errors);
        return new ValidationResult(errors);
    }

    /** Kiểm một đơn vị hoặc nhóm ẩm thực đơn lẻ theo quy tắc T04. */
    public ValidationResult validateSingleRef(RefDraft item) {
        if (item == null) {
            return new ValidationResult(List.of(new Violation("", REQUIRED, "Mục danh mục không được để trống")));
        }
        List<Violation> errors = new ArrayList<>();
        validateRefFields(item, "", new HashSet<>(), errors);
        return new ValidationResult(errors);
    }

    private static void indexExistingOwner(String rawValue, Owner owner, Map<String, Owner> owners) {
        if (!NameNormalizer.hasText(rawValue)) {
            return;
        }
        owners.putIfAbsent(NameNormalizer.normalize(rawValue), owner);
    }

    private static String formatOwnerLabel(IngredientDraft other) {
        String id = NameNormalizer.hasText(other.id()) ? other.id() : "";
        String vi = other.name() != null && NameNormalizer.hasText(other.name().vi())
                ? NameNormalizer.trimEcma(other.name().vi())
                : "";
        if (!vi.isEmpty() && !id.isEmpty()) {
            return vi + " (" + id + ")";
        }
        return !vi.isEmpty() ? vi : id;
    }

    private static void validateIngredients(List<IngredientDraft> ingredients, List<Violation> errors) {
        if (ingredients == null || ingredients.isEmpty()) {
            errors.add(new Violation("ingredients", REQUIRED, "Danh mục nguyên liệu không được để trống"));
            return;
        }
        Set<String> ids = new HashSet<>();
        Map<String, Owner> owners = new HashMap<>();
        for (int i = 0; i < ingredients.size(); i++) {
            String prefix = "ingredients[" + i + "]";
            IngredientDraft item = ingredients.get(i);
            if (item == null) {
                errors.add(new Violation(prefix, REQUIRED, "Mục nguyên liệu không được để trống"));
                continue;
            }
            validateId(item.id(), prefix + ".id", ids, errors);
            Owner owner = new Owner(i, NameNormalizer.hasText(item.id()) ? item.id() : prefix);
            validateIngredientFields(item, prefix + ".", owner, owners, errors);
        }
    }

    private static void validateIngredientFields(
            IngredientDraft item,
            String prefix,
            Owner owner,
            Map<String, Owner> owners,
            List<Violation> errors) {
        validateIngredientNames(item.name(), prefix + "name", owner, owners, errors);
        if (item.defaultAvailable() == null) {
            errors.add(new Violation(prefix + "defaultAvailable", REQUIRED, "Thiếu cờ defaultAvailable"));
        }
        if (item.aliases() == null) {
            errors.add(new Violation(prefix + "aliases", REQUIRED, "Thiếu danh sách aliases"));
        } else {
            for (int j = 0; j < item.aliases().size(); j++) {
                checkNameAndCollision(
                        item.aliases().get(j),
                        MAX_INGREDIENT_NAME_LENGTH,
                        prefix + "aliases[" + j + "]",
                        owner,
                        owners,
                        errors);
            }
        }
    }

    private static void validateIngredientNames(
            LocalizedName name,
            String path,
            Owner owner,
            Map<String, Owner> owners,
            List<Violation> errors) {
        if (name == null) {
            errors.add(new Violation(path, REQUIRED, "Thiếu tên song ngữ VI/EN"));
            return;
        }
        checkNameAndCollision(name.vi(), MAX_INGREDIENT_NAME_LENGTH, path + ".vi", owner, owners, errors);
        checkNameAndCollision(name.en(), MAX_INGREDIENT_NAME_LENGTH, path + ".en", owner, owners, errors);
    }

    private static void checkNameAndCollision(
            String value,
            int maxLength,
            String path,
            Owner owner,
            Map<String, Owner> owners,
            List<Violation> errors) {
        if (!NameNormalizer.hasText(value)) {
            errors.add(new Violation(path, REQUIRED, "Tên hoặc alias không được để trống"));
            return;
        }
        if (value.codePointCount(0, value.length()) > maxLength) {
            errors.add(new Violation(path, TOO_LONG, "Vượt quá độ dài tối đa " + maxLength + " ký tự"));
        }
        String normalized = NameNormalizer.normalize(value);
        Owner existing = owners.get(normalized);
        if (existing == null) {
            owners.put(normalized, owner);
        } else if (existing.index() != owner.index()) {
            // Alias/tên lặp trong cùng một nguyên liệu là hợp lệ ở T04 (T05/T16 khử trùng khi ghi)
            String message = existing.index() < 0
                    ? "Tên/alias '" + value + "' đã thuộc về: " + existing.label()
                    : "Tên/alias '" + value + "' trùng sau chuẩn hóa với nguyên liệu '" + existing.label() + "'";
            errors.add(new Violation(path, AMBIGUOUS_ALIAS, message));
        }
    }

    private static void validateRefs(List<RefDraft> items, String section, List<Violation> errors) {
        if (items == null || items.isEmpty()) {
            errors.add(new Violation(section, REQUIRED, "Danh mục " + section + " không được để trống"));
            return;
        }
        Set<String> ids = new HashSet<>();
        for (int i = 0; i < items.size(); i++) {
            String prefix = section + "[" + i + "]";
            RefDraft item = items.get(i);
            if (item == null) {
                errors.add(new Violation(prefix, REQUIRED, "Mục danh mục không được để trống"));
                continue;
            }
            validateRefFields(item, prefix + ".", ids, errors);
        }
    }

    private static void validateRefFields(
            RefDraft item, String prefix, Set<String> seenIds, List<Violation> errors) {
        validateId(item.id(), prefix + "id", seenIds, errors);
        LocalizedName name = item.name();
        if (name == null) {
            errors.add(new Violation(prefix + "name", REQUIRED, "Thiếu tên song ngữ VI/EN"));
        } else {
            validateText(name.vi(), MAX_REF_NAME_LENGTH, prefix + "name.vi", errors);
            validateText(name.en(), MAX_REF_NAME_LENGTH, prefix + "name.en", errors);
        }
    }

    private static void validateId(String id, String path, Set<String> seenIds, List<Violation> errors) {
        if (!NameNormalizer.hasText(id)) {
            errors.add(new Violation(path, REQUIRED, "ID không được để trống"));
            return;
        }
        if (id.codePointCount(0, id.length()) > MAX_ID_LENGTH) {
            errors.add(new Violation(path, TOO_LONG, "ID vượt quá " + MAX_ID_LENGTH + " ký tự"));
        }
        if (!seenIds.add(id)) {
            errors.add(new Violation(path, DUPLICATE_ID, "ID bị trùng: " + id));
        }
    }

    private static void validateText(String value, int maxLength, String path, List<Violation> errors) {
        if (!NameNormalizer.hasText(value)) {
            errors.add(new Violation(path, REQUIRED, "Giá trị không được để trống"));
        } else if (value.codePointCount(0, value.length()) > maxLength) {
            errors.add(new Violation(path, TOO_LONG, "Vượt quá độ dài tối đa " + maxLength + " ký tự"));
        }
    }
}
