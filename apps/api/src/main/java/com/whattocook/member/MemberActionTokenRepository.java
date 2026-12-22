package com.whattocook.member;

import com.whattocook.member.MemberActionToken.Purpose;
import jakarta.persistence.LockModeType;
import java.time.Instant;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface MemberActionTokenRepository extends JpaRepository<MemberActionToken, Long> {

    @Query("""
            SELECT t.memberId FROM MemberActionToken t
            WHERE t.tokenHash = :tokenHash
              AND t.purpose = :purpose
              AND t.consumedAt IS NULL
              AND t.expiresAt > :now
            """)
    Optional<Long> findUsableMemberIdByTokenHash(
            @Param("tokenHash") String tokenHash,
            @Param("purpose") Purpose purpose,
            @Param("now") Instant now);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("SELECT t FROM MemberActionToken t WHERE t.tokenHash = :tokenHash")
    Optional<MemberActionToken> findByTokenHashForUpdate(@Param("tokenHash") String tokenHash);

    @Modifying
    @Query("""
            UPDATE MemberActionToken t
            SET t.consumedAt = :now
            WHERE t.memberId = :memberId
              AND t.purpose = :purpose
              AND t.consumedAt IS NULL
            """)
    int consumeAllActiveByMemberIdAndPurpose(
            @Param("memberId") Long memberId, @Param("purpose") Purpose purpose, @Param("now") Instant now);

    @Modifying
    @Query("DELETE FROM MemberActionToken t WHERE t.memberId = :memberId")
    int deleteAllByMemberId(@Param("memberId") Long memberId);

    @Modifying
    @Query("DELETE FROM MemberActionToken t WHERE t.expiresAt <= :now OR t.consumedAt IS NOT NULL")
    int deleteExpiredOrConsumed(@Param("now") Instant now);
}
