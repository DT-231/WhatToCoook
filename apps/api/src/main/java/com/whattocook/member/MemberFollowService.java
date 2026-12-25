package com.whattocook.member;

import com.whattocook.common.AdminQuerySupport;
import com.whattocook.member.MemberFollowRepository.MemberRelationRow;
import com.whattocook.member.MemberFollowRepository.PublicMemberProfileRow;
import com.whattocook.post.PostQuerySupport;
import java.net.URI;
import java.sql.SQLException;
import java.time.Clock;
import java.util.Collections;
import java.util.IdentityHashMap;
import java.util.Objects;
import java.util.OptionalLong;
import java.util.Set;
import org.hibernate.exception.ConstraintViolationException;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.ErrorResponseException;

/**
 * Nghiệp vụ follow/unfollow, quan hệ bạn bè không cache và hồ sơ công khai tối thiểu (T35).
 */
@Service
public class MemberFollowService {

    public static final URI PUBLIC_MEMBERS_INSTANCE = URI.create("/api/public/members");
    public static final URI MEMBER_MEMBERS_INSTANCE = URI.create("/api/member/members");

    public record PublicMemberProfileDto(long id, String displayName, long publicPostCount) {}

    public record MemberRelationDto(boolean following, boolean followedBy, boolean mutual, boolean self) {}

    private final MemberFollowRepository follows;
    private final MemberFollowRateLimiter rateLimiter;
    private final Clock clock;

    public MemberFollowService(
            MemberFollowRepository follows, MemberFollowRateLimiter rateLimiter, Clock clock) {
        this.follows = follows;
        this.rateLimiter = rateLimiter;
        this.clock = Objects.requireNonNull(clock, "clock");
    }

    @Transactional
    public void follow(long followerId, long targetId) {
        checkRateLimit(followerId);
        if (followerId == targetId) {
            throw cannotFollowSelf();
        }
        if (!follows.existsVerifiedWithPublicPost(targetId)) {
            throw memberNotFound();
        }
        try {
            follows.insertFollowIgnoreConflict(followerId, targetId, clock.instant());
        } catch (DataIntegrityViolationException ex) {
            // Tài khoản mục tiêu vừa bị xóa đồng thời -> 404 đồng nhất
            if (isForeignKeyViolation(ex)) {
                throw memberNotFound();
            }
            throw ex;
        }
        acquireRateLimitOrThrow(followerId);
    }

    @Transactional
    public void unfollow(long followerId, long targetId) {
        checkRateLimit(followerId);
        follows.deleteEdge(followerId, targetId);
        acquireRateLimitOrThrow(followerId);
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public MemberRelationDto getRelation(long viewerId, long targetId) {
        if (!follows.existsVerifiedWithPublicPost(targetId)) {
            throw memberNotFound();
        }
        if (viewerId == targetId) {
            return new MemberRelationDto(false, false, false, true);
        }
        MemberRelationRow row = follows.findRelation(viewerId, targetId);
        boolean following = row != null && row.getFollowing();
        boolean followedBy = row != null && row.getFollowedBy();
        return new MemberRelationDto(following, followedBy, following && followedBy, false);
    }

    @Transactional(readOnly = true)
    public PublicMemberProfileDto getPublicProfile(long targetId) {
        PublicMemberProfileRow row = follows
                .findPublicMemberProfile(targetId)
                .orElseThrow(MemberFollowService::publicMemberNotFound);
        return new PublicMemberProfileDto(row.getId(), row.getDisplayName(), row.getPublicPostCount());
    }

    public static ErrorResponseException memberNotFound() {
        return PostQuerySupport.notFound(MEMBER_MEMBERS_INSTANCE, "Thành viên không tồn tại hoặc không khả dụng.");
    }

    public static ErrorResponseException publicMemberNotFound() {
        return PostQuerySupport.notFound(PUBLIC_MEMBERS_INSTANCE, "Thành viên không tồn tại hoặc không khả dụng.");
    }

    private static ErrorResponseException cannotFollowSelf() {
        ProblemDetail pd = ProblemDetail.forStatusAndDetail(
                HttpStatus.BAD_REQUEST, "Không thể tự theo dõi chính mình.");
        pd.setInstance(MEMBER_MEMBERS_INSTANCE);
        pd.setProperty("code", "CANNOT_FOLLOW_SELF");
        ErrorResponseException ex = new ErrorResponseException(HttpStatus.BAD_REQUEST, pd, null);
        ex.getHeaders().set(HttpHeaders.CACHE_CONTROL, AdminQuerySupport.NO_STORE);
        return ex;
    }

    private void checkRateLimit(long memberId) {
        OptionalLong blocked = rateLimiter.checkBlocked(memberId);
        if (blocked.isPresent()) {
            throw PostQuerySupport.tooManyRequests(blocked.getAsLong());
        }
    }

    private void acquireRateLimitOrThrow(long memberId) {
        OptionalLong blocked = rateLimiter.tryAcquire(memberId);
        if (blocked.isPresent()) {
            throw PostQuerySupport.tooManyRequests(blocked.getAsLong());
        }
    }

    private static boolean isForeignKeyViolation(Throwable ex) {
        Set<Throwable> visited = Collections.newSetFromMap(new IdentityHashMap<>());
        for (Throwable cur = ex; cur != null && visited.add(cur); cur = cur.getCause()) {
            if (cur instanceof ConstraintViolationException cve && "23503".equals(cve.getSQLState())) {
                return true;
            }
            if (cur instanceof SQLException sqlEx && "23503".equals(sqlEx.getSQLState())) {
                return true;
            }
        }
        return false;
    }
}
