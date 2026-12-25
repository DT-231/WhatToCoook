package com.whattocook.post;

import java.time.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

@Component
public class PostCommentRateLimiter {
    private final PostRateLimiter minute, day, reads;
    private PostRateLimiter publicReads;
    public PostCommentRateLimiter(Clock clock,
        @Value("${whattocook.post.comment.create-per-minute:10}") int create,
        @Value("${whattocook.post.comment.create-per-day:100}") int daily,
        @Value("${whattocook.post.comment.edit-per-minute:30}") int edit,
        @Value("${whattocook.post.comment.changes-per-minute:30}") int read) {
        minute=new PostRateLimiter(create,Duration.ofMinutes(1),edit,Duration.ofMinutes(1),50000,clock);
        day=new PostRateLimiter(daily,Duration.ofDays(1),1,Duration.ofDays(1),50000,clock);
        reads=new PostRateLimiter(read,Duration.ofMinutes(1),1,Duration.ofMinutes(1),50000,clock);
        publicReads=new PostRateLimiter(3000,Duration.ofMinutes(1),600,Duration.ofMinutes(1),10000,clock);
    }
    @org.springframework.beans.factory.annotation.Autowired
    public PostCommentRateLimiter(Clock clock,
        @Value("${whattocook.post.comment.create-per-minute:10}") int create,
        @Value("${whattocook.post.comment.create-per-day:100}") int daily,
        @Value("${whattocook.post.comment.edit-per-minute:30}") int edit,
        @Value("${whattocook.post.comment.changes-per-minute:30}") int read,
        @Value("${whattocook.post.comment.public-global-per-minute:3000}") int global,
        @Value("${whattocook.post.comment.public-post-per-minute:600}") int perPost) {
        this(clock,create,daily,edit,read);
        publicReads=new PostRateLimiter(global,Duration.ofMinutes(1),perPost,Duration.ofMinutes(1),10000,clock);
    }
    public synchronized void publicRead(long post) {
        check(publicReads.tryAcquire(0,PostRateLimiter.Action.CREATE));
        check(publicReads.tryAcquire(post,PostRateLimiter.Action.EDIT));
    }
    public synchronized void create(long member) {
        check(minute.checkBlocked(member,PostRateLimiter.Action.CREATE));
        check(day.checkBlocked(member,PostRateLimiter.Action.CREATE));
        check(minute.tryAcquire(member,PostRateLimiter.Action.CREATE)); check(day.tryAcquire(member,PostRateLimiter.Action.CREATE));
    }
    public void edit(long member) { check(minute.tryAcquire(member,PostRateLimiter.Action.EDIT)); }
    public void read(long reader) { check(reads.tryAcquire(reader,PostRateLimiter.Action.CREATE)); }
    private void check(java.util.OptionalLong retry) { if(retry.isPresent()) throw PostQuerySupport.tooManyRequests(retry.getAsLong()); }
}
