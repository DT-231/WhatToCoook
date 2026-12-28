package com.whattocook.post;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import jakarta.persistence.Version;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.Objects;

/** Bài đăng cộng đồng (T31); không trả entity này ra API. */
@Entity
@Table(name = "post")
public class Post {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(name = "author_member_id")
    private Long authorMemberId;

    @Column(nullable = false)
    private String body;

    @Column(nullable = false, length = 16)
    private PostVisibility visibility;

    @Column(nullable = false, length = 16)
    private PostStatus status;

    @Column(name = "recipe_id", unique = true, length = 64)
    private String recipeId;

    @Column(name = "video_provider", length = 16)
    private PostVideoProvider videoProvider;

    @Column(name = "video_id", length = 32)
    private String videoId;

    @Column(name = "video_source_url", length = 512)
    private String videoSourceUrl;

    @Version
    private long version;

    @Column(name = "created_at", nullable = false)
    private Instant createdAt;

    @Column(name = "updated_at", nullable = false)
    private Instant updatedAt;

    @Column(name = "hidden_at")
    private Instant hiddenAt;

    @Column(name = "hidden_reason")
    private String hiddenReason;

    protected Post() {}

    public Post(
            Long authorMemberId,
            String body,
            PostVisibility visibility,
            String recipeId,
            Instant now) {
        this.authorMemberId = Objects.requireNonNull(authorMemberId, "authorMemberId");
        this.body = Objects.requireNonNull(body, "body");
        this.visibility = Objects.requireNonNull(visibility, "visibility");
        // Q07: bài đăng công khai ngay theo quyền chọn, không duyệt trước.
        this.status = PostStatus.PUBLISHED;
        this.recipeId = recipeId;
        Instant ts = Objects.requireNonNull(now, "now").truncatedTo(ChronoUnit.MICROS);
        this.createdAt = ts;
        this.updatedAt = ts;
    }

    /** Sửa nội dung hoặc quyền hiển thị; tuyệt đối không tự bỏ ẩn bài đang ở trạng thái hidden (Q07). */
    public void updateContent(String newBody, PostVisibility newVisibility, Instant now) {
        if (this.status == PostStatus.DELETED) {
            throw new IllegalStateException("Cannot edit a deleted post");
        }
        this.body = Objects.requireNonNull(newBody, "newBody");
        this.visibility = Objects.requireNonNull(newVisibility, "newVisibility");
        touchUpdatedAt(now);
    }

    public void hide(String reason, Instant now) {
        if (this.status == PostStatus.DELETED) {
            throw new IllegalStateException("Cannot hide a deleted post");
        }
        Instant ts = Objects.requireNonNull(now, "now").truncatedTo(ChronoUnit.MICROS);
        this.status = PostStatus.HIDDEN;
        this.hiddenAt = ts;
        this.hiddenReason = reason;
        touchUpdatedAt(ts);
    }

    public void unhide(Instant now) {
        if (status != PostStatus.HIDDEN) throw new IllegalStateException("Not hidden");
        status = PostStatus.PUBLISHED;
        hiddenAt = null;
        hiddenReason = null;
        touchUpdatedAt(now);
    }

    public void markDeleted(Instant now) {
        this.status = PostStatus.DELETED;
        touchUpdatedAt(now);
    }

    public void attachRecipe(String recipeId, Instant now) {
        if (this.status == PostStatus.DELETED) {
            throw new IllegalStateException("Cannot attach a recipe to a deleted post");
        }
        this.recipeId = Objects.requireNonNull(recipeId, "recipeId");
        touchUpdatedAt(now);
    }

    public void applyVideo(PostVideoParser.ParsedVideo video, Instant now) {
        if (this.status == PostStatus.DELETED) {
            throw new IllegalStateException("Cannot attach a video to a deleted post");
        }
        Objects.requireNonNull(video, "video");
        this.videoProvider = Objects.requireNonNull(video.provider(), "provider");
        this.videoId = video.videoId();
        this.videoSourceUrl = Objects.requireNonNull(video.sourceUrl(), "sourceUrl");
        touchUpdatedAt(now);
    }

    public void clearVideo(Instant now) {
        if (this.status == PostStatus.DELETED) {
            throw new IllegalStateException("Cannot clear video on a deleted post");
        }
        this.videoProvider = null;
        this.videoId = null;
        this.videoSourceUrl = null;
        touchUpdatedAt(now);
    }

    public void touchForRecipeQuantityUpdate(Instant now) {
        if (this.status == PostStatus.DELETED) {
            throw new IllegalStateException("Cannot update a deleted post");
        }
        touchUpdatedAt(now);
    }

    public PostVisibilityPolicy.PostView toPolicyView() {
        return new PostVisibilityPolicy.PostView(authorMemberId, visibility, status);
    }

    private void touchUpdatedAt(Instant now) {
        Instant candidate = Objects.requireNonNull(now, "now").truncatedTo(ChronoUnit.MICROS);
        if (this.updatedAt != null && !candidate.isAfter(this.updatedAt)) {
            candidate = this.updatedAt.plusNanos(1_000);
        }
        this.updatedAt = candidate;
    }

    public Long getId() { return id; }
    public Long getAuthorMemberId() { return authorMemberId; }
    public String getBody() { return body; }
    public PostVisibility getVisibility() { return visibility; }
    public PostStatus getStatus() { return status; }
    public String getRecipeId() { return recipeId; }
    public PostVideoProvider getVideoProvider() { return videoProvider; }
    public String getVideoId() { return videoId; }
    public String getVideoSourceUrl() { return videoSourceUrl; }
    public long getVersion() { return version; }
    public Instant getCreatedAt() { return createdAt; }
    public Instant getUpdatedAt() { return updatedAt; }
    public Instant getHiddenAt() { return hiddenAt; }
    public String getHiddenReason() { return hiddenReason; }
}
