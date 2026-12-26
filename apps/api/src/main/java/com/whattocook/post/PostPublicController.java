package com.whattocook.post;

import com.whattocook.common.AdminQuerySupport;
import com.whattocook.recipe.RecipePublicController.RecipeDetailDto;
import java.net.URI;
import java.time.Instant;
import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.http.HttpHeaders;
import org.springframework.http.ResponseEntity;
import org.springframework.web.ErrorResponseException;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** Endpoint đọc bài đăng công khai cho khách (/api/public/posts/{id}, T32). */
@RestController
@RequestMapping("/api/public/posts")
@ConditionalOnWebApplication(type = ConditionalOnWebApplication.Type.SERVLET)
public class PostPublicController {

    private static final URI PUBLIC_POSTS_INSTANCE = URI.create("/api/public/posts");

    /** DTO allowlist công khai: không lộ hidden_reason, email hay version nội bộ; authorId chỉ trả khi bài được phép xem. */
    public record PublicPostDto(
            long id,
            long authorId,
            String authorDisplayName,
            String body,
            String visibility,
            RecipeDetailDto recipe,
            PostVideoDto video,
            Instant createdAt,
            Instant updatedAt, long commentCount) {}

    private final PostService postService;

    public PostPublicController(PostService postService) {
        this.postService = postService;
    }

    @GetMapping("/{id}")
    public ResponseEntity<PublicPostDto> getPublicPost(@PathVariable("id") String rawId) {
        Long postId = PostQuerySupport.parsePositiveLongOrNull(rawId);
        if (postId == null) {
            throw postNotFound();
        }
        return ResponseEntity.ok()
                .header(HttpHeaders.CACHE_CONTROL, AdminQuerySupport.NO_STORE)
                .body(postService.getPublicPost(postId));
    }

    static ErrorResponseException postNotFound() {
        return PostQuerySupport.notFound(PUBLIC_POSTS_INSTANCE, "Nội dung không còn khả dụng.");
    }
}
