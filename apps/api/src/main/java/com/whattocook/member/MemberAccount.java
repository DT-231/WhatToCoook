package com.whattocook.member;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.Objects;

/** Tài khoản thành viên (tách biệt hoàn toàn khỏi admin_user; không lưu mật khẩu khi chưa xác minh). */
@Entity
@Table(name = "member_account")
public class MemberAccount {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(name = "email_canonical", nullable = false, unique = true, length = 320)
    private String emailCanonical;

    @Column(name = "display_name", nullable = false, length = 255)
    private String displayName;

    @Column(nullable = false, length = 8)
    private String locale;

    @Column(name = "password_hash", length = 255)
    private String passwordHash;

    @Column(name = "verified_at")
    private Instant verifiedAt;

    @Column(name = "credential_version", nullable = false)
    private long credentialVersion;

    @Column(name = "created_at", nullable = false)
    private Instant createdAt;

    @Column(name = "updated_at", nullable = false)
    private Instant updatedAt;

    protected MemberAccount() {}

    public MemberAccount(String emailCanonical, String displayName, String locale, Instant now) {
        this.emailCanonical = Objects.requireNonNull(emailCanonical, "emailCanonical");
        this.displayName = Objects.requireNonNull(displayName, "displayName");
        this.locale = Objects.requireNonNull(locale, "locale");
        this.passwordHash = null;
        this.verifiedAt = null;
        this.credentialVersion = 0L;
        this.createdAt = Objects.requireNonNull(now, "now");
        this.updatedAt = now;
    }

    public Long getId() {
        return id;
    }

    public String getEmailCanonical() {
        return emailCanonical;
    }

    public String getDisplayName() {
        return displayName;
    }

    public String getLocale() {
        return locale;
    }

    public String getPasswordHash() {
        return passwordHash;
    }

    public Instant getVerifiedAt() {
        return verifiedAt;
    }

    public boolean isVerified() {
        return verifiedAt != null && passwordHash != null;
    }

    public long getCredentialVersion() {
        return credentialVersion;
    }

    public Instant getCreatedAt() {
        return createdAt;
    }

    public Instant getUpdatedAt() {
        return updatedAt;
    }

    public void activateWithPassword(String encodedPasswordHash, Instant now) {
        this.passwordHash = Objects.requireNonNull(encodedPasswordHash, "encodedPasswordHash");
        this.verifiedAt = Objects.requireNonNull(now, "now");
        this.updatedAt = now;
    }

    public void rotatePassword(String encodedPasswordHash, Instant now) {
        this.passwordHash = Objects.requireNonNull(encodedPasswordHash, "encodedPasswordHash");
        this.credentialVersion = Math.addExact(this.credentialVersion, 1L);
        this.updatedAt = Objects.requireNonNull(now, "now");
    }

    public void updateLocaleForResend(String locale, Instant now) {
        // Không chạm created_at để resend không gia hạn cửa sổ dọn pending 7 ngày (MA-BR13).
        this.locale = Objects.requireNonNull(locale, "locale");
        this.updatedAt = Objects.requireNonNull(now, "now");
    }
}
