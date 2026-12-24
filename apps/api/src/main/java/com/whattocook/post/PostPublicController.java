package com.whattocook.post;

import com.whattocook.common.AdminQuerySupport;
import com.whattocook.recipe.RecipePublicController.RecipeDetailDto;
import java.net.URI;
import java.time.Instant;
import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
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

    /** DTO allowlist công khai: không lộ hidden_reason, author_member_id thô, email hay version nội bộ. */
    public record PublicPostDto(
            long id,
            String authorDisplayName,
            String body,
            String visibility,
            RecipeDetailDto recipe,
            PostVideoDto video,
            Instant createdAt,
            Instant updatedAt) {}

    private final PostService postService;

    public PostPublicController(PostService postService) {
        this.postService = postService;
    }

    @GetMapping("/{id}")
    public ResponseEntity<PublicPostDto> getPublicPost(@PathVariable("id") String rawId) {
        Long postId = PostMemberController.parsePositiveLongOrNull(rawId);
        if (postId == null) {
            throw postNotFound();
        }
        return ResponseEntity.ok()
                .header(HttpHeaders.CACHE_CONTROL, AdminQuerySupport.NO_STORE)
                .body(postService.getPublicPost(postId));
    }

    static ErrorResponseException postNotFound() {
        ProblemDetail pd = ProblemDetail.forStatusAndDetail(HttpStatus.NOT_FOUND, "Nội dung không còn khả dụng.");
        pd.setInstance(PUBLIC_POSTS_INSTANCE);
        pd.setProperty("code", "NOT_FOUND");
        ErrorResponseException ex = new ErrorResponseException(HttpStatus.NOT_FOUND, pd, null);
        ex.getHeaders().set(HttpHeaders.CACHE_CONTROL, AdminQuerySupport.NO_STORE);
        return ex;
    }
}
