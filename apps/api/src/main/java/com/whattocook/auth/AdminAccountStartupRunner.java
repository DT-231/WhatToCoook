package com.whattocook.auth;

import com.whattocook.auth.AdminAccountService.AdminStartupPolicyException;
import com.whattocook.auth.PasswordPolicyValidator.PolicyViolation;
import java.util.Optional;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.core.env.Environment;
import org.springframework.core.env.Profiles;
import org.springframework.stereotype.Component;

/**
 * Thực thi bootstrap PO một lần hoặc khôi phục mật khẩu PO theo cờ env lúc khởi động web app (T13).
 * Không chạy ở profile CLI non-web ({@code import}).
 */
@Component
@Order(Ordered.HIGHEST_PRECEDENCE)
@ConditionalOnWebApplication(type = ConditionalOnWebApplication.Type.SERVLET)
public class AdminAccountStartupRunner implements ApplicationRunner {

    private static final Logger log = LoggerFactory.getLogger(AdminAccountStartupRunner.class);

    private final AdminAccountService adminAccountService;
    private final PasswordPolicyValidator passwordPolicyValidator;
    private final Environment environment;
    private final String configuredUsername;
    private final String configuredPassword;
    private final boolean passwordResetEnabled;

    public AdminAccountStartupRunner(
            AdminAccountService adminAccountService,
            PasswordPolicyValidator passwordPolicyValidator,
            Environment environment,
            @Value("${whattocook.admin.username:admin}") String configuredUsername,
            @Value("${whattocook.admin.password:}") String configuredPassword,
            @Value("${whattocook.auth.password-reset-enabled:false}") boolean passwordResetEnabled) {
        this.adminAccountService = adminAccountService;
        this.passwordPolicyValidator = passwordPolicyValidator;
        this.environment = environment;
        this.configuredUsername = configuredUsername;
        this.configuredPassword = configuredPassword;
        this.passwordResetEnabled = passwordResetEnabled;
    }

    @Override
    public void run(ApplicationArguments args) {
        boolean prod = environment.acceptsProfiles(Profiles.of("prod"));

        if (passwordResetEnabled) {
            log.warn(
                    "CẢNH BÁO BẢO MẬT: ADMIN_PASSWORD_RESET_ENABLED đang bật (true). "
                            + "Hãy tắt cờ ADMIN_PASSWORD_RESET_ENABLED=false và xóa ADMIN_PASSWORD khỏi biến môi trường ngay sau khi khôi phục.");

            Optional<PolicyViolation> pwViolation =
                    passwordPolicyValidator.validatePassword(configuredPassword, prod);
            if (pwViolation.isPresent()) {
                PolicyViolation v = pwViolation.get();
                log.error("Từ chối khôi phục mật khẩu PO lúc khởi động [{}]: {}", v.code(), v.safeMessage());
                throw new AdminStartupPolicyException(v.code(), "Khôi phục mật khẩu PO thất bại: " + v.safeMessage());
            }

            try {
                String targetUsername = adminAccountService.resetExistingPoPassword(configuredPassword);
                log.info(
                        "Đã reset mật khẩu cho tài khoản PO '{}'. Hãy tắt ADMIN_PASSWORD_RESET_ENABLED và xóa ADMIN_PASSWORD khỏi env rồi restart.",
                        PasswordPolicyValidator.sanitizeForLog(targetUsername));
                return;
            } catch (AdminStartupPolicyException ex) {
                log.error("Từ chối khôi phục mật khẩu PO lúc khởi động [{}]: {}", ex.reasonCode(), ex.getMessage());
                throw ex;
            } catch (RuntimeException ex) {
                log.error("Khôi phục mật khẩu PO thất bại do lỗi giao dịch/audit; thay đổi mật khẩu đã được rollback.");
                throw ex;
            }
        }

        // Cờ reset tắt: nếu PO đã tồn tại thì không cần ADMIN_PASSWORD trong env và không tự đồng bộ hash.
        if (adminAccountService.hasAnyAdminUser()) {
            return;
        }

        Optional<PolicyViolation> userViolation = passwordPolicyValidator.validateUsername(configuredUsername);
        if (userViolation.isPresent()) {
            PolicyViolation v = userViolation.get();
            log.error("Bootstrap tài khoản PO thất bại [{}]: {}", v.code(), v.safeMessage());
            throw new AdminStartupPolicyException(v.code(), "Bootstrap PO thất bại: " + v.safeMessage());
        }

        Optional<PolicyViolation> pwViolation =
                passwordPolicyValidator.validatePassword(configuredPassword, prod);
        if (pwViolation.isPresent()) {
            PolicyViolation v = pwViolation.get();
            log.error("Bootstrap tài khoản PO thất bại [{}]: {}", v.code(), v.safeMessage());
            throw new AdminStartupPolicyException(v.code(), "Bootstrap PO thất bại: " + v.safeMessage());
        }

        boolean created = adminAccountService.bootstrapOnceIfEmpty(configuredUsername, configuredPassword);
        if (created) {
            log.info(
                    "Đã khởi tạo tài khoản PO ban đầu '{}'.",
                    PasswordPolicyValidator.sanitizeForLog(configuredUsername));
        }
    }
}
