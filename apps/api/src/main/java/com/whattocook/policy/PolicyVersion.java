package com.whattocook.policy;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import jakarta.persistence.Version;
import java.time.Instant;
import java.time.temporal.ChronoUnit;

@Entity
@Table(name = "policy_version")
public class PolicyVersion {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(nullable = false)
    private String type;

    @Column(nullable = false)
    private String locale;

    @Column(nullable = false)
    private String title;

    @Column(name = "body_markdown", nullable = false)
    private String bodyMarkdown;

    @Column(name = "change_summary")
    private String changeSummary;

    @Column(nullable = false)
    private PolicyStatus status;

    @Column(name = "version_number")
    private Integer versionNumber;

    @Column(name = "effective_from")
    private Instant effectiveFrom;

    @Column(name = "created_by", nullable = false)
    private String createdBy;

    @Column(name = "published_by")
    private String publishedBy;

    @Column(name = "published_at")
    private Instant publishedAt;

    @Column(name = "created_at", nullable = false)
    private Instant createdAt;

    @Column(name = "updated_at", nullable = false)
    private Instant updatedAt;

    @Version
    private long version;

    protected PolicyVersion() {}

    static PolicyVersion createDraft(
            String type,
            String locale,
            String title,
            String bodyMarkdown,
            String changeSummary,
            String createdBy,
            Instant now) {
        PolicyVersion entity = new PolicyVersion();
        Instant ts = normalizeInstant(now);
        entity.type = type;
        entity.locale = locale;
        entity.title = title;
        entity.bodyMarkdown = bodyMarkdown;
        entity.changeSummary = changeSummary;
        entity.status = PolicyStatus.DRAFT;
        entity.createdBy = createdBy;
        entity.createdAt = ts;
        entity.updatedAt = ts;
        return entity;
    }

    static PolicyVersion createPublished(
            String type,
            String locale,
            String title,
            String bodyMarkdown,
            String changeSummary,
            int versionNumber,
            String actor,
            Instant now) {
        PolicyVersion entity = new PolicyVersion();
        Instant ts = normalizeInstant(now);
        entity.type = type;
        entity.locale = locale;
        entity.title = title;
        entity.bodyMarkdown = bodyMarkdown;
        entity.changeSummary = changeSummary;
        entity.status = PolicyStatus.PUBLISHED;
        entity.versionNumber = versionNumber;
        entity.effectiveFrom = ts;
        entity.createdBy = actor;
        entity.publishedBy = actor;
        entity.publishedAt = ts;
        entity.createdAt = ts;
        entity.updatedAt = ts;
        return entity;
    }

    void updateDraft(String title, String bodyMarkdown, String changeSummary, Instant now) {
        if (this.status != PolicyStatus.DRAFT) {
            throw new IllegalStateException("Only draft policy version can be updated");
        }
        this.title = title;
        this.bodyMarkdown = bodyMarkdown;
        this.changeSummary = changeSummary;
        touchUpdatedAt(now);
    }

    void publish(
            String title, String bodyMarkdown, String changeSummary, int versionNumber, String actor, Instant now) {
        if (this.status != PolicyStatus.DRAFT) {
            throw new IllegalStateException("Only draft policy version can be published");
        }
        Instant ts = normalizeInstant(now);
        this.title = title;
        this.bodyMarkdown = bodyMarkdown;
        this.changeSummary = changeSummary;
        this.status = PolicyStatus.PUBLISHED;
        this.versionNumber = versionNumber;
        this.effectiveFrom = ts;
        this.publishedBy = actor;
        this.publishedAt = ts;
        touchUpdatedAt(ts);
    }

    void markSuperseded(Instant now) {
        if (this.status != PolicyStatus.PUBLISHED) {
            throw new IllegalStateException("Only published policy version can be superseded");
        }
        this.status = PolicyStatus.SUPERSEDED;
        touchUpdatedAt(now);
    }

    private void touchUpdatedAt(Instant now) {
        Instant candidate = normalizeInstant(now);
        if (this.updatedAt != null && !candidate.isAfter(this.updatedAt)) {
            candidate = this.updatedAt.plusNanos(1_000);
        }
        this.updatedAt = candidate;
    }

    private static Instant normalizeInstant(Instant now) {
        return (now == null ? Instant.now() : now).truncatedTo(ChronoUnit.MICROS);
    }

    public Long getId() {
        return id;
    }

    public String getType() {
        return type;
    }

    public String getLocale() {
        return locale;
    }

    public String getTitle() {
        return title;
    }

    public String getBodyMarkdown() {
        return bodyMarkdown;
    }

    public String getChangeSummary() {
        return changeSummary;
    }

    public PolicyStatus getStatus() {
        return status;
    }

    public Integer getVersionNumber() {
        return versionNumber;
    }

    public Instant getEffectiveFrom() {
        return effectiveFrom;
    }

    public String getCreatedBy() {
        return createdBy;
    }

    public String getPublishedBy() {
        return publishedBy;
    }

    public Instant getPublishedAt() {
        return publishedAt;
    }

    public Instant getCreatedAt() {
        return createdAt;
    }

    public Instant getUpdatedAt() {
        return updatedAt;
    }

    public long getVersion() {
        return version;
    }
}
