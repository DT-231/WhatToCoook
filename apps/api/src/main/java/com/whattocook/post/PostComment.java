package com.whattocook.post;

import jakarta.persistence.*;
import java.time.Instant;

@Entity
@Table(name = "post_comment")
public class PostComment {
    @Id @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;
    private Long postId;
    private Long memberId;
    private String body;
    private String status;
    private Instant createdAt;
    private Instant updatedAt;
    private Instant editedAt;
    protected PostComment() {}
}
