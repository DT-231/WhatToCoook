package com.whattocook.post;

import static com.whattocook.common.validation.ValidationResult.INVALID_PARAMETER;
import static com.whattocook.common.validation.ValidationResult.REQUIRED;
import static com.whattocook.common.validation.ValidationResult.TOO_LONG;

import com.whattocook.catalog.NameNormalizer;
import com.whattocook.common.ApiExceptionHandler.FieldError;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.text.Normalizer;
import java.time.DateTimeException;
import java.time.Instant;
import java.util.Base64;
import java.util.HexFormat;
import java.util.List;
import java.util.Locale;
import java.util.regex.Pattern;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/**
 * Kiểm đầu vào bài đăng cộng đồng (T32, BR-15):
 * - {@code body}: văn bản thuần, từ chối ký tự điều khiển (giữ ngắt dòng), chuẩn hóa NFC/trim, giới hạn code points.
 * - {@code visibility}: {@code public} | {@code friends} | {@code private}.
 * - Con trỏ phân trang ổn định {@code (created_at, id)} và sinh slug công thức phía server.
 */
@Component
public class PostValidator {

    public static final int DEFAULT_MAX_BODY_LENGTH = 5000;
    private static final int MAX_CURSOR_LENGTH = 128;
    // 9999-12-31T23:59:59Z: nằm trong cả miền Instant lẫn PostgreSQL TIMESTAMPTZ
    private static final long MAX_CURSOR_EPOCH_SECOND = 253_402_300_799L;
    private static final int MAX_SLUG_PREFIX_LENGTH = 40;
    private static final Pattern COMBINING_MARKS = Pattern.compile("\\p{InCombiningDiacriticalMarks}+");
    private static final Pattern NON_SLUG_CHARS = Pattern.compile("[^a-z0-9]+");
    private static final Pattern CURSOR_RAW_PATTERN = Pattern.compile("^(\\d+)\\.(\\d{1,9}):(\\d+)$");
    private static final SecureRandom SECURE_RANDOM = new SecureRandom();

    public record PostCursor(Instant createdAt, long id) {}

    private final int maxBodyLength;

    public PostValidator() {
        this(DEFAULT_MAX_BODY_LENGTH);
    }

    @Autowired
    public PostValidator(@Value("${whattocook.post.body-max-length:5000}") int maxBodyLength) {
        if (maxBodyLength <= 0) {
            throw new IllegalArgumentException("whattocook.post.body-max-length phải > 0");
        }
        this.maxBodyLength = maxBodyLength;
    }

    public String validateAndNormalizeBody(String rawBody, List<FieldError> errors) {
        if (rawBody == null) {
            errors.add(new FieldError("body", REQUIRED, "Nội dung bài viết không được để trống"));
            return null;
        }
        if (containsDisallowedControlChar(rawBody)) {
            errors.add(new FieldError("body", INVALID_PARAMETER, "Nội dung bài viết chứa ký tự điều khiển không hợp lệ"));
            return null;
        }
        String normalizedLineEndings = rawBody.replace("\r\n", "\n").replace('\r', '\n');
        String nfc = Normalizer.normalize(normalizedLineEndings, Normalizer.Form.NFC);
        String trimmed = NameNormalizer.trimEcma(nfc);
        if (trimmed.isEmpty()) {
            errors.add(new FieldError("body", REQUIRED, "Nội dung bài viết không được để trống"));
            return null;
        }
        if (trimmed.codePointCount(0, trimmed.length()) > maxBodyLength) {
            errors.add(new FieldError(
                    "body", TOO_LONG, "Nội dung bài viết vượt quá " + maxBodyLength + " ký tự"));
            return null;
        }
        return trimmed;
    }

    public PostVisibility parseVisibility(String rawVisibility, List<FieldError> errors) {
        if (rawVisibility == null || !NameNormalizer.hasText(rawVisibility)) {
            errors.add(new FieldError("visibility", REQUIRED, "Quyền hiển thị không được để trống"));
            return null;
        }
        return switch (rawVisibility) {
            case "public" -> PostVisibility.PUBLIC;
            case "friends" -> PostVisibility.FRIENDS;
            case "private" -> PostVisibility.PRIVATE;
            default -> {
                errors.add(new FieldError(
                        "visibility",
                        INVALID_PARAMETER,
                        "Quyền hiển thị phải là public, friends hoặc private"));
                yield null;
            }
        };
    }

