package com.whattocook.post;

import java.util.Objects;

/**
 * Chính sách hiển thị duy nhất cho bài đăng cộng đồng (US-30, BR-14, BR-20, Q07, Q10).
 * Lớp thuần không phụ thuộc Spring hay JPA.
 */
public final class PostVisibilityPolicy {

    public record PostView(Long authorMemberId, PostVisibility visibility, PostStatus status) {
        public PostView {
            Objects.requireNonNull(visibility, "visibility");
            Objects.requireNonNull(status, "status");
        }
    }

    public sealed interface Viewer {
        record Guest() implements Viewer {}
        record Member(long memberId) implements Viewer {}
        record Admin() implements Viewer {}

        static Viewer guest() {
            return new Guest();
        }

        static Viewer member(long memberId) {
            return new Member(memberId);
        }

        static Viewer admin() {
            return new Admin();
        }
    }

    public enum Access {
        FULL,
        HIDDEN_NOTICE_ONLY,
        DENIED
    }

    private PostVisibilityPolicy() {}

    /** Chỉ bài ở trạng thái published + public mới được đưa vào Tìm món, Khám phá, sitemap, thống kê công khai. */
    public static boolean isPubliclyDiscoverable(PostView post) {
        Objects.requireNonNull(post, "post");
        return post.status() == PostStatus.PUBLISHED && post.visibility() == PostVisibility.PUBLIC;
    }

    public static boolean canView(PostView post, Viewer viewer, boolean mutualFollow) {
        return canView(post, viewer, mutualFollow, false);
    }

    /** Chỉ true khi người xem được thấy toàn bộ nội dung; trường hợp hidden-notice phải đọc qua {@link #access}. */
    public static boolean canView(
            PostView post, Viewer viewer, boolean mutualFollow, boolean reportedForModeration) {
        return access(post, viewer, mutualFollow, reportedForModeration) == Access.FULL;
    }

    public static Access access(PostView post, Viewer viewer, boolean mutualFollow) {
        return access(post, viewer, mutualFollow, false);
    }

    public static Access access(
            PostView post, Viewer viewer, boolean mutualFollow, boolean reportedForModeration) {
        Objects.requireNonNull(post, "post");
        Objects.requireNonNull(viewer, "viewer");

        if (post.status() == PostStatus.DELETED) {
            return Access.DENIED;
        }

        if (viewer instanceof Viewer.Admin) {
            // Admin chỉ được xem bài friends/private khi bài đã bị báo cáo để kiểm duyệt (US-30 AC05, Q10; T39 cấp).
            if (post.visibility() == PostVisibility.PUBLIC) {
                return Access.FULL;
            }
            return reportedForModeration ? Access.FULL : Access.DENIED;
        }

        boolean isAuthor = viewer instanceof Viewer.Member m
                && post.authorMemberId() != null
                && post.authorMemberId().longValue() == m.memberId();

        if (post.status() == PostStatus.HIDDEN) {
            return isAuthor ? Access.HIDDEN_NOTICE_ONLY : Access.DENIED;
        }

        return switch (post.visibility()) {
            case PUBLIC -> Access.FULL;
            case FRIENDS -> {
                if (isAuthor) {
                    yield Access.FULL;
                }
                if (post.authorMemberId() == null) {
                    yield Access.DENIED;
                }
                yield (viewer instanceof Viewer.Member && mutualFollow) ? Access.FULL : Access.DENIED;
            }
            case PRIVATE -> isAuthor ? Access.FULL : Access.DENIED;
        };
    }
}
