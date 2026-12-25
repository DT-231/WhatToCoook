package com.whattocook.post;

import com.whattocook.AbstractPostgresIT;
import com.whattocook.member.*;
import java.time.*;
import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.ErrorResponseException;
import static org.assertj.core.api.Assertions.*;

@org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc
class PostCommentIT extends AbstractPostgresIT {
    @Autowired PostCommentService service;
    @Autowired PostRepository posts;
    @Autowired MemberAccountRepository members;
    @Autowired JdbcTemplate jdbc;
    @Autowired org.springframework.transaction.PlatformTransactionManager transactions;
    @Autowired org.springframework.test.web.servlet.MockMvc mvc;
    @Autowired com.fasterxml.jackson.databind.ObjectMapper mapper;
    @Autowired org.springframework.security.crypto.password.PasswordEncoder passwords;
    @Autowired jakarta.persistence.EntityManagerFactory emf;
    @Test void publicPollingSharesLoadBudgetsNotConnectionIdentity() throws Exception {
        jdbc.update("UPDATE post SET id=9000000 WHERE id=?",post);
        var page=service.list(9000000,null,null,null);
        String url="/api/public/posts/9000000/comments/changes?since="+page.syncToken();
        for(int i=0;i<120;i++) {
            var response=mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get(url)
                .header("X-Forwarded-For","192.0.2."+i)
                .cookie(new jakarta.servlet.http.Cookie("fake-session","reader"+i)))
                .andReturn().getResponse();
            assertThat(response.getStatus()).isEqualTo(200);
        }
        // A and B have polled repeatedly; C on the same connection still succeeds.
        mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get(url))
            .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.status().isOk());
        var field=PostCommentService.class.getDeclaredField("publicPolls");
        field.setAccessible(true);
        var target=org.springframework.test.util.AopTestUtils.getTargetObject(service);
        var cache=(Map<?,?>)field.get(target);
        assertThat(cache.size()).isLessThanOrEqualTo(1000);
        var first=mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get(url)).andReturn().getResponse();
        var second=mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get(url)).andReturn().getResponse();
        assertThat(second.getContentAsString()).isEqualTo(first.getContentAsString());
        for(int i=123;i<600;i++) mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get(url))
            .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.status().isOk());
        var blocked=mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get(url)
            .header("X-Forwarded-For","203.0.113.99").cookie(new jakarta.servlet.http.Cookie("sessionId","spoofed")))
            .andReturn().getResponse();
        assertThat(blocked.getStatus()).isEqualTo(429);
        assertThat(blocked.getHeader("Retry-After")).isNotBlank();
    }
    @Test void publicCacheCapsKeysAndHonorsVisibilityOnHits() throws Exception {
        var clock=Clock.systemUTC();
        var cached=new PostCommentService(posts,follows,namedJdbc,new PostCommentTyping(clock),
            new PostCommentRateLimiter(clock,10,100,30,30,20000,20000));
        var tx=new org.springframework.transaction.support.TransactionTemplate(transactions);
        String since=service.list(post,null,null,null).syncToken();
        var poll=tx.execute(t->cached.changes(post,null,since,0,true));
        var hit=tx.execute(t->cached.changes(post,null,since,0,true));
        assertThat(hit).isSameAs(poll);
        Thread.sleep(2050);
        var expired=tx.execute(t->cached.changes(post,null,since,0,true));
        assertThat(expired).isNotSameAs(poll);
        for(int i=0;i<1001;i++) {
            String token=Base64.getUrlEncoder().withoutPadding().encodeToString(
                ("0:0:"+i).getBytes(java.nio.charset.StandardCharsets.US_ASCII));
            tx.execute(t->cached.changes(post,null,token,0,true));
        }
        var field=PostCommentService.class.getDeclaredField("publicPolls"); field.setAccessible(true);
        assertThat(((Map<?,?>)field.get(cached)).size()).isLessThanOrEqualTo(1000);
        jdbc.update("UPDATE post SET status='hidden' WHERE id=?",post);
        status(()->tx.execute(t->cached.changes(post,null,since,0,true)),404);
    }
    @Test void httpSecurityStrictJsonAndConditionalGet() throws Exception {
        var get=org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get("/api/member/csrf");
        var csrf=mvc.perform(get).andReturn().getResponse();
        var cookie=csrf.getCookie("WTC_MEMBER_XSRF");
        String token=mapper.readTree(csrf.getContentAsString()).get("token").asText();
        String email="http"+UUID.randomUUID()+"@example.test", password="p".repeat(18);
        var account=new MemberAccount(email,"HTTP","vi",Instant.now());
        account.activateWithPassword(passwords.encode(password),Instant.now()); members.saveAndFlush(account);
        var login=mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post("/api/member/login").cookie(cookie).header("X-MEMBER-XSRF-TOKEN",token).contentType("application/json").content(mapper.writeValueAsString(Map.of("email",email,"password",password)))).andReturn().getResponse();
        assertThat(login.getStatus()).isEqualTo(200);
        var session=login.getCookie("WTC_MEMBER_SESSION");
        String path="/api/member/posts/"+post+"/comments";
        mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post(path).cookie(session).contentType("application/json").content("{\"body\":\"ok\"}")).andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.status().isForbidden());
        mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get(path)).andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.status().isUnauthorized());
        for(String input:List.of("{\"body\":\"ok\",\"extra\":1}","{\"body\":\"a\",\"body\":\"b\"}"))
            mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post(path).cookie(session,cookie).header("X-MEMBER-XSRF-TOKEN",token).contentType("application/json").content(input)).andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.status().isBadRequest());
        mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post(path).cookie(session,cookie).header("X-MEMBER-XSRF-TOKEN",token).contentType("application/json").content("{\"body\":\"ok\"}")).andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.status().isCreated());
        var page=service.list(post,null,null,null);
        String poll="/api/public/posts/"+post+"/comments/changes?since="+page.syncToken();
        var first=mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get(poll)).andReturn().getResponse();
        assertThat(first.getStatus()).isEqualTo(200);
        mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get(poll).header("If-None-Match",first.getHeader("ETag"))).andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.status().isNotModified());
        mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get(poll).header("If-None-Match",first.getHeader("ETag").substring(2))).andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.status().isNotModified());
    }
    @Test void batchCountDoesNotAddQueriesPerPost() {
        var statistics=emf.unwrap(org.hibernate.SessionFactory.class).getStatistics();
        statistics.setStatisticsEnabled(true);
        try {
            statistics.clear(); posts.findPublicFeedFirstPage(1); long one=statistics.getPrepareStatementCount();
            for(int i=0;i<20;i++) posts.saveAndFlush(new Post(member,"Meal",PostVisibility.PUBLIC,null,Instant.now()));
            statistics.clear(); posts.findPublicFeedFirstPage(50);
            assertThat(statistics.getPrepareStatementCount()).isEqualTo(one);
        } finally { statistics.setStatisticsEnabled(false); }
    }
    long member, other, post;
    @BeforeEach void setup() throws Exception {
        var field=PostCommentService.class.getDeclaredField("publicPolls");
        field.setAccessible(true);
        ((Map<?,?>)field.get(org.springframework.test.util.AopTestUtils.getTargetObject(service))).clear();
        jdbc.execute("TRUNCATE member_account,post RESTART IDENTITY CASCADE");
        member=member("a"); other=member("b");
        post=posts.saveAndFlush(new Post(member,"Meal",PostVisibility.PUBLIC,null,Instant.now())).getId();
    }
    private long member(String name) {
        var a=new MemberAccount(name+UUID.randomUUID()+"@example.test",name,"vi",Instant.now());
        a.activateWithPassword("test-only-hash",Instant.now()); return members.saveAndFlush(a).getId();
    }
    private void status(Runnable call,int code) {
        assertThatThrownBy(call::run).isInstanceOfSatisfying(ErrorResponseException.class,e->assertThat(e.getStatusCode().value()).isEqualTo(code));
    }
    @Autowired org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate namedJdbc;
    @Autowired MemberFollowRepository follows;
    @Test void invalidRequestsDoNotSpendBudgetAndValidOnesReturnRetryAfter() {
        var clock=Clock.systemUTC();
        var limited=new PostCommentService(posts,follows,namedJdbc,new PostCommentTyping(clock),new PostCommentRateLimiter(clock,1,2,1,1));
        var tx=new org.springframework.transaction.support.TransactionTemplate(transactions);
        status(()->tx.execute(t->limited.create(post,member,Map.of("body"," "))),400);
        var created=tx.execute(t->limited.create(post,member,Map.of("body","valid")));
        assertThat(created).isNotNull();
        assertThatThrownBy(()->tx.execute(t->limited.create(post,member,Map.of("body","second"))))
            .isInstanceOfSatisfying(ErrorResponseException.class,e->{
                assertThat(e.getStatusCode().value()).isEqualTo(429);
                assertThat(e.getHeaders().getFirst("Retry-After")).isNotBlank();
            });
        assertThat(service.list(post,null,null,null).total()).isEqualTo(1);
    }
    @Test void crudOwnershipValidationAndTombstones() {
        for(String text:List.of(" ","x".repeat(1001),"a\u0000b","<script>")) status(()->service.create(post,member,Map.of("body",text)),400);
        status(()->service.create(post,member,Map.of("body","x","extra",true)),400);
        var page=service.list(post,null,null,null);
        var c=service.create(post,member,Map.of("body","  hi\r\nthere  "));
        assertThat(c.body()).isEqualTo("hi\nthere"); assertThat(c.mine()).isTrue();
        status(()->service.mutate(c.id(),other,Map.of("body","bad"),false),404);
        status(()->service.mutate(c.id(),other,null,true),404);
        assertThat(service.mutate(c.id(),member,Map.of("body","😀".repeat(1000)),false).editedAt()).isNotNull();
        service.mutate(c.id(),member,null,true); service.mutate(c.id(),member,null,true);
        var changes=service.changes(post,null,page.syncToken(),-100);
        assertThat(changes.body().changes()).containsExactly(new PostCommentService.Removed(c.id(),"removed"));
        assertThat(service.list(post,null,null,null).total()).isZero();
    }
    @Test void visibilityCursorAndAccountDeletion() {
        var c=service.create(post,member,Map.of("body","one"));
        var page=service.list(post,null,null,"1");
        assertThat(page.items().getFirst().mine()).isNull();
        for(String raw:List.of("","bad","====")) status(()->service.list(post,null,raw,null),400);
        for(String raw:List.of("","0","51","-1","1.0")) status(()->service.list(post,null,null,raw),400);
        jdbc.update("UPDATE post SET visibility='friends' WHERE id=?",post);
        status(()->service.list(post,other,null,null),404);
        jdbc.update("INSERT INTO member_follow(follower_id,followee_id) VALUES(?,?),(?,?)",member,other,other,member);
        assertThat(service.list(post,other,null,null).total()).isEqualTo(1);
        jdbc.update("DELETE FROM member_follow WHERE follower_id=?",member);
        status(()->service.heartbeat(post,other),404);
        jdbc.update("UPDATE post SET visibility='public' WHERE id=?",post);
        // Keep the post's author alive; delete a separate commenter through the real FK path.
        var second=service.create(post,other,Map.of("body","delete me"));
        jdbc.update("DELETE FROM member_account WHERE id=?",other);
        assertThat(jdbc.queryForObject("SELECT status FROM post_comment WHERE id=?",String.class,second.id())).isEqualTo("deleted");
        assertThat(posts.findPostHeaderById(post).orElseThrow().getCommentCount()).isEqualTo(1);
        assertThat(service.list(post,null,null,null).items()).extracting(PostCommentService.CommentDto::id).containsExactly(c.id());
    }
    @Test void overlapResyncAndTypingChangeEtag() {
        var initial=service.list(post,null,null,null);
        var c=service.create(post,member,Map.of("body","one"));
        // Simulate a transaction that committed with a timestamp before the issued watermark.
        jdbc.execute("ALTER TABLE post_comment DISABLE TRIGGER post_comment_updated");
        try { jdbc.update("UPDATE post_comment SET updated_at=clock_timestamp()-interval '3 seconds' WHERE id=?",c.id()); }
        finally { jdbc.execute("ALTER TABLE post_comment ENABLE TRIGGER post_comment_updated"); }
        var before=service.changes(post,null,initial.syncToken(),-101);
        assertThat(before.body().changes()).hasSize(1);
        service.heartbeat(post,other);
        var after=service.changes(post,null,initial.syncToken(),-101);
        assertThat(after.etag()).isNotEqualTo(before.etag()); assertThat(after.body().typing().count()).isEqualTo(1);
        assertThat(service.changes(post,other,initial.syncToken(),other).body().typing().count()).isZero();
        service.create(post,other,Map.of("body","sent"));
        assertThat(service.changes(post,null,initial.syncToken(),-101).body().typing().count()).isZero();
        jdbc.update("INSERT INTO post_comment(post_id,member_id,body,status) SELECT ?,?,'bulk','visible' FROM generate_series(1,101)",post,member);
        assertThat(service.changes(post,null,initial.syncToken(),-101).body().resync()).isTrue();
        status(()->service.changes(post,null,"bad",-101),400);
    }
    @Test void paginationAndEveryEndpointRespectHiddenPosts() {
        var first=service.create(post,member,Map.of("body","first"));
        var second=service.create(post,member,Map.of("body","second"));
        var page=service.list(post,null,null,"1");
        service.create(post,member,Map.of("body","inserted"));
        assertThat(service.list(post,null,page.nextCursor(),"1").items()).extracting(PostCommentService.CommentDto::id).containsExactly(second.id());
        String old=Base64.getUrlEncoder().withoutPadding().encodeToString(((Instant.now().minusSeconds(90000).getEpochSecond())+":0:0").getBytes(java.nio.charset.StandardCharsets.US_ASCII));
        assertThat(service.changes(post,null,old,-102).body().resync()).isTrue();
        for(String state:List.of("hidden","deleted")) {
            jdbc.update("UPDATE post SET status=? WHERE id=?",state,post);
            for(Long viewer:Arrays.asList(null,member,other)) {
                status(()->service.list(post,viewer,null,null),404);
                status(()->service.changes(post,viewer,page.syncToken(),-103),404);
            }
            status(()->service.create(post,member,Map.of("body","no")),404);
            status(()->service.mutate(first.id(),member,Map.of("body","no"),false),404);
            status(()->service.mutate(first.id(),member,null,true),404);
            status(()->service.heartbeat(post,member),404);
        }
    }
    @Test void pollingFindsAnUpdateCommittedAfterItsWatermark() throws Exception {
        var c=service.create(post,member,Map.of("body","before"));
        var updated=new CountDownLatch(1); var commit=new CountDownLatch(1);
        try(var pool=Executors.newSingleThreadExecutor()) {
            var writer=pool.submit(()->new org.springframework.transaction.support.TransactionTemplate(transactions).execute(tx->{
                jdbc.update("UPDATE post_comment SET body='late commit' WHERE id=?",c.id()); updated.countDown();
                try { if(!commit.await(10,TimeUnit.SECONDS)) throw new IllegalStateException("timeout"); }
                catch(InterruptedException e) { Thread.currentThread().interrupt(); throw new IllegalStateException(e); }
                return null;
            }));
            assertThat(updated.await(10,TimeUnit.SECONDS)).isTrue();
            PostCommentService.Page page;
            try { service.create(post,other,Map.of("body","watermark")); page=service.list(post,null,null,null); }
            finally { commit.countDown(); }
            writer.get(10,TimeUnit.SECONDS);
            assertThat(service.changes(post,null,page.syncToken(),-104).body().changes()).anyMatch(o->o instanceof PostCommentService.CommentDto dto && dto.body().equals("late commit"));
        }
    }
    @Test void editDeleteAndPostDeleteRace() throws Exception {
        var c=service.create(post,member,Map.of("body","one"));
        try(var pool=Executors.newFixedThreadPool(2)) {
            var a=pool.submit(()-> { try { service.mutate(c.id(),member,Map.of("body","two"),false); } catch(ErrorResponseException e) { assertThat(e.getStatusCode().value()).isEqualTo(404); } });
            var b=pool.submit(()->service.mutate(c.id(),member,null,true));
            a.get(10,TimeUnit.SECONDS); b.get(10,TimeUnit.SECONDS);
            assertThat(service.list(post,null,null,null).total()).isZero();
            Future<?> waiting=new org.springframework.transaction.support.TransactionTemplate(transactions).execute(tx->{
                var locked=posts.findByIdForUpdate(post).orElseThrow();
                Future<?> w=pool.submit(()->service.create(post,member,Map.of("body","late")));
                locked.markDeleted(Instant.now()); posts.saveAndFlush(locked); return w;
            });
            assertThatThrownBy(()->waiting.get(10,TimeUnit.SECONDS)).hasCauseInstanceOf(ErrorResponseException.class);
        }
    }
}
