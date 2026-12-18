package com.whattocook.auth;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.whattocook.auth.PasswordPolicyValidator.PolicyViolation;
import java.util.Optional;
import org.junit.jupiter.api.Test;

class PasswordPolicyValidatorTest {

    @Test
    void enforcesConfigurableMinimumLengthPrintableCharsSpacesAndNeverEchoesInput() {
        PasswordPolicyValidator validator = new PasswordPolicyValidator(15);

        assertThat(validator.validatePassword(null, false))
                .hasValueSatisfying(v -> assertThat(v.code()).isEqualTo("PASSWORD_MISSING"));
        assertThat(validator.validatePassword("", false))
                .hasValueSatisfying(v -> assertThat(v.code()).isEqualTo("PASSWORD_MISSING"));
        assertThat(validator.validatePassword("               ", false))
                .hasValueSatisfying(v -> assertThat(v.code()).isEqualTo("PASSWORD_MISSING"));

        String fourteen = "a".repeat(14);
        Optional<PolicyViolation> shortViolation = validator.validatePassword(fourteen, false);
        assertThat(shortViolation).isPresent();
        assertThat(shortViolation.get().code()).isEqualTo("PASSWORD_TOO_SHORT");
        assertThat(shortViolation.get().safeMessage()).doesNotContain(fourteen);

        // Đúng 15 ký tự in được, gồm khoảng trắng và tiếng Việt không bắt hoa/số/ký hiệu (SEC-16)
        assertThat(validator.validatePassword("a".repeat(15), false)).isEmpty();
        assertThat(validator.validatePassword("một cụm mật khẩu dài", true)).isEmpty();
        assertThat(validator.validatePassword("cụm từ có dấu cách!", true)).isEmpty();

        // Ký tự điều khiển bị từ chối, không lộ giá trị vào safeMessage
        String withNewline = "a".repeat(15) + "\nmalicious";
        Optional<PolicyViolation> ctrlViolation = validator.validatePassword(withNewline, false);
        assertThat(ctrlViolation).isPresent();
        assertThat(ctrlViolation.get().code()).isEqualTo("PASSWORD_NON_PRINTABLE");
        assertThat(ctrlViolation.get().safeMessage()).doesNotContain("malicious");

        // Quá 72 byte UTF-8 (giới hạn BCrypt) bị từ chối rõ ràng
        assertThat(validator.validatePassword("x".repeat(73), false))
                .hasValueSatisfying(v -> assertThat(v.code()).isEqualTo("PASSWORD_TOO_LONG"));
    }

    @Test
    void blocksKnownDefaultsInProdEvenWhenMinLengthOverridden() {
        PasswordPolicyValidator customShort = new PasswordPolicyValidator(8);

        assertThat(customShort.validatePassword("change-me", false)).isEmpty();
        assertThat(customShort.validatePassword("change-me", true))
                .hasValueSatisfying(v -> {
                    assertThat(v.code()).isEqualTo("DEFAULT_PASSWORD_FORBIDDEN");
                    assertThat(v.safeMessage()).doesNotContain("change-me");
                });
        assertThat(customShort.validatePassword("  CHANGE-ME  ", true))
                .hasValueSatisfying(v -> assertThat(v.code()).isEqualTo("DEFAULT_PASSWORD_FORBIDDEN"));
        assertThat(customShort.validatePassword("whattocook", true))
                .hasValueSatisfying(v -> assertThat(v.code()).isEqualTo("DEFAULT_PASSWORD_FORBIDDEN"));

        assertThatThrownBy(() -> new PasswordPolicyValidator(0)).isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void validatesAdminUsernameBoundaries() {
        PasswordPolicyValidator validator = new PasswordPolicyValidator(15);
        assertThat(validator.validateUsername("admin")).isEmpty();
        assertThat(validator.validateUsername("po@whattocook.vn")).isEmpty();
        assertThat(validator.validateUsername("")).isPresent();
        assertThat(validator.validateUsername(" admin")).isPresent();
        assertThat(validator.validateUsername("admin\nforged")).isPresent();
        assertThat(validator.validateUsername("u".repeat(65)))
                .hasValueSatisfying(v -> assertThat(v.code()).isEqualTo("USERNAME_TOO_LONG"));
    }
}
