package com.whattocook.admin;

import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.http.HttpHeaders;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** Endpoint kiểm tra phiên & CSRF tối giản cho khu vực quản trị PO (T13). */
@RestController
@RequestMapping("/api/admin")
@ConditionalOnWebApplication(type = ConditionalOnWebApplication.Type.SERVLET)
public class AdminPingController {

    public record PingResponse(boolean ok) {}

    @GetMapping("/ping")
    public ResponseEntity<PingResponse> getPing() {
        return ResponseEntity.ok()
                .header(HttpHeaders.CACHE_CONTROL, "no-store")
                .body(new PingResponse(true));
    }

    @PostMapping("/ping")
    public ResponseEntity<PingResponse> postPing() {
        return ResponseEntity.ok()
                .header(HttpHeaders.CACHE_CONTROL, "no-store")
                .body(new PingResponse(true));
    }
}
