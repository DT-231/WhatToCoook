package com.whattocook.post;

import org.springframework.data.jpa.repository.JpaRepository;

public interface ContentReportRepository extends JpaRepository<ContentReport, Long> {
    boolean existsByPostId(long postId);
    default boolean existsReportForPost(long postId) { return existsByPostId(postId); }
}
