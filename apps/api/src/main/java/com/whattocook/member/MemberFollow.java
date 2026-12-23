package com.whattocook.member;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.IdClass;
import jakarta.persistence.Table;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.Objects;

/** Quan hệ theo dõi một chiều giữa hai thành viên (T31); bạn bè = theo dõi hai chiều, không cache RAM. */
@Entity
@Table(name = "member_follow")
@IdClass(MemberFollowId.class)
public class MemberFollow {

    @Id
    @Column(name = "follower_id", nullable = false)
    private Long followerId;

    @Id
    @Column(name = "followee_id", nullable = false)
    private Long followeeId;

    @Column(name = "created_at", nullable = false)
    private Instant createdAt;

    protected MemberFollow() {}

    public MemberFollow(long followerId, long followeeId, Instant now) {
        if (followerId == followeeId) {
            throw new IllegalArgumentException("Member cannot follow themselves");
        }
        this.followerId = followerId;
        this.followeeId = followeeId;
        this.createdAt = Objects.requireNonNull(now, "now").truncatedTo(ChronoUnit.MICROS);
    }

    public Long getFollowerId() {
        return followerId;
    }

    public Long getFolloweeId() {
        return followeeId;
    }

    public Instant getCreatedAt() {
        return createdAt;
    }
}
