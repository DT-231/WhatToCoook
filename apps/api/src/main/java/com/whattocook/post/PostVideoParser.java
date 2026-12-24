package com.whattocook.post;

import static com.whattocook.common.validation.ValidationResult.INVALID_PARAMETER;
import static com.whattocook.common.validation.ValidationResult.REQUIRED;
import static com.whattocook.common.validation.ValidationResult.TOO_LONG;

import com.whattocook.common.ApiExceptionHandler.FieldError;
import java.net.MalformedURLException;
import java.net.URI;
import java.net.URISyntaxException;
import java.net.URL;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * Phân tích & chuẩn hóa URL video YouTube/TikTok thuần (T34, BR-15):
 * - Phân tích bằng {@link URI} + {@link URL} theo thành phần (tuyệt đối không dùng regex lọc HTML/tag).
 * - Allowlist host chặt, chỉ HTTPS cổng mặc định/443, không userinfo, không IDN/punycode, không gọi mạng.
 * - {@code vm.tiktok.com} được giữ như link nguồn không nhúng ({@code embeddable = false}).
 */
public final class PostVideoParser {

    public static final int MAX_URL_LENGTH = 500;
    public static final String VIDEO_URL_FIELD = "video.url";

    private static final Set<String> YOUTUBE_STANDARD_HOSTS =
            Set.of("youtube.com", "www.youtube.com", "m.youtube.com");
    private static final String YOUTU_BE_HOST = "youtu.be";
    private static final Set<String> TIKTOK_STANDARD_HOSTS =
            Set.of("tiktok.com", "www.tiktok.com");
    private static final String TIKTOK_SHORT_HOST = "vm.tiktok.com";

    // Các regex sau chỉ kiểm toàn chuỗi ngắn đã giới hạn độ dài (ID, username, query key/value, fragment);
    // không dùng để lọc/thay thế HTML hay khớp host/URL.
    private static final Pattern YOUTUBE_ID_PATTERN = Pattern.compile("^[A-Za-z0-9_-]{11}$");
    private static final Pattern TIKTOK_ID_PATTERN = Pattern.compile("^[0-9]{1,25}$");
    private static final Pattern TIKTOK_USER_PATTERN = Pattern.compile("^@[A-Za-z0-9_.]{1,64}$");
    private static final Pattern TIKTOK_SHORT_CODE_PATTERN = Pattern.compile("^[A-Za-z0-9_-]{4,32}$");
    private static final Pattern QUERY_KEY_PATTERN = Pattern.compile("^[A-Za-z0-9_-]{1,64}$");
    private static final Pattern QUERY_VALUE_PATTERN = Pattern.compile("^[A-Za-z0-9_.~-]{0,500}$");
    private static final Pattern FRAGMENT_PATTERN = Pattern.compile("^[A-Za-z0-9_=&.-]{0,128}$");

    public record ParsedVideo(
            PostVideoProvider provider,
            String videoId,
            String sourceUrl,
            boolean embeddable) {}

    private PostVideoParser() {}

