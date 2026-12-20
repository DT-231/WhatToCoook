package com.whattocook.audit;

import java.time.Instant;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface AuditLogRepository extends JpaRepository<AuditLog, Long> {

    @Query(
            value = """
                    SELECT a.*
                    FROM audit_log a
                    WHERE (CAST(:actor AS text) IS NULL OR a.actor = CAST(:actor AS text))
                      AND (CAST(:action AS text) IS NULL OR a.action = CAST(:action AS text))
                      AND (CAST(:targetType AS text) IS NULL OR a.target_type = CAST(:targetType AS text))
                      AND (CAST(:fromInstant AS timestamptz) IS NULL OR a.created_at >= CAST(:fromInstant AS timestamptz))
                      AND (CAST(:toInstant AS timestamptz) IS NULL OR a.created_at <= CAST(:toInstant AS timestamptz))
                    ORDER BY a.created_at DESC, a.id DESC
                    """,
            countQuery = """
                    SELECT COUNT(*)
                    FROM audit_log a
                    WHERE (CAST(:actor AS text) IS NULL OR a.actor = CAST(:actor AS text))
                      AND (CAST(:action AS text) IS NULL OR a.action = CAST(:action AS text))
                      AND (CAST(:targetType AS text) IS NULL OR a.target_type = CAST(:targetType AS text))
                      AND (CAST(:fromInstant AS timestamptz) IS NULL OR a.created_at >= CAST(:fromInstant AS timestamptz))
                      AND (CAST(:toInstant AS timestamptz) IS NULL OR a.created_at <= CAST(:toInstant AS timestamptz))
                    """,
            nativeQuery = true)
    Page<AuditLog> findFilteredPage(
            @Param("actor") String actor,
            @Param("action") String action,
            @Param("targetType") String targetType,
            @Param("fromInstant") Instant fromInstant,
            @Param("toInstant") Instant toInstant,
            Pageable pageable);
}
