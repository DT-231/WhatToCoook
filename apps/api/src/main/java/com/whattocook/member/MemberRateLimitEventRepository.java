package com.whattocook.member;

import com.whattocook.member.MemberRateLimitEvent.BucketType;
import java.time.Instant;
import java.util.List;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface MemberRateLimitEventRepository extends JpaRepository<MemberRateLimitEvent, Long> {

    @Query("""
            SELECT e FROM MemberRateLimitEvent e
            WHERE e.bucketType = :bucketType
              AND e.subjectKey = :subjectKey
              AND e.expiresAt > :now
              AND e.createdAt > :windowStart
            ORDER BY e.createdAt ASC, e.id ASC
            """)
    List<MemberRateLimitEvent> findActiveEvents(
            @Param("bucketType") BucketType bucketType,
            @Param("subjectKey") String subjectKey,
            @Param("windowStart") Instant windowStart,
            @Param("now") Instant now);

    @Query("""
            SELECT COUNT(DISTINCT e.subjectKey) FROM MemberRateLimitEvent e
            WHERE e.bucketType IN :bucketTypes AND e.expiresAt > :now
            """)
    long countDistinctActiveSubjects(
            @Param("bucketTypes") List<BucketType> bucketTypes, @Param("now") Instant now);

    @Query("""
            SELECT MIN(e.expiresAt) FROM MemberRateLimitEvent e
            WHERE e.bucketType IN :bucketTypes AND e.expiresAt > :now
            """)
    Instant findEarliestExpiry(
            @Param("bucketTypes") List<BucketType> bucketTypes, @Param("now") Instant now);

    @Modifying
    @Query("DELETE FROM MemberRateLimitEvent e WHERE e.expiresAt <= :now")
    int deleteExpiredBefore(@Param("now") Instant now);

    @Modifying
    @Query("""
            DELETE FROM MemberRateLimitEvent e
            WHERE (e.bucketType = com.whattocook.member.MemberRateLimitEvent$BucketType.login_email
                   AND e.subjectKey = :loginEmailKey)
               OR (e.bucketType = com.whattocook.member.MemberRateLimitEvent$BucketType.mail_email
                   AND e.subjectKey = :mailEmailKey)
            """)
    int deleteAllEmailScopedEvents(
            @Param("loginEmailKey") String loginEmailKey, @Param("mailEmailKey") String mailEmailKey);
}
