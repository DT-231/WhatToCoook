package com.whattocook.policy;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import jakarta.persistence.Version;
import java.time.Instant;
import java.time.temporal.ChronoUnit;

@Entity
@Table(name = "policy_page")
public class PolicyPage {

    @Id
    private String type;

    @Version
    private long version;

    @Column(name = "updated_at", nullable = false)
    private Instant updatedAt;

    protected PolicyPage() {}

    public String getType() {
        return type;
    }

    public long getVersion() {
        return version;
    }

    public Instant getUpdatedAt() {
        return updatedAt;
    }

    /** Đảm bảo updatedAt luôn tăng đơn điệu để Hibernate luôn thực thi kiểm tra @Version khi ghi. */
    void touch(Instant now) {
        Instant candidate = (now == null ? Instant.now() : now).truncatedTo(ChronoUnit.MICROS);
        if (this.updatedAt != null && !candidate.isAfter(this.updatedAt)) {
            candidate = this.updatedAt.plusNanos(1_000);
        }
        this.updatedAt = candidate;
    }
}
