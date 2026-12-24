package com.whattocook.post;

import com.whattocook.common.AdminQuerySupport;
import com.whattocook.post.PostFeedDtos.FeedPageResponse;
import com.whattocook.post.PostFeedDtos.MemberFeedItemDto;
import com.whattocook.post.PostFeedDtos.PublicFeedItemDto;
import com.whattocook.post.PostQuerySupport.CursorPageQuery;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.http.HttpHeaders;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

/** Endpoint dòng bài Khám phá (/api/public/feed) và Đang theo dõi (/api/member/feed) (T35). */
@RestController
@ConditionalOnWebApplication(type = ConditionalOnWebApplication.Type.SERVLET)
public class PostFeedController {

    private final PostFeedService feedService;

    public PostFeedController(PostFeedService feedService) {
        this.feedService = feedService;
    }

    @GetMapping("/api/public/feed")
    public ResponseEntity<FeedPageResponse<PublicFeedItemDto>> getPublicFeed(HttpServletRequest request) {
        CursorPageQuery query = PostQuerySupport.parseCursorAndSizeOrThrow(request);
        return ResponseEntity.ok()
                .header(HttpHeaders.CACHE_CONTROL, AdminQuerySupport.NO_STORE)
                .body(feedService.getPublicFeed(query.cursor(), query.size()));
    }

    @GetMapping("/api/member/feed")
    public ResponseEntity<FeedPageResponse<MemberFeedItemDto>> getFollowingFeed(
            HttpServletRequest request, Authentication authentication) {
        long memberId = PostQuerySupport.requireMemberId(authentication);
        CursorPageQuery query = PostQuerySupport.parseCursorAndSizeOrThrow(request);
        return ResponseEntity.ok()
                .header(HttpHeaders.CACHE_CONTROL, AdminQuerySupport.NO_STORE)
                .body(feedService.getFollowingFeed(memberId, query.cursor(), query.size()));
    }
}
