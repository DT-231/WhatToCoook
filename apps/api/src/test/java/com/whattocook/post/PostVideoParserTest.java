package com.whattocook.post;

import static org.assertj.core.api.Assertions.assertThat;

import com.whattocook.common.ApiExceptionHandler.FieldError;
import com.whattocook.post.PostVideoParser.ParsedVideo;
import java.util.ArrayList;
import java.util.List;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;

class PostVideoParserTest {

    static Stream<Arguments> validVideoUrls() {
        return Stream.of(
                // YouTube standard watch
                Arguments.of(
                        "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
                        PostVideoProvider.YOUTUBE,
                        "dQw4w9WgXcQ",
                        "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
                        true),
                Arguments.of(
                        "https://youtube.com/watch?v=aB_12-XYz90",
                        PostVideoProvider.YOUTUBE,
                        "aB_12-XYz90",
                        "https://www.youtube.com/watch?v=aB_12-XYz90",
                        true),
                Arguments.of(
                        "https://m.youtube.com/watch?v=0123456789A",
                        PostVideoProvider.YOUTUBE,
                        "0123456789A",
                        "https://www.youtube.com/watch?v=0123456789A",
                        true),
                Arguments.of(
                        "HTTPS://WWW.YOUTUBE.COM/watch?v=dQw4w9WgXcQ&t=42s&si=abc_123",
                        PostVideoProvider.YOUTUBE,
                        "dQw4w9WgXcQ",
                        "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
                        true),
                Arguments.of(
                        "https://www.youtube.com:443/watch?feature=share&v=dQw4w9WgXcQ#t=10",
                        PostVideoProvider.YOUTUBE,
                        "dQw4w9WgXcQ",
                        "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
                        true),
                // YouTube shorts / embed / youtu.be
                Arguments.of(
                        "https://www.youtube.com/shorts/aB_12-XYz90",
                        PostVideoProvider.YOUTUBE,
                        "aB_12-XYz90",
                        "https://www.youtube.com/watch?v=aB_12-XYz90",
                        true),
                Arguments.of(
                        "https://m.youtube.com/shorts/aB_12-XYz90/",
                        PostVideoProvider.YOUTUBE,
                        "aB_12-XYz90",
                        "https://www.youtube.com/watch?v=aB_12-XYz90",
                        true),
                Arguments.of(
                        "https://www.youtube.com/embed/aB_12-XYz90",
                        PostVideoProvider.YOUTUBE,
                        "aB_12-XYz90",
                        "https://www.youtube.com/watch?v=aB_12-XYz90",
                        true),
                Arguments.of(
                        "https://youtu.be/dQw4w9WgXcQ",
                        PostVideoProvider.YOUTUBE,
                        "dQw4w9WgXcQ",
                        "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
                        true),
                Arguments.of(
                        "https://youtu.be/dQw4w9WgXcQ?si=shareToken-1_2",
                        PostVideoProvider.YOUTUBE,
                        "dQw4w9WgXcQ",
                        "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
                        true),
                // TikTok standard
                Arguments.of(
                        "https://www.tiktok.com/@chef.linh_99/video/7123456789012345678",
                        PostVideoProvider.TIKTOK,
                        "7123456789012345678",
                        "https://www.tiktok.com/@chef.linh_99/video/7123456789012345678",
                        true),
                Arguments.of(
                        "https://tiktok.com/@chef/video/1",
                        PostVideoProvider.TIKTOK,
                        "1",
                        "https://www.tiktok.com/@chef/video/1",
                        true),
                Arguments.of(
                        "https://www.tiktok.com/@chef_vn/video/1234567890123456789012345/?is_from_webapp=1&sender_device=pc",
                        PostVideoProvider.TIKTOK,
                        "1234567890123456789012345",
                        "https://www.tiktok.com/@chef_vn/video/1234567890123456789012345",
                        true),
                // TikTok short link: lưu nguồn, không nhúng, không gọi mạng
                Arguments.of(
                        "https://vm.tiktok.com/ZM8abcdef/",
                        PostVideoProvider.TIKTOK,
                        null,
                        "https://vm.tiktok.com/ZM8abcdef",
                        false),
                Arguments.of(
                        "https://vm.tiktok.com/ZMj_1234-ab",
                        PostVideoProvider.TIKTOK,
                        null,
                        "https://vm.tiktok.com/ZMj_1234-ab",
                        false));
    }