    public static ParsedVideo parseAndValidate(String rawUrl, List<FieldError> errors) {
        if (rawUrl == null || rawUrl.isEmpty()) {
            errors.add(new FieldError(VIDEO_URL_FIELD, REQUIRED, "Vui lòng nhập link video"));
            return null;
        }
        if (hasUnsafeCharsOrWhitespace(rawUrl)) {
            errors.add(invalidVideoUrlError());
            return null;
        }
        if (rawUrl.codePointCount(0, rawUrl.length()) > MAX_URL_LENGTH) {
            errors.add(new FieldError(
                    VIDEO_URL_FIELD,
                    TOO_LONG,
                    "Link video không được vượt quá " + MAX_URL_LENGTH + " ký tự"));
            return null;
        }

        URI uri;
        URL url;
        try {
            uri = new URI(rawUrl);
            if (uri.isOpaque()) {
                errors.add(invalidVideoUrlError());
                return null;
            }
            url = uri.toURL();
        } catch (URISyntaxException | MalformedURLException | IllegalArgumentException ex) {
            errors.add(invalidVideoUrlError());
            return null;
        }

        String scheme = uri.getScheme();
        if (scheme == null || !"https".equalsIgnoreCase(scheme) || !"https".equalsIgnoreCase(url.getProtocol())) {
            errors.add(invalidVideoUrlError());
            return null;
        }

        String rawHost = uri.getHost();
        String urlHost = url.getHost();
        if (rawHost == null || rawHost.isEmpty() || urlHost == null || !rawHost.equalsIgnoreCase(urlHost)) {
            errors.add(invalidVideoUrlError());
            return null;
        }

        String host = rawHost.toLowerCase(Locale.ROOT);
        if (host.contains("xn--")) {
            errors.add(invalidVideoUrlError());
            return null;
        }

        int port = uri.getPort();
        if (port != -1 && port != 443) {
            errors.add(invalidVideoUrlError());
            return null;
        }
        if (uri.getRawUserInfo() != null || url.getUserInfo() != null) {
            errors.add(invalidVideoUrlError());
            return null;
        }

        String rawAuthority = uri.getRawAuthority();
        if (rawAuthority == null
                || (!rawAuthority.equalsIgnoreCase(host) && !rawAuthority.equalsIgnoreCase(host + ":443"))) {
            errors.add(invalidVideoUrlError());
            return null;
        }

        String rawFragment = uri.getRawFragment();
        if (rawFragment != null && !FRAGMENT_PATTERN.matcher(rawFragment).matches()) {
            errors.add(invalidVideoUrlError());
            return null;
        }

        String rawPath = uri.getRawPath();
        if (rawPath == null || !rawPath.startsWith("/") || rawPath.contains("%") || rawPath.contains("//")) {
            errors.add(invalidVideoUrlError());
            return null;
        }

        String rawQuery = uri.getRawQuery();
        if (rawQuery != null && !isSafeQuery(rawQuery)) {
            errors.add(invalidVideoUrlError());
            return null;
        }

        List<String> segments = splitPathSegments(rawPath);
        if (segments == null) {
            errors.add(invalidVideoUrlError());
            return null;
        }

        if (YOUTUBE_STANDARD_HOSTS.contains(host)) {
            return parseYoutubeStandard(segments, rawQuery, errors);
        }
        if (YOUTU_BE_HOST.equals(host)) {
            return parseYoutubeShort(segments, errors);
        }
        if (TIKTOK_STANDARD_HOSTS.contains(host)) {
            return parseTiktokStandard(segments, errors);
        }
        if (TIKTOK_SHORT_HOST.equals(host)) {
            return parseTiktokShort(segments, errors);
        }

        errors.add(invalidVideoUrlError());
        return null;
    }

    public static String buildEmbedUrl(PostVideoProvider provider, String videoId) {
        if (provider == null || videoId == null) {
            return null;
        }
        return switch (provider) {
            case YOUTUBE -> YOUTUBE_ID_PATTERN.matcher(videoId).matches()
                    ? "https://www.youtube-nocookie.com/embed/" + videoId
                    : null;
            case TIKTOK -> TIKTOK_ID_PATTERN.matcher(videoId).matches()
                    ? "https://www.tiktok.com/embed/v2/" + videoId
                    : null;
        };
    }

    public static boolean isEmbeddable(PostVideoProvider provider, String videoId) {
        return buildEmbedUrl(provider, videoId) != null;
    }

    private static ParsedVideo parseYoutubeStandard(
            List<String> segments, String rawQuery, List<FieldError> errors) {
        if (segments.size() == 1 && "watch".equals(segments.get(0))) {
            String videoId = extractSingleQueryParam(rawQuery, "v");
            if (videoId == null || !YOUTUBE_ID_PATTERN.matcher(videoId).matches()) {
                errors.add(invalidVideoUrlError());
                return null;
            }
            return new ParsedVideo(
                    PostVideoProvider.YOUTUBE,
                    videoId,
                    "https://www.youtube.com/watch?v=" + videoId,
                    true);
        }
        if (segments.size() == 2 && ("shorts".equals(segments.get(0)) || "embed".equals(segments.get(0)))) {
            String videoId = segments.get(1);
            if (!YOUTUBE_ID_PATTERN.matcher(videoId).matches()) {
                errors.add(invalidVideoUrlError());
                return null;
            }
            return new ParsedVideo(
                    PostVideoProvider.YOUTUBE,
                    videoId,
                    "https://www.youtube.com/watch?v=" + videoId,
                    true);
        }
        errors.add(invalidVideoUrlError());
        return null;
    }

