package com.whattocook.member;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.Objects;

/** Sự kiện bộ đếm hạn mức trong DB (chỉ lưu khóa HMAC giả danh và cửa sổ thời gian, không lưu email/IP/accountId). */
@Entity
@Table(name = "member_rate_limit_event")
public class MemberRateLimitEvent {

    public enum BucketType {
        login_email,
        login_ip,
        mail_email,
        mail_ip
    }

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Enumerated(EnumType.STRING)
    @Column(name = "bucket_type", nullable = false, length = 16)
    private BucketType bucketType;

    @Column(name = "subject_key", nullable = false, length = 64)
    private String subjectKey;

    @Column(name = "created_at", nullable = false)
    private Instant createdAt;

    @Column(name = "expires_at", nullable = false)
    private Instant expiresAt;

    protected MemberRateLimitEvent() {}

    public MemberRateLimitEvent(BucketType bucketType, String subjectKey, Instant createdAt, Instant expiresAt) {
        this.bucketType = Objects.requireNonNull(bucketType, "bucketType");
        this.subjectKey = Objects.requireNonNull(subjectKey, "subjectKey");
        this.createdAt = Objects.requireNonNull(createdAt, "createdAt");
        this.expiresAt = Objects.requireNonNull(expiresAt, "expiresAt");
    }

    public Long getId() {
        return id;
    }

    public BucketType getBucketType() {
        return bucketType;
    }

    public String getSubjectKey() {
        return subjectKey;
    }

    public Instant getCreatedAt() {
        return createdAt;
    }

    public Instant getExpiresAt() {
        return expiresAt;
    }
}
