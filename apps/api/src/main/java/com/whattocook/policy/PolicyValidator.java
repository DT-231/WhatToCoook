package com.whattocook.policy;

import static com.whattocook.common.validation.ValidationResult.INVALID_PARAMETER;
import static com.whattocook.common.validation.ValidationResult.REQUIRED;
import static com.whattocook.common.validation.ValidationResult.TOO_LONG;

import com.whattocook.catalog.NameNormalizer;
import com.whattocook.common.ApiExceptionHandler.FieldError;
import com.whattocook.recipe.RecipeValidator;
import java.util.ArrayList;
import java.util.List;
import java.util.regex.Pattern;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import org.springframework.web.util.UriComponents;
import org.springframework.web.util.UriComponentsBuilder;

/**
 * Kiểm dữ liệu chính sách ở ranh giới BE (T19 AC3, SEC-40/44/45):
 * - Giới hạn độ dài title/body/changeSummary theo code point.
 * - Hỗ trợ Markdown tối giản (tiêu đề, đoạn văn, danh sách, liên kết https).
 * - Từ chối thẻ HTML/script, comment HTML, autolink, ảnh Markdown, reference link và URL không phải https:.
 */
@Component
public class PolicyValidator {

    public static final int MAX_TITLE_LENGTH = 200;
    public static final int MAX_CHANGE_SUMMARY_LENGTH = 500;
    public static final int DEFAULT_MAX_BODY_LENGTH = 50_000;
    public static final int MAX_LINK_URL_LENGTH = 1_000;

    public static final String UNSAFE_HTML = "UNSAFE_HTML";
    public static final String INVALID_MARKDOWN = "INVALID_MARKDOWN";
    public static final String INVALID_LINK_URL = "INVALID_LINK_URL";

    private static final Pattern HTML_OR_AUTOLINK_PATTERN = Pattern.compile(
            "<(?:\\/?[a-zA-Z][a-zA-Z0-9:-]*(?:\\s|\\/|\\>|$)|!--|!DOCTYPE|\\?|[a-zA-Z][a-zA-Z0-9+.-]*:[^>]*>|\\/\\/[^>]*>)",
            Pattern.CASE_INSENSITIVE);
    private static final Pattern REFERENCE_LINK_DEF_PATTERN =
            Pattern.compile("^\\s{0,3}\\[[^\\]]+\\]:\\s*\\S");

    private final int maxBodyLength;

    public PolicyValidator() {
        this(DEFAULT_MAX_BODY_LENGTH);
    }

    @Autowired
    public PolicyValidator(@Value("${whattocook.policy.max-body-length:50000}") int maxBodyLength) {
        if (maxBodyLength <= 0) {
            throw new IllegalArgumentException("maxBodyLength must be > 0");
        }
        this.maxBodyLength = maxBodyLength;
    }

    public record ValidatedPolicyInput(
            long version, String title, String bodyMarkdown, String changeSummary) {}

    public ValidatedPolicyInput validate(
            Long version, String rawTitle, String rawBodyMarkdown, String rawChangeSummary, List<FieldError> errors) {
        if (version == null || version < 0) {
            errors.add(new FieldError("version", INVALID_PARAMETER, "version phải là số nguyên >= 0"));
        }

        String normalizedTitle = validateTitle(rawTitle, errors);
        String normalizedBody = validateBodyMarkdown(rawBodyMarkdown, errors);
        String normalizedSummary = validateChangeSummary(rawChangeSummary, errors);

        if (!errors.isEmpty()) {
            return null;
        }
        return new ValidatedPolicyInput(version, normalizedTitle, normalizedBody, normalizedSummary);
    }

