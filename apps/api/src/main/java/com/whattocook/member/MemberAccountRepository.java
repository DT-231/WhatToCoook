package com.whattocook.member;

import jakarta.persistence.LockModeType;
import java.time.Instant;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface MemberAccountRepository extends JpaRepository<MemberAccount, Long> {

    Optional<MemberAccount> findByEmailCanonical(String emailCanonical);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("SELECT m FROM MemberAccount m WHERE m.emailCanonical = :emailCanonical")
    Optional<MemberAccount> findByEmailCanonicalForUpdate(@Param("emailCanonical") String emailCanonical);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("SELECT m FROM MemberAccount m WHERE m.id = :id")
    Optional<MemberAccount> findByIdForUpdate(@Param("id") Long id);

    @Modifying
    @Query(
            value = """
                    DELETE FROM member_account
                    WHERE id IN (
                        SELECT id FROM member_account
                        WHERE verified_at IS NULL AND created_at <= :cutoff
                        FOR UPDATE SKIP LOCKED
                    )
                    AND verified_at IS NULL
                    """,
            nativeQuery = true)
    int deleteExpiredPendingBefore(@Param("cutoff") Instant cutoff);
}
