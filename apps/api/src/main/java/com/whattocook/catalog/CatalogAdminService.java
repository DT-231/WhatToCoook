package com.whattocook.catalog;

import static com.whattocook.common.validation.ValidationResult.AMBIGUOUS_ALIAS;
import static com.whattocook.common.validation.ValidationResult.DUPLICATE_ID;

import com.whattocook.catalog.CatalogAdminController.CatalogAdminListResponse;
import com.whattocook.catalog.CatalogAdminController.IngredientAdminDto;
import com.whattocook.catalog.CatalogAdminController.IngredientAdminRequest;
import com.whattocook.catalog.CatalogAdminController.RefAdminDto;
import com.whattocook.catalog.CatalogAdminController.RefAdminRequest;
import com.whattocook.catalog.CatalogAdminTxService.CatalogKind;
import com.whattocook.common.ApiExceptionHandler.FieldError;
import java.util.List;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.stereotype.Service;
import org.springframework.web.ErrorResponseException;

/** Điều phối quản trị danh mục (T16): ủy quyền giao dịch cho {@link CatalogAdminTxService} và ánh xạ lỗi FK race sau rollback. */
@Service
public class CatalogAdminService {

    static final String NO_STORE = "no-store";
    static final int MAX_LIST_SIZE = 100;
    static final int DEFAULT_LIST_SIZE = 20;

    private final CatalogAdminTxService txService;

    public CatalogAdminService(CatalogAdminTxService txService) {
        this.txService = txService;
    }

    public CatalogAdminListResponse<IngredientAdminDto> listIngredients(String q, int page, int size) {
        return txService.listIngredients(q, page, size);
    }

    public IngredientAdminDto getIngredient(String id) {
        return txService.getIngredient(id);
    }

    public IngredientAdminDto createIngredient(String actor, IngredientAdminRequest request) {
        return txService.createIngredient(actor, request);
    }

    public IngredientAdminDto updateIngredient(String actor, String id, IngredientAdminRequest request) {
        return txService.updateIngredient(actor, id, request);
    }

    public void deleteIngredient(String actor, String id) {
        deleteCatalogItem(CatalogKind.INGREDIENT, actor, id);
    }

    public CatalogAdminListResponse<RefAdminDto> listUnits(String q, int page, int size) {
        return txService.listRefs(CatalogKind.UNIT, q, page, size);
    }

    public RefAdminDto getUnit(String id) {
        return txService.getRef(CatalogKind.UNIT, id);
    }

    public RefAdminDto createUnit(String actor, RefAdminRequest request) {
        return txService.createRef(CatalogKind.UNIT, actor, request);
    }

    public RefAdminDto updateUnit(String actor, String id, RefAdminRequest request) {
        return txService.updateRef(CatalogKind.UNIT, actor, id, request);
    }

    public void deleteUnit(String actor, String id) {
        deleteCatalogItem(CatalogKind.UNIT, actor, id);
    }

    public CatalogAdminListResponse<RefAdminDto> listCuisines(String q, int page, int size) {
        return txService.listRefs(CatalogKind.CUISINE, q, page, size);
    }

    public RefAdminDto getCuisine(String id) {
        return txService.getRef(CatalogKind.CUISINE, id);
    }

    public RefAdminDto createCuisine(String actor, RefAdminRequest request) {
        return txService.createRef(CatalogKind.CUISINE, actor, request);
    }

    public RefAdminDto updateCuisine(String actor, String id, RefAdminRequest request) {
        return txService.updateRef(CatalogKind.CUISINE, actor, id, request);
    }

    public void deleteCuisine(String actor, String id) {
        deleteCatalogItem(CatalogKind.CUISINE, actor, id);
    }

    private void deleteCatalogItem(CatalogKind kind, String actor, String id) {
        if (!isLookupCandidate(id)) {
            throw notFound(kind);
        }
        try {
            txService.deleteInTransaction(kind, actor, id);
        } catch (RuntimeException ex) {
            if (CatalogAdminTxService.isConstraintViolation(ex, "23503", kind.fkConstraint())) {
                long count = txService.countDistinctRecipesInNewTx(kind, id);
                throw inUse(kind, Math.max(1L, count));
            }
            if (CatalogAdminTxService.isOptimisticLockFailure(ex)) {
                throw staleVersion();
            }
            throw ex;
        }
    }

    static boolean isLookupCandidate(String id) {
        return NameNormalizer.hasText(id)
                && id.indexOf('\0') < 0
                && id.codePointCount(0, id.length()) <= CatalogValidator.MAX_ID_LENGTH;
    }

    static ErrorResponseException validationFailed(List<FieldError> errors) {
        ProblemDetail pd = ProblemDetail.forStatusAndDetail(HttpStatus.BAD_REQUEST, "Dữ liệu không hợp lệ");
        pd.setProperty("code", "VALIDATION_FAILED");
        pd.setProperty("errors", List.copyOf(errors));
        return noStoreProblem(HttpStatus.BAD_REQUEST, pd);
    }

    static ErrorResponseException notFound(CatalogKind kind) {
        ProblemDetail pd = ProblemDetail.forStatusAndDetail(
                HttpStatus.NOT_FOUND, "Không tìm thấy " + kind.viLabel());
        pd.setProperty("code", "NOT_FOUND");
        return noStoreProblem(HttpStatus.NOT_FOUND, pd);
    }

    static ErrorResponseException staleVersion() {
        ProblemDetail pd = ProblemDetail.forStatusAndDetail(
                HttpStatus.CONFLICT, "Nội dung đã thay đổi. Hãy xem lại trước khi tiếp tục.");
        pd.setProperty("code", "STALE_VERSION");
        return noStoreProblem(HttpStatus.CONFLICT, pd);
    }

    static ErrorResponseException duplicateId(CatalogKind kind, String id) {
        ProblemDetail pd = ProblemDetail.forStatusAndDetail(
                HttpStatus.CONFLICT, "ID " + kind.viLabel() + " đã tồn tại: " + id);
        pd.setProperty("code", DUPLICATE_ID);
        return noStoreProblem(HttpStatus.CONFLICT, pd);
    }

    static ErrorResponseException ambiguousAlias(List<FieldError> errors) {
        String detail = errors.isEmpty()
                ? "Tên hoặc alias bị trùng với nguyên liệu khác"
                : errors.get(0).message();
        ProblemDetail pd = ProblemDetail.forStatusAndDetail(HttpStatus.CONFLICT, detail);
        pd.setProperty("code", AMBIGUOUS_ALIAS);
        pd.setProperty("errors", List.copyOf(errors));
        return noStoreProblem(HttpStatus.CONFLICT, pd);
    }

    static ErrorResponseException inUse(CatalogKind kind, long recipeCount) {
        ProblemDetail pd = ProblemDetail.forStatusAndDetail(
                HttpStatus.CONFLICT,
                "Không thể xóa " + kind.viLabel() + " vì đang được " + recipeCount + " công thức tham chiếu.");
        pd.setProperty("code", "IN_USE");
        pd.setProperty("recipeCount", recipeCount);
        return noStoreProblem(HttpStatus.CONFLICT, pd);
    }

    private static ErrorResponseException noStoreProblem(HttpStatus status, ProblemDetail pd) {
        ErrorResponseException ex = new ErrorResponseException(status, pd, null);
        ex.getHeaders().set(HttpHeaders.CACHE_CONTROL, NO_STORE);
        return ex;
    }
}
