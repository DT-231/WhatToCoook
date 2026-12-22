package com.whattocook.member;

import com.whattocook.auth.SecurityProblemDetailWriter;
import com.whattocook.common.ApiExceptionHandler.FieldError;
import com.whattocook.member.MemberExceptions.CompromisedPasswordException;
import com.whattocook.member.MemberExceptions.InvalidOrExpiredLinkException;
import com.whattocook.member.MemberExceptions.MemberRateLimitException;
import com.whattocook.member.MemberExceptions.MemberServiceUnavailableException;
import com.whattocook.member.MemberExceptions.MemberUnauthorizedException;
import com.whattocook.member.MemberExceptions.MemberValidationException;
import com.whattocook.member.MemberExceptions.PasswordCheckUnavailableException;
import jakarta.servlet.http.HttpServletRequest;
import java.util.List;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ProblemDetail;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;

/** Xử lý lỗi RFC 9457 ProblemDetail riêng cho {@link MemberController} với header no-store và không lộ secret. */
@Order(Ordered.HIGHEST_PRECEDENCE)
@RestControllerAdvice(assignableTypes = MemberController.class)
public class MemberExceptionHandler {

    @ExceptionHandler(MemberValidationException.class)
    ResponseEntity<ProblemDetail> handleValidation(MemberValidationException ex, HttpServletRequest request) {
        ProblemDetail pd = SecurityProblemDetailWriter.create(
                request, HttpStatus.BAD_REQUEST, ex.code(), ex.getMessage());
        List<FieldError> errors = ex.violations().stream()
                .map(v -> new FieldError(v.field(), v.code(), v.message()))
                .toList();
        pd.setProperty("errors", errors);
        return problem(HttpStatus.BAD_REQUEST, pd, null);
    }

    @ExceptionHandler(MethodArgumentNotValidException.class)
    ResponseEntity<ProblemDetail> handleBeanValidation(
            MethodArgumentNotValidException ex, HttpServletRequest request) {
        ProblemDetail pd = SecurityProblemDetailWriter.create(
                request, HttpStatus.BAD_REQUEST, "VALIDATION_FAILED", "Dữ liệu không hợp lệ.");
        List<FieldError> errors = ex.getBindingResult().getFieldErrors().stream()
                .map(f -> new FieldError(f.getField(), f.getCode(), f.getDefaultMessage()))
                .toList();
        pd.setProperty("errors", errors);
        return problem(HttpStatus.BAD_REQUEST, pd, null);
    }

    @ExceptionHandler(HttpMessageNotReadableException.class)
    ResponseEntity<ProblemDetail> handleMalformedJson(HttpServletRequest request) {
        ProblemDetail pd = SecurityProblemDetailWriter.create(
                request, HttpStatus.BAD_REQUEST, "BAD_REQUEST", "Dữ liệu JSON không hợp lệ.");
        return problem(HttpStatus.BAD_REQUEST, pd, null);
    }

    @ExceptionHandler(InvalidOrExpiredLinkException.class)
    ResponseEntity<ProblemDetail> handleInvalidLink(InvalidOrExpiredLinkException ex, HttpServletRequest request) {
        ProblemDetail pd = SecurityProblemDetailWriter.create(
                request, HttpStatus.BAD_REQUEST, "INVALID_OR_EXPIRED_LINK", ex.getMessage());
        return problem(HttpStatus.BAD_REQUEST, pd, null);
    }

    @ExceptionHandler(CompromisedPasswordException.class)
    ResponseEntity<ProblemDetail> handleCompromisedPassword(
            CompromisedPasswordException ex, HttpServletRequest request) {
        ProblemDetail pd = SecurityProblemDetailWriter.create(
                request, HttpStatus.BAD_REQUEST, "PASSWORD_COMPROMISED", ex.getMessage());
        pd.setProperty(
                "errors", List.of(new FieldError("password", "PASSWORD_COMPROMISED", ex.getMessage())));
        return problem(HttpStatus.BAD_REQUEST, pd, null);
    }

    @ExceptionHandler(PasswordCheckUnavailableException.class)
    ResponseEntity<ProblemDetail> handlePasswordCheckUnavailable(
            PasswordCheckUnavailableException ex, HttpServletRequest request) {
        ProblemDetail pd = SecurityProblemDetailWriter.create(
                request, HttpStatus.SERVICE_UNAVAILABLE, "PASSWORD_CHECK_UNAVAILABLE", ex.getMessage());
        return problem(HttpStatus.SERVICE_UNAVAILABLE, pd, null);
    }

    @ExceptionHandler(MemberRateLimitException.class)
    ResponseEntity<ProblemDetail> handleRateLimit(MemberRateLimitException ex, HttpServletRequest request) {
        ProblemDetail pd = SecurityProblemDetailWriter.create(
                request, HttpStatus.TOO_MANY_REQUESTS, "TOO_MANY_REQUESTS", ex.getMessage());
        HttpHeaders extra = new HttpHeaders();
        extra.set(HttpHeaders.RETRY_AFTER, Long.toString(ex.retryAfterSeconds()));
        return problem(HttpStatus.TOO_MANY_REQUESTS, pd, extra);
    }

    @ExceptionHandler(MemberUnauthorizedException.class)
    ResponseEntity<ProblemDetail> handleUnauthorized(MemberUnauthorizedException ex, HttpServletRequest request) {
        ProblemDetail pd = SecurityProblemDetailWriter.create(
                request, HttpStatus.UNAUTHORIZED, "INVALID_CREDENTIALS", ex.getMessage());
        return problem(HttpStatus.UNAUTHORIZED, pd, null);
    }

    @ExceptionHandler(MemberServiceUnavailableException.class)
    ResponseEntity<ProblemDetail> handleServiceUnavailable(
            MemberServiceUnavailableException ex, HttpServletRequest request) {
        ProblemDetail pd = SecurityProblemDetailWriter.create(
                request, HttpStatus.SERVICE_UNAVAILABLE, "SERVICE_UNAVAILABLE", ex.getMessage());
        return problem(HttpStatus.SERVICE_UNAVAILABLE, pd, null);
    }

    private static ResponseEntity<ProblemDetail> problem(
            HttpStatus status, ProblemDetail pd, HttpHeaders extraHeaders) {
        ResponseEntity.BodyBuilder builder = ResponseEntity.status(status)
                .contentType(MediaType.APPLICATION_PROBLEM_JSON)
                .header(HttpHeaders.CACHE_CONTROL, "no-store");
        if (extraHeaders != null) {
            builder.headers(extraHeaders);
        }
        return builder.body(pd);
    }
}
