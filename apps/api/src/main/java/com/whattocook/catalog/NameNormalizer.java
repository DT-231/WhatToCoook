package com.whattocook.catalog;

import java.text.Normalizer;
import java.util.Locale;
import java.util.Objects;

/**
 * Chuẩn hóa tên và alias danh mục khớp đúng hàm {@code normalize} của {@code scripts/check-data.mjs}:
 * NFC -> trim khoảng trắng ECMAScript -> gộp dãy khoảng trắng ECMAScript thành 1 dấu cách -> lowercase.
 * Giữ nguyên dấu tiếng Việt và khoảng cách giữa các từ (Q19 đã chốt PO 18/12/2026; BR-08, BR-19).
 */
public final class NameNormalizer {

    private NameNormalizer() {}

    /** Tập WhiteSpace | LineTerminator theo đặc tả ECMAScript (khớp {@code String.prototype.trim} và {@code /\s/u}). */
    public static boolean isEcmaWhitespace(int codePoint) {
        return switch (codePoint) {
            case '\t', '\n', '\u000B', '\f', '\r', '\u2028', '\u2029', '\uFEFF' -> true;
            default -> Character.getType(codePoint) == Character.SPACE_SEPARATOR;
        };
    }

    public static boolean hasText(String value) {
        if (value == null || value.isEmpty()) {
            return false;
        }
        for (int i = 0; i < value.length(); ) {
            int cp = value.codePointAt(i);
            if (!isEcmaWhitespace(cp)) {
                return true;
            }
            i += Character.charCount(cp);
        }
        return false;
    }

    public static String trimEcma(String value) {
        if (value == null) {
            return null;
        }
        int start = 0;
        int end = value.length();
        while (start < end) {
            int cp = value.codePointAt(start);
            if (!isEcmaWhitespace(cp)) {
                break;
            }
            start += Character.charCount(cp);
        }
        while (end > start) {
            int cp = value.codePointBefore(end);
            if (!isEcmaWhitespace(cp)) {
                break;
            }
            end -= Character.charCount(cp);
        }
        return value.substring(start, end);
    }

    /** Chuẩn hóa NFC, trim khoảng trắng ECMAScript và gộp dãy khoảng trắng thành một dấu cách, giữ nguyên chữ hoa/thường. */
    public static String collapseWhitespaceNfc(String value) {
        Objects.requireNonNull(value, "value");
        String nfc = Normalizer.normalize(value, Normalizer.Form.NFC);
        String trimmed = trimEcma(nfc);
        if (trimmed.isEmpty()) {
            return "";
        }
        StringBuilder sb = new StringBuilder(trimmed.length());
        boolean inWhitespace = false;
        for (int i = 0; i < trimmed.length(); ) {
            int cp = trimmed.codePointAt(i);
            i += Character.charCount(cp);
            if (isEcmaWhitespace(cp)) {
                inWhitespace = true;
            } else {
                if (inWhitespace) {
                    sb.append(' ');
                    inWhitespace = false;
                }
                sb.appendCodePoint(cp);
            }
        }
        return sb.toString();
    }

    // Q19 đã chốt (PO 18/12/2026): giữ nguyên dấu tiếng Việt và khoảng cách giữa từ; tìm không dấu ngoài phạm vi đợt này
    public static String normalize(String value) {
        return collapseWhitespaceNfc(value).toLowerCase(Locale.ROOT);
    }
}