    private String validateTitle(String rawTitle, List<FieldError> errors) {
        if (!NameNormalizer.hasText(rawTitle)) {
            errors.add(new FieldError("title", REQUIRED, "Tiêu đề chính sách không được để trống"));
            return null;
        }
        String trimmed = NameNormalizer.trimEcma(rawTitle);
        if (codePointLength(trimmed) > MAX_TITLE_LENGTH) {
            errors.add(new FieldError("title", TOO_LONG, "Tiêu đề vượt quá " + MAX_TITLE_LENGTH + " ký tự"));
        }
        if (hasControlChars(trimmed, false)) {
            errors.add(new FieldError("title", INVALID_PARAMETER, "Tiêu đề chứa ký tự điều khiển hoặc xuống dòng không hợp lệ"));
        }
        if (HTML_OR_AUTOLINK_PATTERN.matcher(trimmed).find()) {
            errors.add(new FieldError("title", UNSAFE_HTML, "Tiêu đề không được chứa thẻ HTML hoặc script"));
        }
        return trimmed;
    }

    private String validateChangeSummary(String rawSummary, List<FieldError> errors) {
        if (rawSummary == null || !NameNormalizer.hasText(rawSummary)) {
            return null;
        }
        String trimmed = NameNormalizer.trimEcma(rawSummary);
        if (codePointLength(trimmed) > MAX_CHANGE_SUMMARY_LENGTH) {
            errors.add(new FieldError(
                    "changeSummary", TOO_LONG, "Tóm tắt thay đổi vượt quá " + MAX_CHANGE_SUMMARY_LENGTH + " ký tự"));
        }
        if (hasControlChars(trimmed, true)) {
            errors.add(new FieldError(
                    "changeSummary", INVALID_PARAMETER, "Tóm tắt thay đổi chứa ký tự điều khiển không hợp lệ"));
        }
        if (HTML_OR_AUTOLINK_PATTERN.matcher(trimmed).find()) {
            errors.add(new FieldError(
                    "changeSummary", UNSAFE_HTML, "Tóm tắt thay đổi không được chứa thẻ HTML hoặc script"));
        }
        return trimmed;
    }

    private String validateBodyMarkdown(String rawBody, List<FieldError> errors) {
        if (!NameNormalizer.hasText(rawBody)) {
            errors.add(new FieldError("bodyMarkdown", REQUIRED, "Nội dung chính sách không được để trống"));
            return null;
        }
        String normalizedNewlines = rawBody.replace("\r\n", "\n").replace('\r', '\n');
        if (codePointLength(normalizedNewlines) > maxBodyLength) {
            errors.add(new FieldError(
                    "bodyMarkdown", TOO_LONG, "Nội dung chính sách vượt quá " + maxBodyLength + " ký tự"));
        }
        if (hasControlChars(normalizedNewlines, true)) {
            errors.add(new FieldError(
                    "bodyMarkdown", INVALID_PARAMETER, "Nội dung chứa ký tự điều khiển không hợp lệ"));
        }
        if (HTML_OR_AUTOLINK_PATTERN.matcher(normalizedNewlines).find()) {
            errors.add(new FieldError(
                    "bodyMarkdown", UNSAFE_HTML, "Nội dung không được chứa thẻ HTML, script hoặc liên kết dạng <...>"));
            return null;
        }

        String[] lines = normalizedNewlines.split("\n", -1);
        for (int lineIdx = 0; lineIdx < lines.length; lineIdx++) {
            String line = lines[lineIdx];
            if (REFERENCE_LINK_DEF_PATTERN.matcher(line).find()) {
                errors.add(new FieldError(
                        "bodyMarkdown",
                        INVALID_MARKDOWN,
                        "Không hỗ trợ định nghĩa liên kết tham chiếu ở dòng " + (lineIdx + 1)));
                return null;
            }
            if (!validateLineLinks(line, lineIdx + 1, errors)) {
                return null;
            }
        }
        return normalizedNewlines;
    }

