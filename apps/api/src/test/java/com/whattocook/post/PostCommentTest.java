package com.whattocook.post;

import java.time.*;
import java.util.*;
import org.junit.jupiter.api.Test;
import static org.assertj.core.api.Assertions.*;

class PostCommentTest {
    static class MutableClock extends Clock {
        Instant now=Instant.parse("2026-12-26T00:00:00Z");
        public ZoneId getZone(){ return ZoneOffset.UTC; }
        public Clock withZone(ZoneId zone){return this;}
        public Instant instant(){return now;}
    }
    @Test void typingExpiresIgnoresDenseHeartbeatsAndCapsMembers() {
        var clock=new MutableClock(); var typing=new PostCommentTyping(clock);
        for(long i=1;i<=51;i++) typing.heartbeat(1,i,"User "+i);
        assertThat(typing.snapshot(1,null).count()).isEqualTo(50);
        assertThat(typing.snapshot(1,1L).names()).hasSize(3);
        clock.now=clock.now.plusSeconds(2); typing.heartbeat(1,1,"new");
        clock.now=clock.now.plusSeconds(6);
        assertThat(typing.snapshot(1,null).count()).isZero();
        for(long i=1;i<=10001;i++) typing.heartbeat(i,1,"one");
        assertThat(typing.snapshot(10001,null).count()).isZero();
    }
    @Test void publicLoadLimitsAreBoundedAndExpire() throws Exception {
        var clock=new MutableClock();
        var limiter=new PostCommentRateLimiter(clock,1,2,1,1,3,2);
        limiter.publicRead(1); limiter.publicRead(1);
        assertThatThrownBy(()->limiter.publicRead(1)).isInstanceOf(org.springframework.web.ErrorResponseException.class);
        assertThatThrownBy(()->limiter.publicRead(2)).isInstanceOf(org.springframework.web.ErrorResponseException.class);
        clock.now=clock.now.plusSeconds(61);
        limiter.publicRead(2);
        var bounded=new PostCommentRateLimiter(clock,1,2,1,1,20000,1);
        for(long post=1;post<=10000;post++) bounded.publicRead(post);
        assertThatThrownBy(()->bounded.publicRead(10001)).isInstanceOf(org.springframework.web.ErrorResponseException.class);
    }
    @Test void validationAndLimits() {
        assertThat(PostCommentService.validate(Map.of("body","😀".repeat(1000)))).hasSize(2000);
        assertThatThrownBy(()->PostCommentService.validate(Map.of("body","a\n"+"\n".repeat(21)+"b"))).isInstanceOf(org.springframework.web.ErrorResponseException.class);
        var clock=new MutableClock(); var limiter=new PostCommentRateLimiter(clock,1,2,1,1);
        limiter.create(1); assertThatThrownBy(()->limiter.create(1)).isInstanceOf(org.springframework.web.ErrorResponseException.class);
        clock.now=clock.now.plusSeconds(61); limiter.create(1);
        clock.now=clock.now.plusSeconds(61); assertThatThrownBy(()->limiter.create(1)).isInstanceOf(org.springframework.web.ErrorResponseException.class);
        limiter.edit(2); assertThatThrownBy(()->limiter.edit(2)).isInstanceOf(org.springframework.web.ErrorResponseException.class);
        limiter.read(3); assertThatThrownBy(()->limiter.read(3)).isInstanceOf(org.springframework.web.ErrorResponseException.class);
    }
}
