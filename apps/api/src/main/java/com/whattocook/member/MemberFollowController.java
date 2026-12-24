package com.whattocook.member;

import com.whattocook.common.AdminQuerySupport;
import com.whattocook.member.MemberFollowService.MemberRelationDto;
import com.whattocook.post.PostFeedDtos.FeedPageResponse;
import com.whattocook.post.PostFeedDtos.MemberFeedItemDto;
import com.whattocook.post.PostFeedService;
import com.whattocook.post.PostQuerySupport;
import com.whattocook.post.PostQuerySupport.CursorPageQuery;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.http.HttpHeaders;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** Endpoint follow/unfollow, quan hệ bạn bè và bài viết thành viên cho member đã đăng nhập (T35). */
@RestController
@RequestMapping("/api/member/members")
@ConditionalOnWebApplication(type = ConditionalOnWebApplication.Type.SERVLET)
public class MemberFollowController {

    private final MemberFollowService followService;
    private final PostFeedService feedService;

    public MemberFollowController(MemberFollowService followService, PostFeedService feedService) {
        this.followService = followService;
        this.feedService = feedService;
    }

    @PutMapping("/{id}/follow")
    public ResponseEntity<Void> follow(
            @PathVariable("id") String rawId, Authentication authentication) {
        long followerId = PostQuerySupport.requireMemberId(authentication);
        long targetId = parseTargetIdOrNotFound(rawId);
        followService.follow(followerId, targetId);
        return ResponseEntity.noContent()
                .header(HttpHeaders.CACHE_CONTROL, AdminQuerySupport.NO_STORE)
                .build();
    }

    @DeleteMapping("/{id}/follow")
    public ResponseEntity<Void> unfollow(
            @PathVariable("id") String rawId, Authentication authentication) {
        long followerId = PostQuerySupport.requireMemberId(authentication);
        long targetId = parseTargetIdOrNotFound(rawId);
        followService.unfollow(followerId, targetId);
        return ResponseEntity.noContent()
                .header(HttpHeaders.CACHE_CONTROL, AdminQuerySupport.NO_STORE)
                .build();
    }

    @GetMapping("/{id}/relation")
    public ResponseEntity<MemberRelationDto> relation(
            @PathVariable("id") String rawId, Authentication authentication) {
        long viewerId = PostQuerySupport.requireMemberId(authentication);
        long targetId = parseTargetIdOrNotFound(rawId);
        return ResponseEntity.ok()
                .header(HttpHeaders.CACHE_CONTROL, AdminQuerySupport.NO_STORE)
                .body(followService.getRelation(viewerId, targetId));
    }

    @GetMapping("/{id}/posts")
    public ResponseEntity<FeedPageResponse<MemberFeedItemDto>> memberPosts(
            @PathVariable("id") String rawId,
            HttpServletRequest request,
            Authentication authentication) {
        long viewerId = PostQuerySupport.requireMemberId(authentication);
        CursorPageQuery query = PostQuerySupport.parseCursorAndSizeOrThrow(request);
        long targetId = parseTargetIdOrNotFound(rawId);
        return ResponseEntity.ok()
                .header(HttpHeaders.CACHE_CONTROL, AdminQuerySupport.NO_STORE)
                .body(feedService.getMemberProfilePosts(viewerId, targetId, query.cursor(), query.size()));
    }

    private static long parseTargetIdOrNotFound(String rawId) {
        Long id = PostQuerySupport.parsePositiveLongOrNull(rawId);
        if (id == null) {
            throw MemberFollowService.memberNotFound();
        }
        return id;
    }
}
