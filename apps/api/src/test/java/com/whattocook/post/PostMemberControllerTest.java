package com.whattocook.post;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.whattocook.member.MemberPrincipal;
import com.whattocook.post.PostMemberController.MemberPostDto;
import jakarta.servlet.ReadListener;
import jakarta.servlet.ServletInputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.security.authentication.TestingAuthenticationToken;
import org.springframework.web.ErrorResponseException;

class PostMemberControllerTest {

    @Test
    void enforcesConfiguredBodyLimitOnUnknownContentLengthWithoutReadingWholeStream() {
        PostService postService = mock(PostService.class);
        PostMemberController controller = new PostMemberController(postService, new ObjectMapper(), 128);
        TestingAuthenticationToken auth = new TestingAuthenticationToken(new MemberPrincipal(1L, 0L), null);

        // 1. Vượt trần khi Content-Length = -1 (chunked): dừng đọc ngay ở max + 1 bytes, không đọc hết 10 MB
        AtomicInteger bytesRead = new AtomicInteger();
        MockHttpServletRequest oversizedChunked = unknownLengthStreamRequest(10 * 1024 * 1024, bytesRead);

        assertThatThrownBy(() -> controller.createPost(oversizedChunked, auth))
                .isInstanceOf(ErrorResponseException.class)
                .satisfies(ex -> {
                    ErrorResponseException err = (ErrorResponseException) ex;
                    assertThat(err.getStatusCode()).isEqualTo(HttpStatus.PAYLOAD_TOO_LARGE);
                    assertThat(err.getBody().getProperties()).containsEntry("code", "PAYLOAD_TOO_LARGE");
                });
        assertThat(bytesRead.get()).isLessThanOrEqualTo(129 + 8192);
        verifyNoInteractions(postService);

        // 2. Đúng trần 128 bytes -> hợp lệ và gọi service
        String baseJson = "{\"body\":\"ok\",\"visibility\":\"public\"}";
        byte[] exact128 = (baseJson + " ".repeat(128 - baseJson.length())).getBytes(StandardCharsets.UTF_8);
        MockHttpServletRequest exactReq = new MockHttpServletRequest("POST", "/api/member/posts");
        exactReq.setContent(exact128);

        MemberPostDto dto = new MemberPostDto(
                10L, true, 1L, "Chef", "ok", "public", "published", null, null, null, 0L, Instant.now(), Instant.now(), 0L);
        when(postService.createPost(eq(1L), any())).thenReturn(dto);

        var response = controller.createPost(exactReq, auth);
        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.CREATED);
    }

    private static MockHttpServletRequest unknownLengthStreamRequest(int totalBytes, AtomicInteger bytesRead) {
        return new MockHttpServletRequest("POST", "/api/member/posts") {
            @Override
            public long getContentLengthLong() {
                return -1L;
            }

            @Override
            public int getContentLength() {
                return -1;
            }

            @Override
            public ServletInputStream getInputStream() {
                return new ServletInputStream() {
                    private int remaining = totalBytes;

                    @Override
                    public boolean isFinished() {
                        return remaining <= 0;
                    }

                    @Override
                    public boolean isReady() {
                        return true;
                    }

                    @Override
                    public void setReadListener(ReadListener readListener) {}

                    @Override
                    public int read() {
                        if (remaining <= 0) {
                            return -1;
                        }
                        remaining--;
                        bytesRead.incrementAndGet();
                        return 'a';
                    }

                    @Override
                    public int read(byte[] b, int off, int len) throws IOException {
                        if (remaining <= 0) {
                            return -1;
                        }
                        int n = Math.min(len, remaining);
                        for (int i = 0; i < n; i++) {
                            b[off + i] = 'a';
                        }
                        remaining -= n;
                        bytesRead.addAndGet(n);
                        return n;
                    }
                };
            }
        };
    }
}
