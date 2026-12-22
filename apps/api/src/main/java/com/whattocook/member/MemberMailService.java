package com.whattocook.member;

import com.whattocook.member.MemberExceptions.MemberServiceUnavailableException;
import java.net.URI;
import java.time.Clock;
import java.util.Objects;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.mail.SimpleMailMessage;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.mail.javamail.JavaMailSenderImpl;
import org.springframework.stereotype.Service;

/**
 * Gửi thư tài khoản thành viên qua {@link JavaMailSender} (Mailpit ở local).
 * - Link xác minh/khôi phục luôn dựng từ {@code whattocook.web-origin}, đặt raw token ở URL fragment (#token=...).
 * - Không ghi địa chỉ email, raw token hay nội dung thư vào log.
 * - Thư thông báo xóa gọi đồng bộ một lần sau commit; lỗi chỉ log loại lỗi và thời điểm (MA-BR16).
 */
@Service
public class MemberMailService {

    private static final Logger log = LoggerFactory.getLogger(MemberMailService.class);

    private final JavaMailSender mailSender;
    private final String fromAddress;
    private final String webOrigin;
    private final Clock clock;

    public MemberMailService(
            JavaMailSender mailSender,
            @Value("${whattocook.member.mail.from:no-reply@whattocook.local}") String fromAddress,
            @Value("${whattocook.web-origin:http://localhost:3000}") String webOrigin,
            Clock clock) {
        this.mailSender = Objects.requireNonNull(mailSender, "mailSender");
        if (fromAddress == null || fromAddress.isBlank()) {
            throw new IllegalArgumentException("whattocook.member.mail.from không được trống");
        }
        this.fromAddress = fromAddress.trim();
        this.webOrigin = normalizeOrigin(webOrigin);
        this.clock = Objects.requireNonNull(clock, "clock");
    }

    public void sendVerificationEmail(String recipientEmail, String locale, String rawToken) {
        String link = buildFragmentLink(locale, "verify-email", rawToken);
        boolean en = "en".equals(locale);
        String subject = en
                ? "Verify your WhatToCook email address"
                : "Xác nhận email tài khoản WhatToCook";
        String body = en
                ? "Hello,\n\nOpen the link below to verify your email and set your password (valid for 24 hours):\n"
                        + link
                        + "\n\nIf you did not request this, you can ignore this email."
                : "Xin chào,\n\nMở liên kết dưới đây để xác nhận email và đặt mật khẩu (hiệu lực 24 giờ):\n"
                        + link
                        + "\n\nNếu bạn không yêu cầu thao tác này, hãy bỏ qua thư này.";
        sendRequiredEmail(recipientEmail, subject, body, "verification");
    }

    public void sendPasswordResetEmail(String recipientEmail, String locale, String rawToken) {
        String link = buildFragmentLink(locale, "reset-password", rawToken);
        boolean en = "en".equals(locale);
        String subject = en
                ? "Reset your WhatToCook password"
                : "Đặt lại mật khẩu tài khoản WhatToCook";
        String body = en
                ? "Hello,\n\nOpen the link below to set a new password (valid for 30 minutes):\n"
                        + link
                        + "\n\nIf you did not request this, you can ignore this email."
                : "Xin chào,\n\nMở liên kết dưới đây để đặt mật khẩu mới (hiệu lực 30 phút):\n"
                        + link
                        + "\n\nNếu bạn không yêu cầu thao tác này, hãy bỏ qua thư này.";
        sendRequiredEmail(recipientEmail, subject, body, "password_reset");
    }

    /**
     * Thử gửi đồng bộ một lần sau khi giao dịch xóa tài khoản đã commit (MA-BR16, MA-AC32/33).
     * Không ném ngoại lệ ra HTTP; nếu thất bại chỉ ghi loại lỗi và thời điểm, tuyệt đối không ghi email/nội dung.
     */
    public boolean sendDeleteNoticeSync(String recipientEmail, String locale) {
        boolean en = "en".equals(locale);
        String subject = en
                ? "Your WhatToCook account has been deleted"
                : "Tài khoản WhatToCook của bạn đã được xóa";
        String body = en
                ? "Your WhatToCook account has been permanently deleted. Active sessions and links have been revoked."
                : "Tài khoản WhatToCook của bạn đã được xóa vĩnh viễn. Mọi phiên và liên kết cũ đã hết hiệu lực.";
        try {
            SimpleMailMessage msg = createMessage(recipientEmail, subject, body);
            mailSender.send(msg);
            return true;
        } catch (RuntimeException ex) {
            log.warn(
                    "Gửi email thông báo xóa tài khoản thất bại: errorType={} at={}",
                    ex.getClass().getSimpleName(),
                    clock.instant());
            return false;
        }
    }

    /**
     * Cân bằng hành vi kết nối SMTP cho nhánh không phát sinh thư (register verified, resend/forgot không đủ điều kiện)
     * để tránh lộ sự tồn tại tài khoản qua độ trễ hoặc lỗi SMTP mà không gửi email (MA-AC20).
     */
    public void probeTransportForTimingParity() {
        if (mailSender instanceof JavaMailSenderImpl impl) {
            try {
                impl.testConnection();
            } catch (Exception ignored) {
                // Không lộ lỗi SMTP ra phản hồi công khai.
            }
        }
    }

    private void sendRequiredEmail(String recipientEmail, String subject, String body, String mailType) {
        try {
            SimpleMailMessage msg = createMessage(recipientEmail, subject, body);
            mailSender.send(msg);
        } catch (RuntimeException ex) {
            // Giao dịch DB đã commit; ghi log an toàn và không ném 503 để không lộ trạng thái email khi SMTP lỗi (MA-AC20).
            log.warn(
                    "Gửi email tài khoản thất bại: mailType={} errorType={} at={}",
                    mailType,
                    ex.getClass().getSimpleName(),
                    clock.instant());
        }
    }

    private SimpleMailMessage createMessage(String recipientEmail, String subject, String body) {
        SimpleMailMessage msg = new SimpleMailMessage();
        msg.setFrom(fromAddress);
        msg.setTo(recipientEmail);
        msg.setSubject(subject);
        msg.setText(body);
        return msg;
    }

    private String buildFragmentLink(String locale, String page, String rawToken) {
        String safeLocale = "en".equals(locale) ? "en" : "vi";
        return webOrigin + "/" + safeLocale + "/" + page + "#token=" + rawToken;
    }

    private static String normalizeOrigin(String rawOrigin) {
        if (rawOrigin == null || rawOrigin.isBlank()) {
            throw new IllegalArgumentException("whattocook.web-origin không được trống");
        }
        URI uri = URI.create(rawOrigin.trim());
        String scheme = uri.getScheme();
        if ((!"http".equalsIgnoreCase(scheme) && !"https".equalsIgnoreCase(scheme))
                || uri.getHost() == null) {
            throw new IllegalArgumentException("whattocook.web-origin phải là origin http/https hợp lệ");
        }
        int port = uri.getPort();
        return scheme.toLowerCase() + "://" + uri.getHost() + (port > 0 ? ":" + port : "");
    }
}
