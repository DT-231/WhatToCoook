package com.whattocook.policy;

import java.util.List;
import java.util.Optional;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface PolicyVersionRepository extends JpaRepository<PolicyVersion, Long> {

    Optional<PolicyVersion> findByTypeAndLocaleAndStatus(String type, String locale, PolicyStatus status);

    Optional<PolicyVersion> findByIdAndTypeAndLocale(Long id, String type, String locale);

    List<PolicyVersion> findByLocaleAndStatusOrderByTypeAsc(String locale, PolicyStatus status);

    List<PolicyVersion> findByLocaleAndStatusIn(String locale, List<PolicyStatus> statuses);

    Page<PolicyVersion> findByTypeAndLocaleOrderByIdDesc(String type, String locale, Pageable pageable);

    @Query("select coalesce(max(pv.versionNumber), 0) from PolicyVersion pv where pv.type = :type and pv.locale = :locale")
    int findMaxVersionNumber(@Param("type") String type, @Param("locale") String locale);
}
