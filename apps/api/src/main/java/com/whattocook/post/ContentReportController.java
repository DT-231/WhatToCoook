package com.whattocook.post;

import com.fasterxml.jackson.databind.*;
import jakarta.servlet.http.HttpServletRequest;
import java.util.*;
import org.springframework.http.*;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;

@RestController
public class ContentReportController {
    private final ContentReportService service;
    private final ObjectMapper mapper;
    public ContentReportController(ContentReportService service,ObjectMapper mapper) {
        this.service=service;
        this.mapper=mapper.copy().enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
            .enable(com.fasterxml.jackson.core.JsonParser.Feature.STRICT_DUPLICATE_DETECTION);
    }
    @PostMapping({"/api/member/posts/{id}/report","/api/member/comments/{id}/report"})
    public ResponseEntity<ContentReportService.Receipt> submit(@PathVariable String id,HttpServletRequest req,Authentication auth) {
        long member=PostQuerySupport.requireMemberId(auth);
        Long target=PostQuerySupport.parsePositiveLongOrNull(id);
        if(target==null) throw PostMemberController.postNotFound();
        PostQuerySupport.validateQuery(req,Set.of());
        Map<String,Object> body;
        try {
            byte[] bytes=req.getInputStream().readNBytes(2049);
            if(bytes.length>2048) throw ContentReportService.problem(HttpStatus.PAYLOAD_TOO_LARGE,"PAYLOAD_TOO_LARGE");
            body=mapper.readValue(bytes,new com.fasterxml.jackson.core.type.TypeReference<Map<String,Object>>(){});
        } catch(java.io.IOException ex) { throw PostCommentService.invalid("INVALID_PARAMETER"); }
        var result=service.submit(member,target,req.getRequestURI().startsWith("/api/member/comments/"),body);
        return ResponseEntity.status(result.created()?201:200).cacheControl(CacheControl.noStore()).body(result.receipt());
    }
}
