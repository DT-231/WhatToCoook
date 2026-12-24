package com.whattocook.member;

import java.time.Instant;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

/** Truy vấn trực tiếp PostgreSQL cho quan hệ follow/bạn bè; không cache trong RAM (T31, T35). */
public interface MemberFollowRepository extends JpaRepository<MemberFollow, MemberFollowId> {

    interface PublicMemberProfileRow {
        Long getId();

        String getDisplayName();

        long getPublicPostCount();
    }

    interface MemberRelationRow {
        boolean getFollowing();

        boolean getFollowedBy();
    }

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

    @Modifying
    @Query(
            value = """
                    INSERT INTO member_follow (follower_id, followee_id, created_at)
                    VALUES (:followerId, :followeeId, :createdAt)
                    ON CONFLICT (follower_id, followee_id) DO NOTHING
                    """,
            nativeQuery = true)
    int insertFollowIgnoreConflict(
            @Param("followerId") long followerId,
            @Param("followeeId") long followeeId,
            @Param("createdAt") Instant createdAt);

    @Query(
            value = """
                    SELECT m.id AS "id",
                           m.display_name AS "displayName",
                           COUNT(p.id) AS "publicPostCount"
                    FROM member_account m
                    JOIN post p
                      ON p.author_member_id = m.id
                     AND p.status = 'published'
                     AND p.visibility = 'public'
                    WHERE m.id = :memberId
                      AND m.verified_at IS NOT NULL
                      AND m.password_hash IS NOT NULL
                    GROUP BY m.id, m.display_name
                    """,
            nativeQuery = true)
    Optional<PublicMemberProfileRow> findPublicMemberProfile(@Param("memberId") long memberId);

    @Query(
            value = """
                    SELECT EXISTS (
                        SELECT 1
                        FROM member_account m
                        WHERE m.id = :memberId
                          AND m.verified_at IS NOT NULL
                          AND m.password_hash IS NOT NULL
                          AND EXISTS (
                              SELECT 1 FROM post p
                              WHERE p.author_member_id = m.id
                                AND p.status = 'published'
                                AND p.visibility = 'public'
                          )
                    )
                    """,
            nativeQuery = true)
    boolean existsVerifiedWithPublicPost(@Param("memberId") long memberId);

    @Query(
            value = """
                    SELECT EXISTS (
                        SELECT 1
                        FROM member_account m
                        WHERE m.id = :targetId
                          AND m.verified_at IS NOT NULL
                          AND m.password_hash IS NOT NULL
                          AND (
                              EXISTS (
                                  SELECT 1 FROM post p
                                  WHERE p.author_member_id = m.id
                                    AND p.status = 'published'
                                    AND p.visibility = 'public'
                              )
                              OR (
                                  EXISTS (
                                      SELECT 1 FROM member_follow f1
                                      WHERE f1.follower_id = :viewerId AND f1.followee_id = m.id
                                  )
                                  AND EXISTS (
                                      SELECT 1 FROM member_follow f2
                                      WHERE f2.follower_id = m.id AND f2.followee_id = :viewerId
                                  )
                              )
                          )
                    )
                    """,
            nativeQuery = true)
    boolean canMemberViewProfilePosts(@Param("viewerId") long viewerId, @Param("targetId") long targetId);

    @Query(
            value = """
                    SELECT
                        EXISTS (
                            SELECT 1 FROM member_follow
                            WHERE follower_id = :viewerId AND followee_id = :targetId
                        ) AS "following",
                        EXISTS (
                            SELECT 1 FROM member_follow
                            WHERE follower_id = :targetId AND followee_id = :viewerId
                        ) AS "followedBy"
                    """,
            nativeQuery = true)
    MemberRelationRow findRelation(@Param("viewerId") long viewerId, @Param("targetId") long targetId);
}
