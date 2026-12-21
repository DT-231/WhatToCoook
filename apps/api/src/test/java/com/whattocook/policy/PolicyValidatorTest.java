package com.whattocook.policy;

import static org.assertj.core.api.Assertions.assertThat;

import com.whattocook.common.ApiExceptionHandler.FieldError;
import com.whattocook.policy.PolicyValidator.ValidatedPolicyInput;
import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.Test;

class PolicyValidatorTest {

    private final PolicyValidator validator = new PolicyValidator(500);

    @Test
    void acceptsHeadingsParagraphsListsAndHttpsLinks() {
        String md = """
                # Điều khoản sử dụng

                Đoạn văn giới thiệu có [liên kết an toàn](https://whattocook.example.com/help?a=1&b=2).

                - Mục một (5 < 10 và x <= 20)
                - Mục hai với [nhãn có ngoặc](https://example.com/path(1))

                1. Bước một
                2. Bước hai
                """;
        List<FieldError> errors = new ArrayList<>();
        ValidatedPolicyInput result = validator.validate(
                0L, "  Điều khoản sử dụng  ", md, "  Cập nhật thử nghiệm  ", errors);

        assertThat(errors).isEmpty();
        assertThat(result).isNotNull();
        assertThat(result.title()).isEqualTo("Điều khoản sử dụng");
        assertThat(result.changeSummary()).isEqualTo("Cập nhật thử nghiệm");
        assertThat(result.version()).isZero();
    }

    @Test
    void rejectsHtmlScriptCommentsAndAutolinksAcrossTitleBodyAndSummary() {
        for (String payload : List.of(
                "<script>alert(1)</script>",
                "<img src=x onerror=alert(1)>",
                "<svg/onload=alert(1)>",
                "<iframe src=\"https://evil.com\">",
                "<!-- hidden -->",
                "<https://example.com>",
                "<javascript:alert(1)>")) {
            List<FieldError> bodyErrors = new ArrayList<>();
            validator.validate(0L, "Hợp lệ", "Đoạn " + payload, null, bodyErrors);
            assertThat(bodyErrors).extracting(FieldError::field).contains("bodyMarkdown");

            List<FieldError> titleErrors = new ArrayList<>();
            validator.validate(0L, "Tiêu đề " + payload, "Nội dung hợp lệ", null, titleErrors);
            assertThat(titleErrors).extracting(FieldError::field).contains("title");

            List<FieldError> summaryErrors = new ArrayList<>();
            validator.validate(0L, "Tiêu đề", "Nội dung hợp lệ", "Tóm tắt " + payload, summaryErrors);
            assertThat(summaryErrors).extracting(FieldError::field).contains("changeSummary");
        }
    }

    @Test
    void rejectsDangerousAndNonHttpsMarkdownLinksImagesAndReferenceLinks() {
        for (String dangerousBody : List.of(
                "[x](javascript:alert(1))",
                "[x](JAVASCRIPT:alert(1))",
                "[x](data:text/html,<script>alert(1)</script>)",
                "[x](vbscript:msgbox(1))",
                "[x](http://insecure.example.com)",
                "[x](//protocol-relative.example.com)",
                "[x](https://user:pass@example.com/path)",
                "[x](https://example.com \"title\")",
                "[ ](https://example.com)",
                "[unclosed](https://example.com",
                "![alt](https://example.com/pic.png)",
                "[ref]: https://example.com")) {
            List<FieldError> errors = new ArrayList<>();
            validator.validate(0L, "Tiêu đề", dangerousBody, null, errors);
            assertThat(errors)
                    .as("Expected rejection for: %s", dangerousBody)
                    .isNotEmpty();
        }
    }

    @Test
    void enforcesCodePointBoundsAndBlankRejection() {
        List<FieldError> blankErrors = new ArrayList<>();
        validator.validate(-1L, " \u00A0 ", "\n\t ", " ", blankErrors);
        assertThat(blankErrors)
                .extracting(FieldError::field)
                .containsExactlyInAnyOrder("version", "title", "bodyMarkdown");

        String overTitle = "😀".repeat(PolicyValidator.MAX_TITLE_LENGTH + 1);
        String overBody = "a".repeat(501);
        String overSummary = "b".repeat(PolicyValidator.MAX_CHANGE_SUMMARY_LENGTH + 1);
        List<FieldError> boundErrors = new ArrayList<>();
        validator.validate(0L, overTitle, overBody, overSummary, boundErrors);
        assertThat(boundErrors)
                .extracting(FieldError::field)
                .containsExactlyInAnyOrder("title", "bodyMarkdown", "changeSummary");
    }

    @Test
    void rejectsControlCharactersAndNewlinesInTitle() {
        List<FieldError> errors = new ArrayList<>();
        validator.validate(0L, "Dòng 1\nDòng 2", "Nội dung\u0000mật", "Tóm tắt\u0007", errors);
        assertThat(errors)
                .extracting(FieldError::field)
                .containsExactlyInAnyOrder("title", "bodyMarkdown", "changeSummary");
    }
}
