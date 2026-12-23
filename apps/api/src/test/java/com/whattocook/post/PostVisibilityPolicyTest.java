package com.whattocook.post;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.whattocook.post.PostVisibilityPolicy.Access;
import com.whattocook.post.PostVisibilityPolicy.PostView;
import com.whattocook.post.PostVisibilityPolicy.Viewer;
import java.lang.reflect.Method;
import java.time.Instant;
import java.util.List;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;

class PostVisibilityPolicyTest {

    private static final long AUTHOR_ID = 101L;
    private static final long FRIEND_ID = 202L;
    private static final long STRANGER_ID = 303L;

    enum ViewerRole {
        GUEST,
        AUTHOR,
        MUTUAL_FRIEND,
        ONE_WAY_OR_STRANGER,
        ADMIN
    }

    static Stream<Arguments> fullMatrix() {
        List<Arguments> cases = new java.util.ArrayList<>();
        for (PostStatus status : PostStatus.values()) {
            for (PostVisibility visibility : PostVisibility.values()) {
                for (ViewerRole role : ViewerRole.values()) {
                    for (boolean reportedForModeration : new boolean[] {false, true}) {
                        Access expected = expectedAccess(status, visibility, role, reportedForModeration);
                        cases.add(Arguments.of(status, visibility, role, reportedForModeration, expected));
                    }
                }
            }
        }
        return cases.stream();
    }

    private static Access expectedAccess(
            PostStatus status, PostVisibility visibility, ViewerRole role, boolean reportedForModeration) {
        if (status == PostStatus.DELETED) {
            return Access.DENIED;
        }
        if (role == ViewerRole.ADMIN) {
            if (visibility == PostVisibility.PUBLIC) {
                return Access.FULL;
            }
            return reportedForModeration ? Access.FULL : Access.DENIED;
        }
        if (status == PostStatus.HIDDEN) {
            return role == ViewerRole.AUTHOR ? Access.HIDDEN_NOTICE_ONLY : Access.DENIED;
        }
        // PUBLISHED
        return switch (visibility) {
            case PUBLIC -> Access.FULL;
            case FRIENDS -> (role == ViewerRole.AUTHOR || role == ViewerRole.MUTUAL_FRIEND)
                    ? Access.FULL
                    : Access.DENIED;
            case PRIVATE -> role == ViewerRole.AUTHOR ? Access.FULL : Access.DENIED;
        };
    }

    @ParameterizedTest(name = "{0} + {1} viewed by {2} (reported={3}) -> {4}")
    @MethodSource("fullMatrix")
    void enforcesFullVisibilityMatrixAcrossStatusVisibilityViewerAndFollowRelation(
            PostStatus status,
            PostVisibility visibility,
            ViewerRole role,
            boolean reportedForModeration,
            Access expected) {
        PostView post = new PostView(AUTHOR_ID, visibility, status);
        Viewer viewer = switch (role) {
            case GUEST -> Viewer.guest();
            case AUTHOR -> Viewer.member(AUTHOR_ID);
            case MUTUAL_FRIEND, ONE_WAY_OR_STRANGER -> Viewer.member(
                    role == ViewerRole.MUTUAL_FRIEND ? FRIEND_ID : STRANGER_ID);
            case ADMIN -> Viewer.admin();
        };
        boolean mutualFollow = role == ViewerRole.MUTUAL_FRIEND;

        Access actual = PostVisibilityPolicy.access(post, viewer, mutualFollow, reportedForModeration);
        assertThat(actual).isEqualTo(expected);
        assertThat(PostVisibilityPolicy.canView(post, viewer, mutualFollow, reportedForModeration))
                .isEqualTo(expected == Access.FULL);

        if (!reportedForModeration) {
            assertThat(PostVisibilityPolicy.access(post, viewer, mutualFollow)).isEqualTo(expected);
            assertThat(PostVisibilityPolicy.canView(post, viewer, mutualFollow))
                    .isEqualTo(expected == Access.FULL);
        }

        boolean expectedPublic = status == PostStatus.PUBLISHED && visibility == PostVisibility.PUBLIC;
        assertThat(PostVisibilityPolicy.isPubliclyDiscoverable(post)).isEqualTo(expectedPublic);
    }