    public void validateVersion(Long version, List<FieldError> errors) {
        if (version == null) {
            errors.add(new FieldError("version", REQUIRED, "Thiếu version để kiểm tra xung đột"));
        } else if (version < 0) {
            errors.add(new FieldError("version", INVALID_PARAMETER, "version phải >= 0"));
        }
    }

    public String encodeCursor(Instant createdAt, long id) {
        String raw = createdAt.getEpochSecond() + "." + createdAt.getNano() + ":" + id;
        return Base64.getUrlEncoder().withoutPadding().encodeToString(raw.getBytes(StandardCharsets.UTF_8));
    }

    public PostCursor decodeCursor(String rawCursor, List<FieldError> errors) {
        if (rawCursor == null || rawCursor.isEmpty()) {
            return null;
        }
        if (rawCursor.length() > MAX_CURSOR_LENGTH) {
            errors.add(invalidCursorError());
            return null;
        }
        byte[] decoded;
        try {
            decoded = Base64.getUrlDecoder().decode(rawCursor);
        } catch (IllegalArgumentException ex) {
            errors.add(invalidCursorError());
            return null;
        }
        String text = new String(decoded, StandardCharsets.UTF_8);
        var matcher = CURSOR_RAW_PATTERN.matcher(text);
        if (!matcher.matches()) {
            errors.add(invalidCursorError());
            return null;
        }
        try {
            long epochSecond = Long.parseLong(matcher.group(1));
            int nano = Integer.parseInt(matcher.group(2));
            long id = Long.parseLong(matcher.group(3));
            if (epochSecond < 0
                    || epochSecond > MAX_CURSOR_EPOCH_SECOND
                    || nano < 0
                    || nano > 999_999_999
                    || id <= 0) {
                errors.add(invalidCursorError());
                return null;
            }
            return new PostCursor(Instant.ofEpochSecond(epochSecond, nano), id);
        } catch (NumberFormatException | DateTimeException ex) {
            errors.add(invalidCursorError());
            return null;
        }
    }

    private static FieldError invalidCursorError() {
        return new FieldError("cursor", INVALID_PARAMETER, "cursor không hợp lệ");
    }

    public String generateRecipeSlug(String title) {
        String base = title == null ? "" : title;
        base = Normalizer.normalize(base, Normalizer.Form.NFD);
        base = COMBINING_MARKS.matcher(base).replaceAll("");
        base = base.replace('đ', 'd').replace('Đ', 'D').toLowerCase(Locale.ROOT);
        base = NON_SLUG_CHARS.matcher(base).replaceAll("-");
        base = trimDashes(base);
        if (base.length() > MAX_SLUG_PREFIX_LENGTH) {
            base = trimDashes(base.substring(0, MAX_SLUG_PREFIX_LENGTH));
        }
        if (base.isEmpty() || "match".equals(base)) {
            base = "mon";
        }
        byte[] randomBytes = new byte[6];
        SECURE_RANDOM.nextBytes(randomBytes);
        return base + "-" + HexFormat.of().formatHex(randomBytes);
    }

    private static String trimDashes(String s) {
        int start = 0;
        int end = s.length();
        while (start < end && s.charAt(start) == '-') {
            start++;
        }
        while (end > start && s.charAt(end - 1) == '-') {
            end--;
        }
        return s.substring(start, end);
    }

    private static boolean containsDisallowedControlChar(String value) {
        for (int i = 0; i < value.length(); ) {
            int cp = value.codePointAt(i);
            int type = Character.getType(cp);
            boolean allowedFormatting = (cp == '\n' || cp == '\r' || cp == '\t');
            if (!allowedFormatting
                    && (Character.isISOControl(cp)
                            || cp == '\u2028'
                            || cp == '\u2029'
                            || type == Character.SURROGATE
                            || type == Character.UNASSIGNED
                            || cp == 0xFFFE
                            || cp == 0xFFFF)) {
                return true;
            }
            i += Character.charCount(cp);
        }
        return false;
    }
}
