package com.whattocook.post;

import com.whattocook.member.MemberFollowRepository;
import com.whattocook.member.MemberFollowRateLimiter;
import java.time.Clock;
import java.time.Duration;
import java.util.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.http.*;
import org.springframework.web.ErrorResponseException;

@Service
public class PostReactionService {
    private final PostRepository posts;
    private final MemberFollowRepository follows;
    private final NamedParameterJdbcTemplate jdbc;
    private final MemberFollowRateLimiter limiter;

    public PostReactionService(PostRepository posts, MemberFollowRepository follows,
            NamedParameterJdbcTemplate jdbc, Clock clock,
            @Value("${whattocook.post.reaction.max-actions:120}") int maxActions) {
        this.posts = posts;
        this.follows = follows;
        this.jdbc = jdbc;
        // OPEN: Q13, one instance; use the existing bounded limiter.
        this.limiter = new MemberFollowRateLimiter(maxActions, Duration.ofHours(1), 50000, clock);
    }

    private void requireAccess(long id, Long member) {
        Post post = posts.findByIdForUpdate(id).orElseThrow(PostMemberController::postNotFound);
        boolean mutual = member != null && post.getAuthorMemberId() != null
                && follows.areMutualFriends(member, post.getAuthorMemberId());
        if (!PostVisibilityPolicy.canView(post.toPolicyView(), member == null
                ? PostVisibilityPolicy.Viewer.guest() : PostVisibilityPolicy.Viewer.member(member), mutual)) {
            throw PostMemberController.postNotFound();
        }
    }

    @Transactional
    public ReactionSummaryDto get(long id, Long member) {
        requireAccess(id, member);
        return summary(id, member);
    }

    @Transactional
    public ReactionSummaryDto put(long id, long member, Map<String, Object> body) {
        if (body == null || body.size() != 1 || !(body.get("kind") instanceof String kind)
                || Arrays.stream(ReactionKind.values()).noneMatch(v -> v.name().equals(kind))) {
            ProblemDetail pd = ProblemDetail.forStatusAndDetail(HttpStatus.BAD_REQUEST, "Invalid reaction kind");
            pd.setProperty("code", "INVALID_PARAMETER");
            throw new ErrorResponseException(HttpStatus.BAD_REQUEST, pd, null);
        }
        requireAccess(id, member);
        acquire(member);
        jdbc.update("""
            INSERT INTO post_reaction(post_id,member_id,kind) VALUES(:id,:member,:kind)
            ON CONFLICT(post_id,member_id) DO UPDATE SET kind=EXCLUDED.kind,updated_at=CURRENT_TIMESTAMP
            """, Map.of("id", id, "member", member, "kind", body.get("kind")));
        return summary(id, member);
    }

    @Transactional
    public void delete(long id, long member) {
        requireAccess(id, member);
        acquire(member);
        jdbc.update("DELETE FROM post_reaction WHERE post_id=:id AND member_id=:member", Map.of("id", id, "member", member));
    }

    private void acquire(long member) {
        var blocked = limiter.tryAcquire(member);
        if (blocked.isPresent()) throw PostQuerySupport.tooManyRequests(blocked.getAsLong());
    }

    private ReactionSummaryDto summary(long id, Long member) {
        ReactionSummaryDto counts = batch(List.of(id)).get(id);
        String mine = member == null ? null : jdbc.query(
                "SELECT kind FROM post_reaction WHERE post_id=:id AND member_id=:member",
                Map.of("id", id, "member", member), rs -> rs.next() ? rs.getString(1) : null);
        return new ReactionSummaryDto(counts.counts(), counts.total(), mine);
    }

    public Map<Long, ReactionSummaryDto> batch(List<Long> ids) {
        Map<Long, Map<String, Long>> counts = new HashMap<>();
        for (long id : ids) counts.put(id, new LinkedHashMap<>(Map.of("like",0L,"love",0L,"yum",0L,"wow",0L)));
        if (!ids.isEmpty()) jdbc.query("SELECT post_id,kind,count(*) FROM post_reaction WHERE post_id IN (:ids) GROUP BY post_id,kind",
                Map.of("ids", ids), (org.springframework.jdbc.core.RowCallbackHandler) rs -> counts.get(rs.getLong(1)).put(rs.getString(2),rs.getLong(3)));
        Map<Long, ReactionSummaryDto> result = new HashMap<>();
        counts.forEach((id, c) -> result.put(id, new ReactionSummaryDto(c, c.values().stream().mapToLong(Long::longValue).sum(), null)));
        return result;
    }
}