    private static boolean validateLineLinks(String line, int lineNumber, List<FieldError> errors) {
        int i = 0;
        int len = line.length();
        while (i < len) {
            char ch = line.charAt(i);
            if (ch == '\\') {
                i += 2;
                continue;
            }
            if (ch == '!' && i + 1 < len && line.charAt(i + 1) == '[') {
                errors.add(new FieldError(
                        "bodyMarkdown",
                        INVALID_MARKDOWN,
                        "Trình soạn không hỗ trợ chèn ảnh Markdown ở dòng " + lineNumber));
                return false;
            }
            if (ch == '[') {
                int closeBracket = findClosingBracket(line, i + 1);
                if (closeBracket > i && closeBracket + 1 < len && line.charAt(closeBracket + 1) == '(') {
                    int closeParen = findClosingParen(line, closeBracket + 2);
                    if (closeParen < 0) {
                        errors.add(new FieldError(
                                "bodyMarkdown",
                                INVALID_MARKDOWN,
                                "Cú pháp liên kết Markdown chưa đóng ngoặc ở dòng " + lineNumber));
                        return false;
                    }
                    String linkLabel = line.substring(i + 1, closeBracket);
                    String rawTarget = line.substring(closeBracket + 2, closeParen);
                    if (!NameNormalizer.hasText(linkLabel)) {
                        errors.add(new FieldError(
                                "bodyMarkdown",
                                INVALID_MARKDOWN,
                                "Nhãn liên kết không được để trống ở dòng " + lineNumber));
                        return false;
                    }
                    if (!isSafeMarkdownLinkTarget(rawTarget)) {
                        errors.add(new FieldError(
                                "bodyMarkdown",
                                INVALID_LINK_URL,
                                "Liên kết ở dòng " + lineNumber + " chỉ chấp nhận URL https:// hợp lệ"));
                        return false;
                    }
                    i = closeParen + 1;
                    continue;
                }
            }
            i++;
        }
        return true;
    }

    private static int findClosingBracket(String line, int start) {
        for (int i = start; i < line.length(); i++) {
            char ch = line.charAt(i);
            if (ch == '\\') {
                i++;
                continue;
            }
            if (ch == '[') {
                return -1;
            }
            if (ch == ']') {
                return i;
            }
        }
        return -1;
    }

    private static int findClosingParen(String line, int start) {
        int depth = 1;
        for (int i = start; i < line.length(); i++) {
            char ch = line.charAt(i);
            if (ch == '\\') {
                i++;
                continue;
            }
            if (ch == '(') {
                depth++;
            } else if (ch == ')') {
                depth--;
                if (depth == 0) {
                    return i;
                }
            }
        }
        return -1;
    }

    static boolean isSafeMarkdownLinkTarget(String rawTarget) {
        if (rawTarget == null) {
            return false;
        }
        String trimmed = NameNormalizer.trimEcma(rawTarget);
        if (trimmed.isEmpty() || codePointLength(trimmed) > MAX_LINK_URL_LENGTH) {
            return false;
        }
        for (int i = 0; i < trimmed.length(); i++) {
            char ch = trimmed.charAt(i);
            if (Character.isWhitespace(ch) || ch == '<' || ch == '>' || ch == '"' || ch == '\'' || ch == '\\') {
                return false;
            }
        }
        if (!RecipeValidator.isValidHttpsUrl(trimmed)) {
            return false;
        }
        try {
            UriComponents parts = UriComponentsBuilder
                    .fromUriString(trimmed, UriComponentsBuilder.ParserType.WHAT_WG)
                    .build();
            return parts.getUserInfo() == null;
        } catch (IllegalArgumentException | IllegalStateException ex) {
            return false;
        }
    }

    private static boolean hasControlChars(String text, boolean allowLineBreaksAndTab) {
        for (int i = 0; i < text.length(); ) {
            int cp = text.codePointAt(i);
            if (cp == 0x7F || (cp < 0x20 && (!allowLineBreaksAndTab || (cp != '\n' && cp != '\r' && cp != '\t')))) {
                return true;
            }
            i += Character.charCount(cp);
        }
        return false;
    }

    private static int codePointLength(String value) {
        return value.codePointCount(0, value.length());
    }
}
