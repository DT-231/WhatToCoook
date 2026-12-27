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
class ContentReportIT extends AbstractPostgresIT {
    @Autowired org.springframework.test.web.servlet.MockMvc mvc;
    @Autowired org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate named;
    @Autowired MemberFollowRepository follows;
    @Autowired org.springframework.transaction.PlatformTransactionManager transactions;
    @Autowired PostService postService;
    @Autowired PostFeedService feeds;
    @Autowired ContentReportService service;
    @Autowired ReportAdminService admin;
    @Autowired PostRepository posts;
    @Autowired MemberAccountRepository members;
    @Autowired JdbcTemplate jdbc;
    @Autowired PostCommentService comments;
    @Autowired PostReactionService reactions;
    long author,reporter,post;
    @BeforeEach void setup() {
        // Unique member ids keep in-memory rate counters independent across tests.
        author=member(); reporter=member();
        post=posts.saveAndFlush(new Post(author,"Report target",PostVisibility.PUBLIC,null,Instant.now())).getId();
    }
    long member() {
        var a=new MemberAccount(UUID.randomUUID()+"@example.test","Member","vi",Instant.now());
        a.activateWithPassword("test-only-hash",Instant.now()); return members.saveAndFlush(a).getId();
    }
    @Test void duplicateHideConflictUnhideAndPrivacy() {
        var first=service.submit(reporter,post,false,Map.of("reason","spam"));
        assertThat(first.created()).isTrue();
        assertThat(service.submit(reporter,post,false,Map.of("reason","other"))).isEqualTo(new ContentReportService.Submission(first.receipt(),false));
        assertThat(posts.findById(post).orElseThrow().getStatus()).isEqualTo(PostStatus.PUBLISHED);
        assertThat(admin.detail(first.receipt().id()).reports().getFirst().reporter().id()).isEqualTo(reporter);
        admin.decide(first.receipt().id(),"admin",Map.of("decision","hide","note","spam"));
        assertThat(posts.findById(post).orElseThrow().getStatus()).isEqualTo(PostStatus.HIDDEN);
        assertThatThrownBy(()->admin.decide(first.receipt().id(),"other",Map.of("decision","dismiss")))
            .isInstanceOfSatisfying(ErrorResponseException.class,e->assertThat(e.getStatusCode().value()).isEqualTo(409));
        admin.unhide(post,false,"admin",Map.of("note","reviewed"));
        assertThat(posts.findById(post).orElseThrow().getStatus()).isEqualTo(PostStatus.PUBLISHED);
        assertThat(admin.detail(first.receipt().id()).reports().getFirst().status()).isEqualTo("actioned");
        assertThat(admin.detail(first.receipt().id()).decisions()).extracting(ReportAdminService.Decision::action).containsExactly("report.hide","report.unhide");
    }
    @Test void concurrentDuplicateAndDecisionsHaveOneWinner() throws Exception {
        try(var pool=Executors.newFixedThreadPool(2)) {
            var gate=new CountDownLatch(1);
            Callable<ContentReportService.Submission> call=()->{ gate.await(); return service.submit(reporter,post,false,Map.of("reason","spam")); };
            var a=pool.submit(call); var b=pool.submit(call); gate.countDown();
            var one=a.get(20,TimeUnit.SECONDS); var two=b.get(20,TimeUnit.SECONDS);
            assertThat(one.receipt()).isEqualTo(two.receipt()); assertThat(one.created()).isNotEqualTo(two.created());
            var start=new CountDownLatch(1);
            Callable<Integer> decide=()->{ start.await(); try { admin.decide(one.receipt().id(),"admin",Map.of("decision","hide","note","moderation")); return 200; }
                catch(ErrorResponseException ex) { return ex.getStatusCode().value(); } };
            var x=pool.submit(decide); var y=pool.submit(decide); start.countDown();
            assertThat(List.of(x.get(20,TimeUnit.SECONDS),y.get(20,TimeUnit.SECONDS))).containsExactlyInAnyOrder(200,409);
        }
    }
    @Test void hiddenPostDeniesEveryCommentSurfaceAndRestoresAfterUnhide() {
        posts.saveAndFlush(new Post(author,"Other public post",PostVisibility.PUBLIC,null,Instant.now()));
        var comment=comments.create(post,reporter,Map.of("body","comment"));
        String since=comments.list(post,null,null,null).syncToken();
        long id=service.submit(reporter,post,false,Map.of("reason","spam")).receipt().id();
        admin.decide(id,"admin",Map.of("decision","hide","note","spam"));
        for(Runnable call:List.<Runnable>of(
            ()->comments.list(post,null,null,null),()->comments.list(post,author,null,null),
            ()->comments.changes(post,null,since,0),()->comments.changes(post,author,since,author),
            ()->reactions.get(post,null),()->reactions.get(post,author),
            ()->reactions.put(post,author,Map.of("kind","like")),()->reactions.delete(post,author),
            ()->comments.heartbeat(post,author),()->comments.create(post,author,Map.of("body","new")),
            ()->comments.mutate(comment.id(),reporter,Map.of("body","edited"),false)))
            assertThatThrownBy(call::run).isInstanceOfSatisfying(ErrorResponseException.class,e->assertThat(e.getStatusCode().value()).isEqualTo(404));
        assertThatThrownBy(()->postService.getPublicPost(post)).isInstanceOf(ErrorResponseException.class);
        assertThatThrownBy(()->postService.getMemberPost(reporter,post)).isInstanceOf(ErrorResponseException.class);
        assertThat(postService.getMemberPost(author,post).body()).isNull();
        assertThat(feeds.getPublicFeed(null,50).items()).noneMatch(i->i.postId()==post);
        assertThat(feeds.getFollowingFeed(reporter,null,50).items()).noneMatch(i->i.postId()==post);
        assertThat(feeds.getPublicMemberPosts(author,null,50).items()).noneMatch(i->i.postId()==post);
        assertThat(feeds.getMemberProfilePosts(reporter,author,null,50).items()).noneMatch(i->i.postId()==post);
        admin.unhide(post,false,"admin",Map.of("note","restored"));
        assertThat(comments.list(post,null,null,null).total()).isEqualTo(1);
    }
    @Test void hiddenCommentProducesTombstoneAndUnhideProducesVisibleChange() {
        var c=comments.create(post,author,Map.of("body","target"));
        String since=comments.list(post,null,null,null).syncToken();
        comments.changes(post,null,since,0,true); // Warm public cache before moderation.
        long id=service.submit(reporter,c.id(),true,Map.of("reason","spam")).receipt().id();
        admin.decide(id,"admin",Map.of("decision","hide","note","spam"));
        assertThat(comments.list(post,null,null,null).total()).isZero();
        assertThat(comments.changes(post,null,since,0,true).body().changes()).contains(new PostCommentService.Removed(c.id(),"removed"));
        assertThatThrownBy(()->comments.mutate(c.id(),author,Map.of("body","edit"),false)).isInstanceOf(ErrorResponseException.class);
        admin.unhide(c.id(),true,"admin",Map.of("note","restored"));
        assertThat(comments.changes(post,null,since,0,true).body().changes()).anyMatch(x->x instanceof PostCommentService.CommentDto dto && dto.id()==c.id() && dto.updatedAt().isAfter(c.updatedAt()));
    }
    @Test void auditFailureRollsBackTargetAndReports() {
        long id=service.submit(reporter,post,false,Map.of("reason","spam")).receipt().id();
        jdbc.execute("ALTER TABLE audit_log ADD CONSTRAINT t39_reject_actor CHECK (actor <> 't39-fail')");
        try {
            assertThatThrownBy(()->admin.decide(id,"t39-fail",Map.of("decision","hide","note","spam"))).isInstanceOf(RuntimeException.class);
            assertThat(posts.findById(post).orElseThrow().getStatus()).isEqualTo(PostStatus.PUBLISHED);
            assertThat(jdbc.queryForObject("SELECT status FROM content_report WHERE id=?",String.class,id)).isEqualTo("open");
        } finally { jdbc.execute("ALTER TABLE audit_log DROP CONSTRAINT t39_reject_actor"); }
    }
    @Test void visibilityOwnContentValidationAndMultipleReporters() {
        assertThatThrownBy(()->service.submit(author,post,false,Map.of("reason","spam"))).isInstanceOf(ErrorResponseException.class);
        assertThatThrownBy(()->service.submit(reporter,post,false,Map.of("reason","unknown"))).isInstanceOf(ErrorResponseException.class);
        assertThatThrownBy(()->service.submit(reporter,post,false,Map.of("reason","spam","extra",true))).isInstanceOf(ErrorResponseException.class);
        var first=service.submit(reporter,post,false,Map.of("reason","spam"));
        service.submit(member(),post,false,Map.of("reason","other"));
        assertThat(admin.detail(first.receipt().id()).report().reporterCount()).isEqualTo(2);
        admin.decide(first.receipt().id(),"admin",Map.of("decision","dismiss"));
        assertThat(admin.detail(first.receipt().id()).reports()).allMatch(r->r.status().equals("dismissed"));
        jdbc.update("UPDATE post SET visibility='private' WHERE id=?",post);
        assertThatThrownBy(()->service.submit(reporter,post,false,Map.of("reason","spam"))).isInstanceOfSatisfying(ErrorResponseException.class,e->assertThat(e.getStatusCode().value()).isEqualTo(404));
        assertThat(admin.detail(first.receipt().id()).body()).isEqualTo("Report target");
    }
    @Test void repeatedHideUnhideSerializesWithoutLosingReportHistory() throws Exception {
        try(var pool=Executors.newFixedThreadPool(2)) {
            for(int i=0;i<3;i++) {
                long id=service.submit(reporter,post,false,Map.of("reason","spam")).receipt().id();
                var gate=new CountDownLatch(1);
                var hide=pool.submit(()->{ gate.await(); admin.decide(id,"admin",Map.of("decision","hide","note","hide")); return true; });
                var unhide=pool.submit(()->{ gate.await(); try { admin.unhide(post,false,"admin",Map.of("note","restore")); return 200; }
                    catch(ErrorResponseException e) { return e.getStatusCode().value(); } });
                gate.countDown(); assertThat(hide.get(20,TimeUnit.SECONDS)).isTrue();
                assertThat(unhide.get(20,TimeUnit.SECONDS)).isIn(200,409);
                assertThat(admin.detail(id).reports()).allMatch(r->r.status().equals("actioned"));
                if(posts.findById(post).orElseThrow().getStatus()==PostStatus.HIDDEN) admin.unhide(post,false,"admin",Map.of("note","restore"));
            }
        }
    }
    @Test void adminRequiresRealAdminSessionAndCsrf() throws Exception {
        for(String path:List.of("/api/admin/reports","/api/admin/reports/1"))
            mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get(path)).andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.status().isUnauthorized());
        var login=mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post("/api/auth/login")
            .with(org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf())
            .contentType("application/json").content("{\"username\":\"admin\",\"password\":\""+DEFAULT_IT_LOGIN_VALUE+"\"}"))
            .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.status().isOk()).andReturn();
        var session=(org.springframework.mock.web.MockHttpSession)login.getRequest().getSession(false);
        mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get("/api/admin/reports").session(session))
            .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.status().isOk())
            .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.content().string(org.hamcrest.Matchers.not(org.hamcrest.Matchers.containsString("reporterMemberId"))));
        for(String path:List.of("/api/admin/reports/1/decision","/api/admin/posts/1/unhide","/api/admin/comments/1/unhide"))
            mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post(path).session(session).contentType("application/json").content("{}"))
                .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.status().isForbidden());
        for(String query:List.of("size=","size=51","cursor=","status=unknown","type=unknown","status=open&status=open"))
            mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get("/api/admin/reports?"+query).session(session))
                .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.status().isBadRequest());
    }
    @Test void openCapIsFiftyAndDuplicatesDoNotConsumeCapacity() {
        var custom=new ContentReportService(posts,follows,named,new ReportRateLimiter(Clock.systemUTC(),100,100,100),50);
        var tx=new org.springframework.transaction.support.TransactionTemplate(transactions);
        for(int i=0;i<50;i++) {
            long target=posts.saveAndFlush(new Post(author,"Target",PostVisibility.PUBLIC,null,Instant.now())).getId();
            assertThat(tx.execute(t->custom.submit(reporter,target,false,Map.of("reason","spam"))).created()).isTrue();
            assertThat(tx.execute(t->custom.submit(reporter,target,false,Map.of("reason","spam"))).created()).isFalse();
        }
        assertThatThrownBy(()->tx.execute(t->custom.submit(reporter,post,false,Map.of("reason","spam"))))
            .isInstanceOfSatisfying(ErrorResponseException.class,e->{ assertThat(e.getStatusCode().value()).isEqualTo(429); assertThat(e.getBody().getProperties().get("code")).isEqualTo("TOO_MANY_OPEN_REPORTS"); });
    }
    @Test void rejectedAndDuplicateRequestsDoNotSpendRateBudgetAndDeletedTargetDismisses() {
        var custom=new ContentReportService(posts,follows,named,new ReportRateLimiter(Clock.systemUTC(),1,30,100),50);
        var tx=new org.springframework.transaction.support.TransactionTemplate(transactions);
        assertThatThrownBy(()->tx.execute(t->custom.submit(reporter,post,false,Map.of("reason","bad")))).isInstanceOf(ErrorResponseException.class);
        assertThatThrownBy(()->tx.execute(t->custom.submit(reporter,Long.MAX_VALUE,false,Map.of("reason","spam")))).isInstanceOf(ErrorResponseException.class);
        long id=tx.execute(t->custom.submit(reporter,post,false,Map.of("reason","spam"))).receipt().id();
        assertThat(tx.execute(t->custom.submit(reporter,post,false,Map.of("reason","spam"))).created()).isFalse();
        long other=posts.saveAndFlush(new Post(author,"Other",PostVisibility.PUBLIC,null,Instant.now())).getId();
        assertThatThrownBy(()->tx.execute(t->custom.submit(reporter,other,false,Map.of("reason","spam"))))
            .isInstanceOfSatisfying(ErrorResponseException.class,e->{ assertThat(e.getStatusCode().value()).isEqualTo(429); assertThat(e.getHeaders().getFirst("Retry-After")).isNotBlank(); });
        jdbc.update("UPDATE post SET status='deleted' WHERE id=?",post);
        assertThatThrownBy(()->admin.unhide(post,false,"admin",Map.of("note","restore")))
            .isInstanceOfSatisfying(ErrorResponseException.class,e->assertThat(e.getStatusCode().value()).isEqualTo(409));
        admin.decide(id,"admin",Map.of("decision","hide","note","reviewed"));
        assertThat(admin.detail(id).reports()).allMatch(r->r.status().equals("dismissed") && r.decisionNote().equals("Nội dung đã bị gỡ"));
    }
    @Test void cursorRejectsOutOfRangeAndSubmicrosecondTimes() {
        for(String time:List.of("+1000000-01-01T00:00:00Z","1969-12-31T23:59:59Z","2026-12-27T00:00:00.000000001Z")) {
            String cursor=Base64.getUrlEncoder().withoutPadding().encodeToString((time+"|1").getBytes(java.nio.charset.StandardCharsets.UTF_8));
            assertThatThrownBy(()->admin.list("open",null,cursor,null)).isInstanceOfSatisfying(ErrorResponseException.class,e->assertThat(e.getStatusCode().value()).isEqualTo(400));
        }
    }
    @Test void deletionRetainsReporterNullAndTargetCascade() {
        long id=service.submit(reporter,post,false,Map.of("reason","spam")).receipt().id();
        jdbc.update("DELETE FROM member_account WHERE id=?",reporter);
        assertThat(admin.detail(id).reports().getFirst().reporter().id()).isNull();
        jdbc.update("DELETE FROM post WHERE id=?",post);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM content_report WHERE id=?",Long.class,id)).isZero();
    }
}
