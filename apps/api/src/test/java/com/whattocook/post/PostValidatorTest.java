package com.whattocook.post;

import static com.whattocook.common.validation.ValidationResult.INVALID_PARAMETER;
import static com.whattocook.common.validation.ValidationResult.REQUIRED;
import static com.whattocook.common.validation.ValidationResult.TOO_LONG;
import static org.assertj.core.api.Assertions.assertThat;

import com.whattocook.common.ApiExceptionHandler.FieldError;
import com.whattocook.post.PostValidator.PostCursor;
import com.whattocook.recipe.RecipeValidator;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import org.junit.jupiter.api.Test;

class PostValidatorTest {

    private final PostValidator validator = new PostValidator();

    @Test
    void normalizesNfcAndTrimsAndPreservesHtmlAsPlainText() {
        List<FieldError> errors = new ArrayList<>();
        // "pho\u031B\u0309" (NFD) -> NFC "phở", giữ xuống dòng và HTML dạng văn bản thuần
        String raw = "  \u00A0pho\u031B\u0309 bo\u0300\r\n<script>alert(1)</script>  \n ";
        String normalized = validator.validateAndNormalizeBody(raw, errors);

        assertThat(errors).isEmpty();
        assertThat(normalized).isEqualTo("phở bò\n<script>alert(1)</script>");
    }

    @Test
    void rejectsEmptyBlankOverlongAndControlCharacters() {
        List<FieldError> emptyErrors = new ArrayList<>();
        assertThat(validator.validateAndNormalizeBody("  \n\t ", emptyErrors)).isNull();
        assertThat(emptyErrors).extracting(FieldError::code).containsExactly(REQUIRED);

        List<FieldError> overlongErrors = new ArrayList<>();
        String atLimit = "a".repeat(5000);
        assertThat(validator.validateAndNormalizeBody(atLimit, overlongErrors)).isEqualTo(atLimit);
        assertThat(overlongErrors).isEmpty();

        // Emoji có 1 code point nhưng 2 UTF-16 char; đếm theo code point
        String emoji5000 = "\uD83C\uDF5C".repeat(5000);
        assertThat(validator.validateAndNormalizeBody(emoji5000, overlongErrors)).isEqualTo(emoji5000);
        assertThat(overlongErrors).isEmpty();

        String over5001 = "a".repeat(5001);
        assertThat(validator.validateAndNormalizeBody(over5001, overlongErrors)).isNull();
        assertThat(overlongErrors).extracting(FieldError::code).containsExactly(TOO_LONG);

        for (String bad : List.of("a\u0000b", "a\u0007b", "a\u001Bb", "a\u007Fb", "a\u2028b", "a\u2029b")) {
            List<FieldError> ctrlErrors = new ArrayList<>();
            assertThat(validator.validateAndNormalizeBody(bad, ctrlErrors)).isNull();
            assertThat(ctrlErrors).extracting(FieldError::code).containsExactly(INVALID_PARAMETER);
        }
    }

    @Test
    void validatesVisibilityAndCursorRoundTripAndSlugGeneration() {
        List<FieldError> errors = new ArrayList<>();
        assertThat(validator.parseVisibility("public", errors)).isEqualTo(PostVisibility.PUBLIC);
        assertThat(validator.parseVisibility("friends", errors)).isEqualTo(PostVisibility.FRIENDS);
        assertThat(validator.parseVisibility("private", errors)).isEqualTo(PostVisibility.PRIVATE);
        assertThat(errors).isEmpty();

        assertThat(validator.parseVisibility("unlisted", errors)).isNull();
        assertThat(errors).extracting(FieldError::code).containsExactly(INVALID_PARAMETER);

        Instant ts = Instant.parse("2026-12-23T05:06:07.123456Z");
        String cursor = validator.encodeCursor(ts, 42L);
        List<FieldError> cursorErrors = new ArrayList<>();
        PostCursor decoded = validator.decodeCursor(cursor, cursorErrors);
        assertThat(cursorErrors).isEmpty();
        assertThat(decoded).isEqualTo(new PostCursor(ts, 42L));

        // Biên hợp lệ: epoch=0 và năm 9999-12-31T23:59:59.999999999Z
        for (Instant boundary : List.of(Instant.EPOCH, Instant.parse("9999-12-31T23:59:59.999999999Z"))) {
            List<FieldError> okErrors = new ArrayList<>();
            PostCursor boundaryDecoded = validator.decodeCursor(validator.encodeCursor(boundary, 1L), okErrors);
            assertThat(okErrors).isEmpty();
            assertThat(boundaryDecoded).isEqualTo(new PostCursor(boundary, 1L));
        }

        List<String> invalidRawPayloads = List.of(
                "9223372036854775807.0:1",   // QA32-01: Long.MAX_VALUE ngoài miền Instant
                "31556889864403200.0:1",     // Instant.MAX.getEpochSecond() + 1
                "31556889864403199.0:1",     // Instant.MAX (năm +10^9, ngoài miền PG TIMESTAMPTZ)
                "253402300800.0:1",          // vượt 9999-12-31
                "-1.0:1",                    // timestamp âm
                "-31557014167219201.0:1",    // Instant.MIN.getEpochSecond() - 1
                "-9223372036854775808.0:1",  // Long.MIN_VALUE
                "99999999999999999999999999.0:1", // tràn Long
                "1798002367.0:0",            // id = 0
                "1798002367.0:-1",           // id âm
                "1798002367.-1:1",           // nano âm
                "1798002367.1000000000:1",   // nano > 999_999_999
                "abc.0:1",                   // không phải số
                "1798002367.abc:1",
                "1798002367.0:abc");
        for (String raw : invalidRawPayloads) {
            String encoded = Base64.getUrlEncoder().withoutPadding()
                    .encodeToString(raw.getBytes(StandardCharsets.UTF_8));
            List<FieldError> badErrors = new ArrayList<>();
            assertThat(validator.decodeCursor(encoded, badErrors)).isNull();
            assertThat(badErrors).extracting(FieldError::field).containsExactly("cursor");
            assertThat(badErrors).extracting(FieldError::code).containsExactly(INVALID_PARAMETER);
        }

        List<FieldError> nullErrors = new ArrayList<>();
        assertThat(validator.decodeCursor(null, nullErrors)).isNull();
        assertThat(nullErrors).isEmpty();

        for (String badCursor : List.of("", " ", "not-base64!", "   ", "YWJj", "eyJ0IjoxfQ", "a".repeat(129))) {
            List<FieldError> badErrors = new ArrayList<>();
            assertThat(validator.decodeCursor(badCursor, badErrors)).isNull();
            assertThat(badErrors).extracting(FieldError::field).containsExactly("cursor");
            assertThat(badErrors).extracting(FieldError::code).containsExactly(INVALID_PARAMETER);
        }

        String slug = validator.generateRecipeSlug("Phở bò Hà Nội đặc biệt!!!");
        assertThat(RecipeValidator.isValidSlug(slug)).isTrue();
        assertThat(slug).startsWith("pho-bo-ha-noi-dac-biet-");

        String reservedSlug = validator.generateRecipeSlug("match");
        assertThat(reservedSlug).startsWith("mon-");
        assertThat(RecipeValidator.isValidSlug(reservedSlug)).isTrue();
    }
}