    static Stream<Arguments> invalidOrAttackVideoUrls() {
        return Stream.of(
                // 1-4: Null / empty / whitespace
                Arguments.of("null", null),
                Arguments.of("empty", ""),
                Arguments.of("spaces-only", "   "),
                Arguments.of("leading-space", " https://www.youtube.com/watch?v=dQw4w9WgXcQ"),
                Arguments.of("trailing-space", "https://www.youtube.com/watch?v=dQw4w9WgXcQ "),
                Arguments.of("internal-space", "https://www.youtube.com/watch?v=dQw4w9 WgXcQ"),
                // 7-13: Control / invisible characters
                Arguments.of("tab", "https://www.youtube.com/watch?v=dQw4w9WgXcQ\t"),
                Arguments.of("newline", "https://www.youtube.com/watch?v=dQw4w9WgXcQ\n"),
                Arguments.of("crlf", "https://www.youtube.com/watch?v=dQw4w9WgXcQ\r\n"),
                Arguments.of("nul-byte", "https://www.youtube.com/watch?v=dQw4w9WgXcQ\u0000"),
                Arguments.of("del-char", "https://www.youtube.com/watch?v=dQw4w9WgXcQ\u007F"),
                Arguments.of("nbsp", "https://www.youtube.com/watch?v=dQw4w9WgXcQ\u00A0"),
                Arguments.of("line-separator", "https://www.youtube.com/watch?v=dQw4w9WgXcQ\u2028"),
                // 14-21: Non-HTTPS / dangerous schemes / opaque
                Arguments.of("http-youtube", "http://www.youtube.com/watch?v=dQw4w9WgXcQ"),
                Arguments.of("http-youtu-be", "http://youtu.be/dQw4w9WgXcQ"),
                Arguments.of("http-tiktok", "http://www.tiktok.com/@chef/video/123456"),
                Arguments.of("http-vm-tiktok", "http://vm.tiktok.com/ZM8abcdef"),
                Arguments.of("javascript-scheme", "javascript:alert(1)"),
                Arguments.of("data-scheme", "data:text/html,<script>alert(1)</script>"),
                Arguments.of("ftp-scheme", "ftp://www.youtube.com/watch?v=dQw4w9WgXcQ"),
                Arguments.of("protocol-relative", "//www.youtube.com/watch?v=dQw4w9WgXcQ"),
                // 22-33: Host spoofing & non-allowlisted hosts
                Arguments.of("suffix-spoof-yt", "https://youtube.com.evil.com/watch?v=dQw4w9WgXcQ"),
                Arguments.of("prefix-spoof-yt", "https://evilyoutube.com/watch?v=dQw4w9WgXcQ"),
                Arguments.of("suffix-spoof-tt", "https://tiktok.com.attacker.org/@a/video/123"),
                Arguments.of("prefix-spoof-tt", "https://eviltiktok.com/@a/video/123"),
                Arguments.of("suffix-spoof-youtu-be", "https://youtu.be.evil.com/dQw4w9WgXcQ"),
                Arguments.of("subdomain-music-yt", "https://music.youtube.com/watch?v=dQw4w9WgXcQ"),
                Arguments.of("subdomain-studio-yt", "https://studio.youtube.com/watch?v=dQw4w9WgXcQ"),
                Arguments.of("subdomain-nocookie-input", "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ"),
                Arguments.of("subdomain-vt-tiktok", "https://vt.tiktok.com/ZM8abcdef"),
                Arguments.of("subdomain-m-tiktok", "https://m.tiktok.com/@chef/video/123456"),
                Arguments.of("trailing-dot-host", "https://www.youtube.com./watch?v=dQw4w9WgXcQ"),
                Arguments.of("localhost", "https://localhost/watch?v=dQw4w9WgXcQ"),
                // 34-37: Userinfo tricks
                Arguments.of("userinfo-simple", "https://user@www.youtube.com/watch?v=dQw4w9WgXcQ"),
                Arguments.of("userinfo-pass", "https://user:pass@youtube.com/watch?v=dQw4w9WgXcQ"),
                Arguments.of("userinfo-at-evil", "https://youtube.com@evil.com/watch?v=dQw4w9WgXcQ"),
                Arguments.of("fragment-at-spoof", "https://evil.com#@youtube.com/watch?v=dQw4w9WgXcQ"),
                // 38-42: Non-443 or malformed ports
                Arguments.of("port-80", "https://www.youtube.com:80/watch?v=dQw4w9WgXcQ"),
                Arguments.of("port-8443", "https://www.youtube.com:8443/watch?v=dQw4w9WgXcQ"),
                Arguments.of("port-0", "https://www.youtube.com:0/watch?v=dQw4w9WgXcQ"),
                Arguments.of("port-empty", "https://www.youtube.com:/watch?v=dQw4w9WgXcQ"),
                Arguments.of("port-non-numeric", "https://www.youtube.com:443a/watch?v=dQw4w9WgXcQ"),
                // 43-47: Backslash, IDN, homograph, punycode, non-ASCII
                Arguments.of("backslash-authority", "https://evil.com\\@youtube.com/watch?v=dQw4w9WgXcQ"),
                Arguments.of("backslash-path", "https://www.youtube.com\\watch?v=dQw4w9WgXcQ"),
                Arguments.of("cyrillic-homograph", "https://y\u043Eutube.com/watch?v=dQw4w9WgXcQ"),
                Arguments.of("punycode-host", "https://xn--youtube-00a.com/watch?v=dQw4w9WgXcQ"),
                Arguments.of("non-ascii-query", "https://www.youtube.com/watch?v=dQw4w9WgXcQ&note=phở"),
                // 48-49: Over max length (> 500)
                Arguments.of("length-501", "https://www.youtube.com/watch?v=dQw4w9WgXcQ&pad=" + "a".repeat(453)),
                Arguments.of("length-1000", "https://www.youtube.com/watch?v=dQw4w9WgXcQ&pad=" + "a".repeat(952)),
                // 50-54: Percent encoding & path traversal
                Arguments.of("percent-host", "https://www.%79outube.com/watch?v=dQw4w9WgXcQ"),
                Arguments.of("percent-path", "https://www.youtube.com/shorts/%64Qw4w9WgXcQ"),
                Arguments.of("double-slash-path", "https://www.youtube.com//watch?v=dQw4w9WgXcQ"),
                Arguments.of("dotdot-path", "https://www.youtube.com/shorts/../watch?v=dQw4w9WgXcQ"),
                Arguments.of("tiktok-dotdot-user", "https://www.tiktok.com/@a..b/video/123456"),
                // 55-64: Wrong ID lengths / missing / invalid characters
                Arguments.of("yt-id-10-chars", "https://www.youtube.com/watch?v=dQw4w9WgXc"),
                Arguments.of("yt-id-12-chars", "https://www.youtube.com/watch?v=dQw4w9WgXcQQ"),
                Arguments.of("yt-id-bad-char", "https://www.youtube.com/watch?v=dQw4w9WgXc$"),
                Arguments.of("yt-watch-missing-v", "https://www.youtube.com/watch?list=PL123"),
                Arguments.of("yt-watch-empty-v", "https://www.youtube.com/watch?v="),
                Arguments.of("yt-watch-duplicate-v", "https://www.youtube.com/watch?v=dQw4w9WgXcQ&v=aB_12-XYz90"),
                Arguments.of("youtu-be-root", "https://youtu.be/"),
                Arguments.of("youtu-be-nested", "https://youtu.be/a/dQw4w9WgXcQ"),
                Arguments.of("yt-playlist-path", "https://www.youtube.com/playlist?list=PL123"),
                Arguments.of("yt-redirect-path", "https://www.youtube.com/redirect?q=https://evil.com"),
                // 65-71: TikTok invalid paths & IDs
                Arguments.of("tt-profile-only", "https://www.tiktok.com/@chef"),
                Arguments.of("tt-no-at-user", "https://www.tiktok.com/chef/video/123456"),
                Arguments.of("tt-photo-path", "https://www.tiktok.com/@chef/photo/123456"),
                Arguments.of("tt-id-letters", "https://www.tiktok.com/@chef/video/123abc"),
                Arguments.of("tt-id-26-digits", "https://www.tiktok.com/@chef/video/" + "1".repeat(26)),
                Arguments.of("vm-tt-root", "https://vm.tiktok.com/"),
                Arguments.of("vm-tt-nested", "https://vm.tiktok.com/ZM8abcdef/extra"),
                // 72-78: Suspicious query / fragment / raw HTML
                Arguments.of("query-xss", "https://www.youtube.com/watch?v=dQw4w9WgXcQ&x=<script>"),
                Arguments.of("query-pct-xss", "https://www.youtube.com/watch?v=dQw4w9WgXcQ&x=%3Cscript%3E"),
                Arguments.of("query-js-value", "https://www.youtube.com/watch?v=dQw4w9WgXcQ&next=javascript:alert(1)"),
                Arguments.of("query-empty-amp", "https://www.youtube.com/watch?v=dQw4w9WgXcQ&&"),
                Arguments.of("fragment-xss", "https://www.youtube.com/watch?v=dQw4w9WgXcQ#<script>alert(1)</script>"),
                Arguments.of("fragment-js", "https://www.youtube.com/watch?v=dQw4w9WgXcQ#javascript:alert(1)"),
                Arguments.of("raw-iframe-html", "<iframe src=\"https://www.youtube.com/embed/dQw4w9WgXcQ\"></iframe>"));
    }

