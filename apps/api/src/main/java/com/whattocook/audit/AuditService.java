package com.whattocook.audit;

import jakarta.persistence.EntityManager;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

/** Ghi audit_log bắt buộc nằm trong cùng transaction với thao tác nghiệp vụ (CONVENTIONS §2). */
@Service
public class AuditService {

    private final EntityManager entityManager;

    public AuditService(EntityManager entityManager) {
        this.entityManager = entityManager;
    }

    @Transactional(propagation = Propagation.MANDATORY)
    public void record(String actor, String action, String targetType, String targetId, String detail) {
        entityManager.persist(new AuditLog(actor, action, targetType, targetId, detail));
    }
}
