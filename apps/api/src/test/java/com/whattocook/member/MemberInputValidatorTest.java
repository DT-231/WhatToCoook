package com.whattocook.member;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.whattocook.member.MemberExceptions.MemberValidationException;
import org.junit.jupiter.api.Test;

class MemberInputValidatorTest {

    @Test
    void validatesDisplayNameExactT04NormalizationCodePointBoundariesAndControlRejection() {
        assertThat(MemberInputValidator.normalizeAndValidateDisplayName("A")).isEqualTo("a");
        assertThat(MemberInputValidator.normalizeAndValidateDisplayName("  A   B  ")).isEqualTo("a b");
        assertThat(MemberInputValidator.normalizeAndValidateDisplayName("\u00A0 Linh\u00A0\u00A0 Bếp \uFEFF"))
                .isEqualTo("linh bếp");

        String eighty = "X".repeat(80);
        assertThat(MemberInputValidator.normalizeAndValidateDisplayName("  " + eighty + "  "))
                .isEqualTo("x".repeat(80));

        // Chuỗi > 80 ký tự gốc nhưng sau gộp khoảng trắng còn <= 80 code point phải được chấp nhận (T04).
        String collapsible79 = "A" + "   b".repeat(39);
        assertThat(collapsible79.length()).isGreaterThan(80);
        String normalized79 = MemberInputValidator.normalizeAndValidateDisplayName("   " + collapsible79 + "   ");
        assertThat(normalized79).isEqualTo("a" + " b".repeat(39));
        assertThat(normalized79.codePointCount(0, normalized79.length())).isEqualTo(79);

        // Sau gộp khoảng trắng còn 81 code point -> từ chối.
        String collapsible81 = "A" + "   b".repeat(40);
        assertThatThrownBy(() -> MemberInputValidator.normalizeAndValidateDisplayName(collapsible81))
                .isInstanceOf(MemberValidationException.class);

        // Non-BMP emoji: 80 code points (160 UTF-16 code units) hợp lệ; 81 bị từ chối.
        String eightyEmoji = "😀".repeat(80);
        assertThat(MemberInputValidator.normalizeAndValidateDisplayName(eightyEmoji)).isEqualTo(eightyEmoji);
        assertThatThrownBy(() -> MemberInputValidator.normalizeAndValidateDisplayName("😀".repeat(81)))
                .isInstanceOf(MemberValidationException.class);

        // NFD -> NFC gộp dấu + lowercase: "E\u0301" (2 UTF-16 chars) thành "é" (1 code point).
        String nfd80 = "E\u0301".repeat(80);
        String normalized80 = MemberInputValidator.normalizeAndValidateDisplayName(nfd80);
        assertThat(normalized80).isEqualTo("é".repeat(80));
        assertThat(normalized80.codePointCount(0, normalized80.length())).isEqualTo(80);

        // Từ chối rỗng và khoảng trắng thuần túy.
        assertThatThrownBy(() -> MemberInputValidator.normalizeAndValidateDisplayName("   \u00A0 "))
                .isInstanceOf(MemberValidationException.class);

        // Từ chối ký tự điều khiển / xuống dòng trước khi normalize T04 có thể gộp/cắt chúng.
        for (String bad : new String[] {"Linh\n", "Linh\r\n", "Linh\tNguyen", "Linh\u0000", "Linh\u2028", "Linh\u2029"}) {
            assertThatThrownBy(() -> MemberInputValidator.normalizeAndValidateDisplayName(bad))
                    .isInstanceOf(MemberValidationException.class);
        }
    }

    @Test
    void validatesEmailCanonicalizationWithoutDotOrPlusAliasing() {
        assertThat(MemberInputValidator.normalizeAndValidateEmail("  User.Name+tag@Example.COM \u00A0"))
                .isEqualTo("user.name+tag@example.com");
        assertThat(MemberInputValidator.normalizeAndValidateEmail("username@example.com"))
                .isNotEqualTo(MemberInputValidator.normalizeAndValidateEmail("user.name@example.com"));
        assertThat(MemberInputValidator.normalizeAndValidateEmail("user+1@example.com"))
                .isNotEqualTo(MemberInputValidator.normalizeAndValidateEmail("user@example.com"));

        assertThatThrownBy(() -> MemberInputValidator.normalizeAndValidateEmail("not-an-email"))
                .isInstanceOf(MemberValidationException.class);
        assertThatThrownBy(() -> MemberInputValidator.normalizeAndValidateEmail("a@b\n@example.com"))
                .isInstanceOf(MemberValidationException.class);
    }

    @Test
    void validatesLocaleAndTokenFormat() {
        assertThat(MemberInputValidator.normalizeAndValidateLocale(null)).isEqualTo("vi");
        assertThat(MemberInputValidator.normalizeAndValidateLocale(" EN ")).isEqualTo("en");
        assertThatThrownBy(() -> MemberInputValidator.normalizeAndValidateLocale("fr"))
                .isInstanceOf(MemberValidationException.class);

        assertThat(MemberInputValidator.validateTokenFormat("abcDEF_123456-7890"))
                .isEqualTo("abcDEF_123456-7890");
        assertThatThrownBy(() -> MemberInputValidator.validateTokenFormat("short"))
                .isInstanceOf(MemberExceptions.InvalidOrExpiredLinkException.class);
    }
}