    @ParameterizedTest(name = "valid [{index}]: {0}")
    @MethodSource("validVideoUrls")
    void parsesValidYoutubeAndTiktokUrlsAndBuildsSystemEmbedUrls(
            String rawUrl,
            PostVideoProvider expectedProvider,
            String expectedVideoId,
            String expectedSourceUrl,
            boolean expectedEmbeddable) {
        List<FieldError> errors = new ArrayList<>();
        ParsedVideo parsed = PostVideoParser.parseAndValidate(rawUrl, errors);

        assertThat(errors).isEmpty();
        assertThat(parsed).isNotNull();
        assertThat(parsed.provider()).isEqualTo(expectedProvider);
        assertThat(parsed.videoId()).isEqualTo(expectedVideoId);
        assertThat(parsed.sourceUrl()).isEqualTo(expectedSourceUrl);
        assertThat(parsed.embeddable()).isEqualTo(expectedEmbeddable);

        String embedUrl = PostVideoParser.buildEmbedUrl(parsed.provider(), parsed.videoId());
        if (!expectedEmbeddable) {
            assertThat(embedUrl).isNull();
        } else if (expectedProvider == PostVideoProvider.YOUTUBE) {
            assertThat(embedUrl).isEqualTo("https://www.youtube-nocookie.com/embed/" + expectedVideoId);
        } else {
            assertThat(embedUrl).isEqualTo("https://www.tiktok.com/embed/v2/" + expectedVideoId);
        }
    }

