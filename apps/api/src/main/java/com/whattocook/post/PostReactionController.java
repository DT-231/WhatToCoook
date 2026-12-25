package com.whattocook.post;

import java.util.Map;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;

@RestController
public class PostReactionController {
    private final PostReactionService service;
    private final com.fasterxml.jackson.databind.ObjectMapper mapper;
    public PostReactionController(PostReactionService service, com.fasterxml.jackson.databind.ObjectMapper mapper) {
        this.service = service;
        this.mapper = mapper.copy().enable(com.fasterxml.jackson.databind.DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
                .enable(com.fasterxml.jackson.core.JsonParser.Feature.STRICT_DUPLICATE_DETECTION);
    }
    private long id(String raw) {
        Long id = PostQuerySupport.parsePositiveLongOrNull(raw);
        if (id == null) throw PostMemberController.postNotFound();
        return id;
    }
    @GetMapping("/api/public/posts/{id}/reactions")
    public ResponseEntity<ReactionSummaryDto.PublicSummary> publicSummary(@PathVariable String id) {
        return ResponseEntity.ok().header("Cache-Control", "no-store").body(service.get(id(id), null).publicSummary());
    }
    @GetMapping("/api/member/posts/{id}/reactions")
    public ResponseEntity<ReactionSummaryDto> memberSummary(@PathVariable String id, Authentication auth) {
        return ResponseEntity.ok().header("Cache-Control", "no-store").body(service.get(id(id), PostQuerySupport.requireMemberId(auth)));
    }
    @PutMapping(value="/api/member/posts/{id}/reaction", consumes="application/json")
    public ResponseEntity<ReactionSummaryDto> put(@PathVariable String id, Authentication auth, jakarta.servlet.http.HttpServletRequest request) {
        Map<String,Object> body;
        try {
            byte[] bytes = request.getInputStream().readNBytes(1025);
            if (bytes.length > 1024) throw new java.io.IOException();
            body = mapper.readValue(bytes, new com.fasterxml.jackson.core.type.TypeReference<Map<String,Object>>() {});
        } catch (java.io.IOException ex) {
            var pd = org.springframework.http.ProblemDetail.forStatus(400);
            pd.setProperty("code", "INVALID_PARAMETER");
            throw new org.springframework.web.ErrorResponseException(org.springframework.http.HttpStatus.BAD_REQUEST, pd, null);
        }
        return ResponseEntity.ok().header("Cache-Control", "no-store").body(service.put(id(id), PostQuerySupport.requireMemberId(auth), body));
    }
    @DeleteMapping("/api/member/posts/{id}/reaction")
    public ResponseEntity<Void> delete(@PathVariable String id, Authentication auth) {
        service.delete(id(id), PostQuerySupport.requireMemberId(auth));
        return ResponseEntity.noContent().header("Cache-Control", "no-store").build();
    }
}
