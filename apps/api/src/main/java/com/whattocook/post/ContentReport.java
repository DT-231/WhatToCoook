package com.whattocook.post;

import jakarta.persistence.*;
import java.time.Instant;

@Entity
@Table(name = "content_report")
public class ContentReport {
    @Id @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;
    private Long reporterMemberId;
    private String targetType;
    private Long postId;
    private Long commentId;
    private String reason;
    private String note;
    private String status;
    private Instant createdAt;
    private Instant resolvedAt;
    private String resolvedBy;
    private String decisionNote;
    protected ContentReport() {}
}