    @ParameterizedTest(name = "reject [{index}] ({0})")
    @MethodSource("invalidOrAttackVideoUrls")
    void rejectsInvalidAndAttackUrlsWithVideoUrlFieldError(String label, String rawUrl) {
        List<FieldError> errors = new ArrayList<>();
        ParsedVideo parsed = PostVideoParser.parseAndValidate(rawUrl, errors);

        assertThat(parsed).as(label).isNull();
        assertThat(errors).as(label).hasSize(1);
        assertThat(errors.get(0).field()).isEqualTo("video.url");
    }

    @Test
    void enforcesMaxLengthBoundaryAt500AndBlocksInvalidEmbedIdConstruction() {
        // 500 chars exact -> accepted
        String base = "https://www.youtube.com/watch?v=dQw4w9WgXcQ&pad=";
        String exact500 = base + "a".repeat(500 - base.length());
        assertThat(exact500).hasSize(500);
        List<FieldError> okErrors = new ArrayList<>();
        ParsedVideo parsed = PostVideoParser.parseAndValidate(exact500, okErrors);
        assertThat(okErrors).isEmpty();
        assertThat(parsed).isNotNull();
        assertThat(parsed.sourceUrl()).isEqualTo("https://www.youtube.com/watch?v=dQw4w9WgXcQ");

        // buildEmbedUrl refuses tampered IDs
        assertThat(PostVideoParser.buildEmbedUrl(PostVideoProvider.YOUTUBE, "../evil")).isNull();
        assertThat(PostVideoParser.buildEmbedUrl(PostVideoProvider.TIKTOK, "abc")).isNull();
        assertThat(PostVideoParser.buildEmbedUrl(PostVideoProvider.TIKTOK, null)).isNull();
    }
}
