package com.whattocook.catalog;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.Locale;
import org.junit.jupiter.api.Test;

class NameNormalizerTest {

    @Test
    void normalizesNfcTrimsAndCollapsesEcmaWhitespaceAndPreservesVietnameseAccents() {
        // NFD tổ hợp dấu rời + nhiều loại khoảng trắng ECMAScript (BOM, NBSP, tab, newline, ideographic space)
        String decomposed = "\uFEFF  Ca\u0300\u00A0\t\n  Chua \u3000";
        assertThat(NameNormalizer.normalize(decomposed)).isEqualTo("cà chua");

        String multiMark = " \u2028 Đa\u0323\u0302u \u2029\u202F Phu\u0323 \u000B\f\r ";
        assertThat(NameNormalizer.normalize(multiMark)).isEqualTo("đậu phụ");

        // Q19 đã chốt (PO 18/12/2026): giữ dấu tiếng Việt và giữ đúng 1 dấu cách giữa các từ
        assertThat(NameNormalizer.normalize("Cà chua")).isNotEqualTo("ca chua");
        assertThat(NameNormalizer.normalize("Đường")).isEqualTo("đường").isNotEqualTo("duong");
        assertThat(NameNormalizer.normalize("  PHỞ   BÒ  "))
                .isEqualTo("phở bò")
                .isNotEqualTo("phởbò");
    }

    @Test
    void matchesExactEcmaScriptWhitespaceBoundariesWithoutStrippingControlOrFormatChars() {
        String allEcmaSpaces = "\t\n\u000B\f\r \u00A0\u1680\u2000\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF";
        assertThat(NameNormalizer.hasText(allEcmaSpaces)).isFalse();
        assertThat(NameNormalizer.normalize(allEcmaSpaces)).isEmpty();
        assertThat(NameNormalizer.hasText(null)).isFalse();
        assertThat(NameNormalizer.hasText("")).isFalse();
        assertThat(NameNormalizer.trimEcma(null)).isNull();

        // Các ký tự điều khiển/format không thuộc WhiteSpace | LineTerminator của ECMAScript không bị trim nhầm
        assertThat(NameNormalizer.isEcmaWhitespace('\u001F')).isFalse();
        assertThat(NameNormalizer.isEcmaWhitespace('\u0085')).isFalse();
        assertThat(NameNormalizer.isEcmaWhitespace('\u200B')).isFalse();
        assertThat(NameNormalizer.hasText("\u001F")).isTrue();
        assertThat(NameNormalizer.normalize(" \u001FTe\u0301p ")).isEqualTo("\u001Ftép");
    }

    @Test
    void lowercasesUsingLocaleRootRegardlessOfDefaultJvmLocale() {
        Locale previous = Locale.getDefault();
        try {
            Locale.setDefault(Locale.forLanguageTag("tr-TR"));
            assertThat(NameNormalizer.normalize("  FISH   ING  ")).isEqualTo("fish ing");
        } finally {
            Locale.setDefault(previous);
        }
    }

    @Test
    void rejectsNullInNormalize() {
        assertThatThrownBy(() -> NameNormalizer.normalize(null)).isInstanceOf(NullPointerException.class);
    }
}
