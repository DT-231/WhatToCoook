package com.whattocook.post;

/** DTO allowlist cho video trong bài đăng (T34); không chứa mã nhúng hay embed URL từ client. */
public record PostVideoDto(
        String provider,
        String videoId,
        String sourceUrl,
        boolean embeddable) {}
