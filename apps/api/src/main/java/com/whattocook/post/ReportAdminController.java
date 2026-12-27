package com.whattocook.post;

import com.fasterxml.jackson.databind.*;
import jakarta.servlet.http.HttpServletRequest;
import java.util.*;
import org.springframework.http.*;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;

@RestController
public class ReportAdminController {
    private final ReportAdminService service;
    private final ObjectMapper mapper;
    public ReportAdminController(ReportAdminService service,ObjectMapper mapper) {
        this.service=service; this.mapper=mapper.copy().enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
            .enable(com.fasterxml.jackson.core.JsonParser.Feature.STRICT_DUPLICATE_DETECTION);
    }
    private long id(String raw) { Long id=PostQuerySupport.parsePositiveLongOrNull(raw); if(id==null) throw PostMemberController.postNotFound(); return id; }
    private void query(HttpServletRequest req,Set<String> allowed) {
        PostQuerySupport.validateQuery(req,allowed);
    }
    private Map<String,Object> body(HttpServletRequest req) {
        query(req,Set.of());
        try {
            byte[] bytes=req.getInputStream().readNBytes(2049);
            if(bytes.length>2048) throw ContentReportService.problem(HttpStatus.PAYLOAD_TOO_LARGE,"PAYLOAD_TOO_LARGE");
            return mapper.readValue(bytes,new com.fasterxml.jackson.core.type.TypeReference<Map<String,Object>>(){});
        } catch(java.io.IOException ex) { throw PostCommentService.invalid("INVALID_PARAMETER"); }
    }
    @GetMapping("/api/admin/reports")
    public ResponseEntity<ReportAdminService.Page> list(HttpServletRequest req) {
        query(req,Set.of("status","type","cursor","size"));
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(service.list(req.getParameter("status"),req.getParameter("type"),req.getParameter("cursor"),req.getParameter("size")));
    }
    @GetMapping("/api/admin/reports/{id}")
    public ResponseEntity<ReportAdminService.Detail> detail(@PathVariable String id,HttpServletRequest req) {
        query(req,Set.of()); return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(service.detail(id(id)));
    }
    @PostMapping("/api/admin/reports/{id}/decision")
    public ResponseEntity<Void> decide(@PathVariable String id,HttpServletRequest req,Authentication auth) {
        service.decide(id(id),auth.getName(),body(req)); return ResponseEntity.ok().cacheControl(CacheControl.noStore()).build();
    }
    @PostMapping({"/api/admin/posts/{id}/unhide","/api/admin/comments/{id}/unhide"})
    public ResponseEntity<Void> unhide(@PathVariable String id,HttpServletRequest req,Authentication auth) {
        service.unhide(id(id),req.getRequestURI().startsWith("/api/admin/comments/"),auth.getName(),body(req));
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).build();
    }
}
