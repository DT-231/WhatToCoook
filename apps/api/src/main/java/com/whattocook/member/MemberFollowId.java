package com.whattocook.member;

import java.io.Serializable;
import java.util.Objects;

public class MemberFollowId implements Serializable {

    private Long followerId;
    private Long followeeId;

    protected MemberFollowId() {}

    public MemberFollowId(Long followerId, Long followeeId) {
        this.followerId = followerId;
        this.followeeId = followeeId;
    }

    public Long getFollowerId() {
        return followerId;
    }

    public Long getFolloweeId() {
        return followeeId;
    }

    @Override
    public boolean equals(Object o) {
        if (this == o) {
            return true;
        }
        if (!(o instanceof MemberFollowId that)) {
            return false;
        }
        return Objects.equals(followerId, that.followerId) && Objects.equals(followeeId, that.followeeId);
    }

    @Override
    public int hashCode() {
        return Objects.hash(followerId, followeeId);
    }
}
