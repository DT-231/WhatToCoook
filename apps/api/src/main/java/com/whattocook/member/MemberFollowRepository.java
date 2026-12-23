package com.whattocook.member;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

/** Truy vấn trực tiếp PostgreSQL cho quan hệ follow/bạn bè; không cache trong RAM (T31). */
public interface MemberFollowRepository extends JpaRepository<MemberFollow, MemberFollowId> {

    boolean existsByFollowerIdAndFolloweeId(long followerId, long followeeId);

    @Query("""
            select count(f)
            from MemberFollow f
            where (f.followerId = :memberA and f.followeeId = :memberB)
               or (f.followerId = :memberB and f.followeeId = :memberA)
            """)
    long countDirectedEdgesBetween(@Param("memberA") long memberA, @Param("memberB") long memberB);

    default boolean areMutualFriends(long memberA, long memberB) {
        return memberA != memberB && countDirectedEdgesBetween(memberA, memberB) == 2L;
    }

    @Modifying
    @Query("delete from MemberFollow f where f.followerId = :followerId and f.followeeId = :followeeId")
    int deleteEdge(@Param("followerId") long followerId, @Param("followeeId") long followeeId);
}
