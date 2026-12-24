package com.whattocook.member;

import com.whattocook.common.AdminQuerySupport;
import com.whattocook.member.MemberFollowService.PublicMemberProfileDto;
import com.whattocook.post.PostFeedDtos.FeedPageResponse;
import com.whattocook.post.PostFeedDtos.PublicFeedItemDto;
import com.whattocook.post.PostFeedService;
import com.whattocook.post.PostQuerySupport;
import com.whattocook.post.PostQuerySupport.CursorPageQuery;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.http.HttpHeaders;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** Endpoint hồ sơ công khai tối thiểu và danh sách bài công khai của người nấu (T35). */
@RestController
@RequestMapping("/api/public/members")
@ConditionalOnWebApplication(type = ConditionalOnWebApplication.Type.SERVLET)
public class MemberProfilePublicController {

    private final MemberFollowService followService;
    private final PostFeedService feedService;

    public MemberProfilePublicController(MemberFollowService followService, PostFeedService feedService) {
        this.followService = followService;
        this.feedService = feedService;
    }

    @GetMapping("/{id}")
    public ResponseEntity<PublicMemberProfileDto> getPublicProfile(@PathVariable("id") String rawId) {
        long targetId = parseTargetIdOrNotFound(rawId);
        return ResponseEntity.ok()
                .header(HttpHeaders.CACHE_CONTROL, AdminQuerySupport.NO_STORE)
                .body(followService.getPublicProfile(targetId));
    }

    @GetMapping("/{id}/posts")
    public ResponseEntity<FeedPageResponse<PublicFeedItemDto>> getPublicMemberPosts(
            @PathVariable("id") String rawId, HttpServletRequest request) {
        CursorPageQuery query = PostQuerySupport.parseCursorAndSizeOrThrow(request);
        long targetId = parseTargetIdOrNotFound(rawId);
        return ResponseEntity.ok()
                .header(HttpHeaders.CACHE_CONTROL, AdminQuerySupport.NO_STORE)
                .body(feedService.getPublicMemberPosts(targetId, query.cursor(), query.size()));
    }

    private static long parseTargetIdOrNotFound(String rawId) {
        Long id = PostQuerySupport.parsePositiveLongOrNull(rawId);
        if (id == null) {
            throw MemberFollowService.publicMemberNotFound();
        }
        return id;
    }
}
