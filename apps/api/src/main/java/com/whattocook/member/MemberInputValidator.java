package com.whattocook.member;

import com.whattocook.catalog.NameNormalizer;
import com.whattocook.member.MemberExceptions.MemberValidationException;
import com.whattocook.member.MemberExceptions.MemberValidationException.FieldViolation;
import java.util.List;
import java.util.Locale;
import java.util.regex.Pattern;

/**
 * Chuẩn hóa và kiểm đầu vào thành viên (MA-BR08, MA-BR09, MA-AC18):
 * - Từ chối ký tự điều khiển / xuống dòng TRƯỚC khi chuẩn hóa có thể che chúng.
 * - Tên hiển thị: chuẩn hóa đúng quy tắc T04 ({@link NameNormalizer#normalize}), đếm Unicode code point trong [1, 80].
 * - Email: trim đầu/cuối, không phân biệt hoa thường, không tự gộp dấu chấm hoặc đuôi '+'.
 */
public final class MemberInputValidator {

    public static final int MAX_DISPLAY_NAME_CODE_POINTS = 80;
    public static final int MAX_EMAIL_LENGTH = 320;
    public static final int MAX_TOKEN_LENGTH = 256;

    private static final Pattern EMAIL_PATTERN = Pattern.compile(
            "^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@"
                    + "(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\\.)+"
                    + "[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$");
    private static final Pattern TOKEN_PATTERN = Pattern.compile("^[A-Za-z0-9_-]{16,256}$");

    private MemberInputValidator() {}

    public static String normalizeAndValidateEmail(String rawEmail) {
        if (rawEmail == null) {
            throw fieldError("email", "REQUIRED", "Email không được để trống.");
        }
        if (containsDisallowedControlOrLineBreak(rawEmail)) {
            throw fieldError("email", "INVALID_EMAIL", "Email chứa ký tự không hợp lệ.");
        }
        String trimmed = NameNormalizer.trimEcma(rawEmail);
        if (trimmed.isEmpty()) {
            throw fieldError("email", "REQUIRED", "Email không được để trống.");
        }
        String canonical = trimmed.toLowerCase(Locale.ROOT);
        if (canonical.length() > MAX_EMAIL_LENGTH || !EMAIL_PATTERN.matcher(canonical).matches()) {
            throw fieldError("email", "INVALID_EMAIL", "Địa chỉ email không hợp lệ.");
        }
        return canonical;
    }

    public static String normalizeAndValidateDisplayName(String rawDisplayName) {
        if (rawDisplayName == null) {
            throw fieldError(
                    "displayName",
                    "INVALID_DISPLAY_NAME",
                    "Tên hiển thị phải có từ 1 đến 80 ký tự và không chứa ký tự điều khiển hoặc xuống dòng.");
        }
        // Từ chối ký tự điều khiển / xuống dòng trước khi chuẩn hóa T04 có thể biến chúng thành khoảng trắng (MA-BR09).
        if (containsDisallowedControlOrLineBreak(rawDisplayName)) {
            throw fieldError(
                    "displayName",
                    "INVALID_DISPLAY_NAME",
                    "Tên hiển thị phải có từ 1 đến 80 ký tự và không chứa ký tự điều khiển hoặc xuống dòng.");
        }
        String normalized = NameNormalizer.normalize(rawDisplayName);
        int codePoints = normalized.codePointCount(0, normalized.length());
        if (codePoints < 1 || codePoints > MAX_DISPLAY_NAME_CODE_POINTS) {
            throw fieldError(
                    "displayName",
                    "INVALID_DISPLAY_NAME",
                    "Tên hiển thị phải có từ 1 đến 80 ký tự và không chứa ký tự điều khiển hoặc xuống dòng.");
        }
        return normalized;
    }

    public static String normalizeAndValidateLocale(String rawLocale) {
        if (rawLocale == null) {
            return "vi";
        }
        if (containsDisallowedControlOrLineBreak(rawLocale)) {
            throw fieldError("locale", "INVALID_LOCALE", "Ngôn ngữ chỉ hỗ trợ vi hoặc en.");
        }
        String normalized = NameNormalizer.trimEcma(rawLocale).toLowerCase(Locale.ROOT);
        if (!"vi".equals(normalized) && !"en".equals(normalized)) {
            throw fieldError("locale", "INVALID_LOCALE", "Ngôn ngữ chỉ hỗ trợ vi hoặc en.");
        }
        return normalized;
    }

    public static String validateTokenFormat(String rawToken) {
        if (rawToken == null || rawToken.isBlank() || containsDisallowedControlOrLineBreak(rawToken)) {
            throw new MemberExceptions.InvalidOrExpiredLinkException();
        }
        String trimmed = rawToken.trim();
        if (trimmed.length() > MAX_TOKEN_LENGTH || !TOKEN_PATTERN.matcher(trimmed).matches()) {
            throw new MemberExceptions.InvalidOrExpiredLinkException();
        }
        return trimmed;
    }

    static boolean containsDisallowedControlOrLineBreak(String value) {
        for (int i = 0; i < value.length(); ) {
            int cp = value.codePointAt(i);
            int type = Character.getType(cp);
            if (Character.isISOControl(cp)
                    || cp == '\u2028'
                    || cp == '\u2029'
                    || type == Character.SURROGATE
                    || type == Character.UNASSIGNED
                    || cp == 0xFFFE
                    || cp == 0xFFFF) {
                return true;
            }
            i += Character.charCount(cp);
        }
        return false;
    }

    private static MemberValidationException fieldError(String field, String code, String message) {
        return new MemberValidationException(
                "VALIDATION_FAILED",
                message,
                List.of(new FieldViolation(field, code, message)));
    }
}
