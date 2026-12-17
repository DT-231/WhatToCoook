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
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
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
            validateIngredientNames(item.name(), prefix + ".name", owner, owners, errors);
            if (item.defaultAvailable() == null) {
                errors.add(new Violation(prefix + ".defaultAvailable", REQUIRED, "Thiếu cờ defaultAvailable"));
            }
            if (item.aliases() == null) {
                errors.add(new Violation(prefix + ".aliases", REQUIRED, "Thiếu danh sách aliases"));
            } else {
                for (int j = 0; j < item.aliases().size(); j++) {
                    checkNameAndCollision(
                            item.aliases().get(j),
                            MAX_INGREDIENT_NAME_LENGTH,
                            prefix + ".aliases[" + j + "]",
                            owner,
                            owners,
                            errors);
                }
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
            // Alias/tên lặp trong cùng một nguyên liệu là hợp lệ ở T04 (T05 sẽ khử trùng khi import)
            errors.add(new Violation(
                    path,
                    AMBIGUOUS_ALIAS,
                    "Tên/alias '" + value + "' trùng sau chuẩn hóa với nguyên liệu '" + existing.label() + "'"));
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
            validateId(item.id(), prefix + ".id", ids, errors);
            LocalizedName name = item.name();
            if (name == null) {
                errors.add(new Violation(prefix + ".name", REQUIRED, "Thiếu tên song ngữ VI/EN"));
            } else {
                validateText(name.vi(), MAX_REF_NAME_LENGTH, prefix + ".name.vi", errors);
                validateText(name.en(), MAX_REF_NAME_LENGTH, prefix + ".name.en", errors);
            }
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