    private static ParsedVideo parseYoutubeShort(List<String> segments, List<FieldError> errors) {
        if (segments.size() != 1 || !YOUTUBE_ID_PATTERN.matcher(segments.get(0)).matches()) {
            errors.add(invalidVideoUrlError());
            return null;
        }
        String videoId = segments.get(0);
        return new ParsedVideo(
                PostVideoProvider.YOUTUBE,
                videoId,
                "https://www.youtube.com/watch?v=" + videoId,
                true);
    }

    private static ParsedVideo parseTiktokStandard(List<String> segments, List<FieldError> errors) {
        if (segments.size() != 3 || !"video".equals(segments.get(1))) {
            errors.add(invalidVideoUrlError());
            return null;
        }
        String username = segments.get(0);
        String videoId = segments.get(2);
        if (username.contains("..")
                || !TIKTOK_USER_PATTERN.matcher(username).matches()
                || !TIKTOK_ID_PATTERN.matcher(videoId).matches()) {
            errors.add(invalidVideoUrlError());
            return null;
        }
        return new ParsedVideo(
                PostVideoProvider.TIKTOK,
                videoId,
                "https://www.tiktok.com/" + username + "/video/" + videoId,
                true);
    }

    private static ParsedVideo parseTiktokShort(List<String> segments, List<FieldError> errors) {
        if (segments.size() != 1 || !TIKTOK_SHORT_CODE_PATTERN.matcher(segments.get(0)).matches()) {
            errors.add(invalidVideoUrlError());
            return null;
        }
        String code = segments.get(0);
        return new ParsedVideo(
                PostVideoProvider.TIKTOK,
                null,
                "https://vm.tiktok.com/" + code,
                false);
    }

    private static boolean hasUnsafeCharsOrWhitespace(String raw) {
        for (int i = 0; i < raw.length(); ) {
            int cp = raw.codePointAt(i);
            // Chỉ chấp nhận ASCII in được ngoài khoảng trắng (0x21..0x7E) và từ chối '\\'.
            if (cp <= 0x20 || cp >= 0x7F || cp == '\\') {
                return true;
            }
            i += Character.charCount(cp);
        }
        return false;
    }

    private static boolean isSafeQuery(String rawQuery) {
        if (rawQuery.isEmpty()) {
            return false;
        }
        String[] pairs = rawQuery.split("&", -1);
        for (String pair : pairs) {
            if (pair.isEmpty()) {
                return false;
            }
            int eq = pair.indexOf('=');
            String key = eq < 0 ? pair : pair.substring(0, eq);
            String val = eq < 0 ? "" : pair.substring(eq + 1);
            if (!QUERY_KEY_PATTERN.matcher(key).matches() || !QUERY_VALUE_PATTERN.matcher(val).matches()) {
                return false;
            }
        }
        return true;
    }

    private static String extractSingleQueryParam(String rawQuery, String targetKey) {
        if (rawQuery == null || rawQuery.isEmpty()) {
            return null;
        }
        String found = null;
        for (String pair : rawQuery.split("&", -1)) {
            int eq = pair.indexOf('=');
            if (eq <= 0) {
                continue;
            }
            String key = pair.substring(0, eq);
            if (targetKey.equals(key)) {
                if (found != null) {
                    return null;
                }
                found = pair.substring(eq + 1);
            }
        }
        return found;
    }

    private static List<String> splitPathSegments(String rawPath) {
        String trimmed = rawPath.endsWith("/") && rawPath.length() > 1
                ? rawPath.substring(1, rawPath.length() - 1)
                : rawPath.substring(1);
        if (trimmed.isEmpty()) {
            return List.of();
        }
        String[] parts = trimmed.split("/", -1);
        List<String> segments = new ArrayList<>(parts.length);
        for (String part : parts) {
            if (part.isEmpty() || ".".equals(part) || "..".equals(part)) {
                return null;
            }
            segments.add(part);
        }
        return segments;
    }

    private static FieldError invalidVideoUrlError() {
        return new FieldError(
                VIDEO_URL_FIELD,
                INVALID_PARAMETER,
                "Chỉ hỗ trợ link video YouTube hoặc TikTok hợp lệ qua HTTPS");
    }
}
