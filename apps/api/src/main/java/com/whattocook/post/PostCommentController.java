package com.whattocook.post;

import com.fasterxml.jackson.databind.*;
import jakarta.servlet.http.HttpServletRequest;
import java.util.*;
import org.springframework.http.*;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;

@RestController
public class PostCommentController {
    private final PostCommentService service;
    private final ObjectMapper mapper;
    public PostCommentController(PostCommentService service,ObjectMapper mapper) {
        this.service=service; this.mapper=mapper.copy().enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS).enable(com.fasterxml.jackson.core.JsonParser.Feature.STRICT_DUPLICATE_DETECTION);
    }
    private long id(String raw) { Long id=PostQuerySupport.parsePositiveLongOrNull(raw); if(id==null) throw PostMemberController.postNotFound(); return id; }
    private Long viewer(HttpServletRequest req,Authentication auth) { return req.getRequestURI().startsWith("/api/member/")?PostQuerySupport.requireMemberId(auth):null; }
    private void query(HttpServletRequest req,Set<String> allowed) {
        for(var e:req.getParameterMap().entrySet()) if(!allowed.contains(e.getKey()) || e.getValue().length!=1 || e.getValue()[0].isEmpty()) throw PostCommentService.invalid("INVALID_PARAMETER");
    }
    private Map<String,Object> body(HttpServletRequest req,int limit,boolean empty) {
        try {
            byte[] bytes=req.getInputStream().readNBytes(limit+1);
            if(bytes.length>limit) throw PostCommentService.invalid("INVALID_PARAMETER");
            if(empty && bytes.length==0) return Map.of();
            Map<String,Object> result=mapper.readValue(bytes,new com.fasterxml.jackson.core.type.TypeReference<Map<String,Object>>(){});
            if(result==null || (empty && !result.isEmpty())) throw PostCommentService.invalid("INVALID_PARAMETER");
            return result;
        } catch(java.io.IOException ex) { throw PostCommentService.invalid("INVALID_PARAMETER"); }
    }
    @GetMapping({"/api/public/posts/{id}/comments","/api/member/posts/{id}/comments"})
    public ResponseEntity<PostCommentService.Page> list(@PathVariable String id,HttpServletRequest req,Authentication auth) {
        query(req,Set.of("size","cursor"));
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(service.list(id(id),viewer(req,auth),req.getParameter("cursor"),req.getParameter("size")));
    }
    @PostMapping("/api/member/posts/{id}/comments")
    public ResponseEntity<PostCommentService.CommentDto> create(@PathVariable String id,HttpServletRequest req,Authentication auth) {
        query(req,Set.of());
        return ResponseEntity.status(201).cacheControl(CacheControl.noStore()).body(service.create(id(id),PostQuerySupport.requireMemberId(auth),body(req,8192,false)));
    }
    @PatchMapping("/api/member/comments/{id}")
    public ResponseEntity<PostCommentService.CommentDto> edit(@PathVariable String id,HttpServletRequest req,Authentication auth) {
        query(req,Set.of());
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(service.mutate(id(id),PostQuerySupport.requireMemberId(auth),body(req,8192,false),false));
    }
    @DeleteMapping("/api/member/comments/{id}")
    public ResponseEntity<Void> delete(@PathVariable String id,HttpServletRequest req,Authentication auth) {
        query(req,Set.of()); service.mutate(id(id),PostQuerySupport.requireMemberId(auth),null,true);
        return ResponseEntity.noContent().cacheControl(CacheControl.noStore()).build();
    }
    @PostMapping("/api/member/posts/{id}/typing")
    public ResponseEntity<Void> typing(@PathVariable String id,HttpServletRequest req,Authentication auth) {
        query(req,Set.of()); body(req,64,true); service.heartbeat(id(id),PostQuerySupport.requireMemberId(auth));
        return ResponseEntity.noContent().cacheControl(CacheControl.noStore()).build();
    }
    @GetMapping({"/api/public/posts/{id}/comments/changes","/api/member/posts/{id}/comments/changes"})
    public ResponseEntity<PostCommentService.Changes> changes(@PathVariable String id,HttpServletRequest req,Authentication auth) {
        query(req,Set.of("since")); Long viewer=viewer(req,auth);
        var poll=service.changes(id(id),viewer,req.getParameter("since"),viewer==null?0:viewer,true);
        boolean match=Arrays.stream(Optional.ofNullable(req.getHeader("If-None-Match")).orElse("").split(",")).map(String::trim).anyMatch(v->v.equals("*") || v.equals(poll.etag()) || ("W/"+v).equals(poll.etag()));
        return ResponseEntity.status(match?304:200).cacheControl(CacheControl.noStore()).eTag(poll.etag()).body(match?null:poll.body());
    }
}