    @Test
    void guestNeverGainsFriendsAccessEvenIfMutualFollowFlagIsTrue() {
        PostView friendsPost = new PostView(AUTHOR_ID, PostVisibility.FRIENDS, PostStatus.PUBLISHED);
        assertThat(PostVisibilityPolicy.access(friendsPost, Viewer.guest(), true)).isEqualTo(Access.DENIED);
        assertThat(PostVisibilityPolicy.canView(friendsPost, Viewer.guest(), true)).isFalse();
    }

    @Test
    void nullAuthorPostIsDeniedForNonAdminWhenNotPublicOrWhenHidden() {
        PostView orphanedFriends = new PostView(null, PostVisibility.FRIENDS, PostStatus.PUBLISHED);
        PostView orphanedPrivate = new PostView(null, PostVisibility.PRIVATE, PostStatus.PUBLISHED);
        PostView orphanedHidden = new PostView(null, PostVisibility.PUBLIC, PostStatus.HIDDEN);

        assertThat(PostVisibilityPolicy.canView(orphanedFriends, Viewer.member(FRIEND_ID), true)).isFalse();
        assertThat(PostVisibilityPolicy.canView(orphanedPrivate, Viewer.member(FRIEND_ID), true)).isFalse();
        assertThat(PostVisibilityPolicy.canView(orphanedHidden, Viewer.member(AUTHOR_ID), false)).isFalse();
        assertThat(PostVisibilityPolicy.canView(orphanedHidden, Viewer.admin(), false)).isTrue();
    }

    @Test
    void editingHiddenPostDoesNotAutoUnhideAndDeletedPostCannotBeEdited() {
        Instant t0 = Instant.parse("2026-12-23T01:00:00Z");
        Instant t1 = Instant.parse("2026-12-23T01:05:00Z");
        Instant t2 = Instant.parse("2026-12-23T01:10:00Z");

        Post post = new Post(AUTHOR_ID, "Nội dung ban đầu", PostVisibility.PUBLIC, null, t0);
        assertThat(post.getStatus()).isEqualTo(PostStatus.PUBLISHED);

        post.hide("Vi phạm", t1);
        assertThat(post.getStatus()).isEqualTo(PostStatus.HIDDEN);
        assertThat(PostVisibilityPolicy.access(post.toPolicyView(), Viewer.member(AUTHOR_ID), false))
                .isEqualTo(Access.HIDDEN_NOTICE_ONLY);
        assertThat(PostVisibilityPolicy.canView(post.toPolicyView(), Viewer.member(AUTHOR_ID), false)).isFalse();
        assertThat(PostVisibilityPolicy.isPubliclyDiscoverable(post.toPolicyView())).isFalse();

        // Sửa nội dung hoặc đổi visibility khi đang bị ẩn không tự bỏ ẩn (Q07)
        post.updateContent("Nội dung đã sửa", PostVisibility.PUBLIC, t2);
        assertThat(post.getStatus()).isEqualTo(PostStatus.HIDDEN);
        assertThat(post.getBody()).isEqualTo("Nội dung đã sửa");
        assertThat(PostVisibilityPolicy.access(post.toPolicyView(), Viewer.guest(), false))
                .isEqualTo(Access.DENIED);

        post.markDeleted(t2);
        assertThat(post.getStatus()).isEqualTo(PostStatus.DELETED);
        assertThat(PostVisibilityPolicy.canView(post.toPolicyView(), Viewer.admin(), false)).isFalse();
        assertThatThrownBy(() -> post.updateContent("x", PostVisibility.PUBLIC, t2))
                .isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> post.hide("y", t2))
                .isInstanceOf(IllegalStateException.class);
    }

    @Test
    void postVisibilityPolicyHasNoSpringOrJakartaDependencies() {
        for (Class<?> nested : PostVisibilityPolicy.class.getDeclaredClasses()) {
            assertNoFrameworkPackage(nested);
        }
        for (Method m : PostVisibilityPolicy.class.getDeclaredMethods()) {
            assertNoFrameworkPackage(m.getReturnType());
            for (Class<?> param : m.getParameterTypes()) {
                assertNoFrameworkPackage(param);
            }
        }
    }

    private static void assertNoFrameworkPackage(Class<?> type) {
        String pkg = type.getPackageName();
        assertThat(pkg).doesNotStartWith("org.springframework").doesNotStartWith("jakarta.");
    }
}
