package com.whattocook.post;

import static com.whattocook.common.validation.ValidationResult.INVALID_PARAMETER;
import static com.whattocook.common.validation.ValidationResult.LIMIT_EXCEEDED;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;

import com.whattocook.common.ApiExceptionHandler.FieldError;
import com.whattocook.member.MemberFollowRepository;
import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.web.ErrorResponseException;

class PostFeedServiceTest {

    @Test
    void buildsExcerptAtExactCodePointBoundaryWithoutSplittingSurrogates() {
        assertThat(PostFeedService.buildExcerpt(null)).isNull();

        String exact280 = "a".repeat(280);
        assertThat(PostFeedService.buildExcerpt(exact280)).isEqualTo(exact280);

        // 279 ký tự ASCII + 1 emoji (2 UTF-16 chars, 1 code point) + 1 emoji nữa -> cắt đúng ở 280 code points
        String emoji = "\uD83C\uDF5C";
        String input = "a".repeat(279) + emoji + emoji + "tail";
        String excerpt = PostFeedService.buildExcerpt(input);

        assertThat(excerpt).isEqualTo("a".repeat(279) + emoji);
        assertThat(excerpt.codePointCount(0, excerpt.length())).isEqualTo(280);
        assertThat(Character.isHighSurrogate(excerpt.charAt(excerpt.length() - 1))).isFalse();

        // Ký tự HTML được giữ nguyên như văn bản thuần (không dùng regex lọc/thay thế HTML)
        String htmlText = "<script>alert('x')</script> & <b>Phở</b>";
        assertThat(PostFeedService.buildExcerpt(htmlText)).isEqualTo(htmlText);
    }

    @Test
    void rejectsInvalidSizeAndMalformedCursorWithFieldErrors() {
        PostFeedService service = new PostFeedService(
                mock(PostRepository.class),
                mock(MemberFollowRepository.class),
                new PostValidator(),
                mock(PostReactionService.class),
                20,
                50);

        assertThatThrownBy(() -> service.getPublicFeed(null, 51))
                .isInstanceOf(ErrorResponseException.class)
                .satisfies(ex -> {
                    ErrorResponseException err = (ErrorResponseException) ex;
                    assertThat(err.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
                    assertThat(err.getBody().getProperties()).containsEntry("code", "VALIDATION_FAILED");
                    @SuppressWarnings("unchecked")
                    var errors = (java.util.List<com.whattocook.common.ApiExceptionHandler.FieldError>)
                            err.getBody().getProperties().get("errors");
                    assertThat(errors).hasSize(1);
                    assertThat(errors.get(0).field()).isEqualTo("size");
                    assertThat(errors.get(0).code()).isEqualTo(LIMIT_EXCEEDED);
                });

        for (String badCursor : List.of("", "   ")) {
            assertThatThrownBy(() -> service.getPublicFeed(badCursor, null))
                    .isInstanceOf(ErrorResponseException.class)
                    .satisfies(ex -> {
                        ErrorResponseException err = (ErrorResponseException) ex;
                        assertThat(err.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
                        @SuppressWarnings("unchecked")
                        var errors = (java.util.List<FieldError>) err.getBody().getProperties().get("errors");
                        assertThat(errors).hasSize(1);
                        assertThat(errors.get(0).field()).isEqualTo("cursor");
                        assertThat(errors.get(0).code()).isEqualTo(INVALID_PARAMETER);
                    });
        }

        List<FieldError> omittedSizeErrors = new ArrayList<>();
        assertThat(PostQuerySupport.parseOptionalSize(null, omittedSizeErrors)).isNull();
        assertThat(omittedSizeErrors).isEmpty();

        List<FieldError> emptySizeErrors = new ArrayList<>();
        assertThat(PostQuerySupport.parseOptionalSize(new String[] {""}, emptySizeErrors)).isNull();
        assertThat(emptySizeErrors).extracting(FieldError::field).containsExactly("size");
        assertThat(emptySizeErrors).extracting(FieldError::code).containsExactly(INVALID_PARAMETER);

        List<FieldError> stringErrors = new ArrayList<>();
        assertThat(PostQuerySupport.parseSingleString(null, "cursor", stringErrors)).isNull();
        assertThat(PostQuerySupport.parseSingleString(new String[] {""}, "cursor", stringErrors)).isEmpty();
        assertThat(PostQuerySupport.parseSingleString(new String[] {null}, "cursor", stringErrors)).isEmpty();
        assertThat(stringErrors).isEmpty();
    }
}
