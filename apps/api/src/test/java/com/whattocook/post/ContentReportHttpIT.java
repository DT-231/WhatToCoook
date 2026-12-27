package com.whattocook.post;
import com.whattocook.member.*;
import java.time.*; import java.util.*; import java.net.*; import java.net.http.*; import java.util.concurrent.*;
import org.junit.jupiter.api.*; import org.springframework.beans.factory.annotation.Autowired; import org.springframework.boot.test.context.SpringBootTest; import org.springframework.boot.test.web.server.LocalServerPort; import org.springframework.jdbc.core.JdbcTemplate;
import static org.assertj.core.api.Assertions.*;
@SpringBootTest(webEnvironment=SpringBootTest.WebEnvironment.RANDOM_PORT)
class ContentReportHttpIT extends CommunityFixtureIT {
 @LocalServerPort int port; @Autowired JdbcTemplate db; @Autowired MemberAccountRepository members; @Autowired PostRepository posts; @Autowired ContentReportService reports; @Autowired ReportAdminService admin; @Autowired PostCommentService comments; @Autowired org.springframework.security.crypto.password.PasswordEncoder encoder; @Autowired com.fasterxml.jackson.databind.ObjectMapper json;
 long author, reader, post; static final String PW="independent-qa-password";
 record Session(HttpClient client,String token,boolean member) {}
 HttpResponse<String> send(Session s,String method,String path,Object body) throws Exception { var b=HttpRequest.newBuilder(URI.create("http://127.0.0.1:"+port+path)); if(s!=null && s.token()!=null) b.header(s.member()?"X-MEMBER-XSRF-TOKEN":"X-XSRF-TOKEN",s.token()); b.header("Content-Type","application/json"); b.method(method,body==null?HttpRequest.BodyPublishers.noBody():HttpRequest.BodyPublishers.ofString(json.writeValueAsString(body))); return (s==null?HttpClient.newHttpClient():s.client()).send(b.build(),HttpResponse.BodyHandlers.ofString()); }
 Session login(long id,boolean member) throws Exception { var c=HttpClient.newBuilder().cookieHandler(new CookieManager(null,CookiePolicy.ACCEPT_ALL)).build(); String prefix=member?"/api/member":"/api/auth"; var pre=new Session(c,null,member); var csrf=send(pre,"GET",prefix+"/csrf",null); var session=new Session(c,json.readTree(csrf.body()).get("token").asText(),member); var response=send(session,"POST",prefix+"/login",member?Map.of("email",members.findById(id).orElseThrow().getEmailCanonical(),"password",PW):Map.of("username","admin","password",DEFAULT_IT_LOGIN_VALUE)); assertThat(response.statusCode()).as(response.body()).isEqualTo(200); return session; }
 long member() {var m=new MemberAccount(UUID.randomUUID()+"@example.test","QA Reporter","vi",Instant.now()); m.activateWithPassword(encoder.encode(PW),Instant.now()); return members.saveAndFlush(m).getId();}
 @BeforeEach void setup(){ author=member(); reader=member(); db.update("UPDATE member_account SET display_name='QA Author' WHERE id=?",author); post=posts.saveAndFlush(new Post(author,"QA secret body "+author,PostVisibility.PUBLIC,null,Instant.now())).getId(); }
 String path(long id){return "/api/member/posts/"+id+"/report";}


 @Test void rawQueriesRejectedAcrossEveryReportRoute() throws Exception {
  var a=login(0,false); var m=login(reader,true);
  for(String path:List.of("/api/admin/reports","/api/admin/reports/1","/api/admin/reports/1/decision","/api/admin/posts/1/unhide","/api/admin/comments/1/unhide",path(post),"/api/member/comments/1/report","/api/public/posts/1/comments","/api/public/posts/1/comments/changes")) {
   boolean write=path.endsWith("decision")||path.endsWith("unhide")||path.endsWith("report");
   for(String query:List.of("=x","&","&size=1","a","status=open&=","status=open&status=open","x=1","size=1&","status=open&%73tatus=open")) {
    var r=send(path.contains("/admin/")?a:path.contains("/member/")?m:null,write?"POST":"GET",path+"?"+query,write?Map.of("reason","spam"):null);
    assertThat(r.statusCode()).as(path+"?"+query+" "+r.body()).isEqualTo(400);
    assertThat(json.readTree(r.body()).path("errors").isArray()).isTrue();
    assertThat(r.body()).contains("INVALID_PARAMETER");
   }
  }
  for(String q:List.of("size=","size=51","cursor=","status=bad","type=bad")) assertThat(send(a,"GET","/api/admin/reports?"+q,null).statusCode()).isEqualTo(400);
 }
 @Test void inaccessibleReportsHaveIdenticalBodyAndStableHeaders() throws Exception {
  var m=login(reader,true); var c=comments.create(post,author,Map.of("body","child"));
  var missing=send(m,"POST",path(999999999),Map.of("reason","spam"));
  for(String visibility:List.of("friends","private","public")) for(String status:List.of("published","hidden","deleted")) {
   if(visibility.equals("public")&&status.equals("published")) continue;
   db.update("UPDATE post SET visibility=?,status=? WHERE id=?",visibility,status,post);
   for(String target:List.of(path(post),"/api/member/comments/"+c.id()+"/report","/api/member/comments/999999999/report")) {
    var r=send(m,"POST",target,Map.of("reason","spam")); assertThat(r.statusCode()).isEqualTo(404);
    assertThat(json.readTree(r.body())).isEqualTo(json.readTree(missing.body()));
    for(String h:List.of("content-type","cache-control","x-content-type-options","x-frame-options","vary")) assertThat(r.headers().allValues(h)).as(h).isEqualTo(missing.headers().allValues(h));
   }
  }
 }
 @Test void dismissAndUnhideNoteBoundariesAndAuditPrivacy() throws Exception {
  var a=login(0,false);
  for(int n:List.of(0,500,501)) {
   long p=posts.saveAndFlush(new Post(author,"Boundary",PostVisibility.PUBLIC,null,Instant.now())).getId();
   long id=reports.submit(reader,p,false,Map.of("reason","spam")).receipt().id();
   var r=send(a,"POST","/api/admin/reports/"+id+"/decision",Map.of("decision","dismiss","note","a".repeat(n)));
   assertThat(r.statusCode()).as(r.body()).isEqualTo(n>500?400:200);
   db.update("UPDATE post SET status='hidden' WHERE id=?",p);
   r=send(a,"POST","/api/admin/posts/"+p+"/unhide",Map.of("note","a".repeat(n)));
   assertThat(r.statusCode()).as(r.body()).isEqualTo(n==500?200:400);
  }
  String detail=db.queryForObject("SELECT string_agg(detail,' ') FROM audit_log WHERE action LIKE 'report.%' AND target_type='post' AND target_id IN (SELECT id::text FROM post WHERE author_member_id=?)",String.class,author);
  assertThat(detail).doesNotContain("QA Reporter",members.findById(reader).orElseThrow().getEmailCanonical(),"reporter_member_id","reporterId");
 }
 @Test void keysetTiesAndFriendsDetailDoNotGrantAuthorAccess() throws Exception {
  var a=login(0,false); var ids=new ArrayList<Long>();
  for(int i=0;i<3;i++) {long p=posts.saveAndFlush(new Post(author,"Friends secret",PostVisibility.PUBLIC,null,Instant.now())).getId(); ids.add(reports.submit(reader,p,false,Map.of("reason","spam")).receipt().id());db.update("UPDATE post SET visibility='friends' WHERE id=?",p);}
  db.update("UPDATE content_report SET created_at='2001-01-01T00:00:00Z' WHERE id IN (?,?,?)",ids.get(0),ids.get(1),ids.get(2));
  var actual=new ArrayList<Long>(); String cursor=""; int pages=0;
  do {
   var page=json.readTree(send(a,"GET","/api/admin/reports?size=1"+cursor,null).body());
   for(var item:page.path("items")) { long id=item.path("id").asLong(); if(ids.contains(id)) actual.add(id); }
   assertThat(++pages).isLessThan(1000);
   if(page.path("nextCursor").isNull() || page.path("nextCursor").isMissingNode()) break;
   cursor="&cursor="+page.path("nextCursor").asText();
  } while(true);
  assertThat(actual).containsExactlyElementsOf(ids);
  for(long id:ids) {
   var detail=send(a,"GET","/api/admin/reports/"+id,null);assertThat(detail.statusCode()).isEqualTo(200);assertThat(detail.body()).contains("Friends secret");
  }
  for(String visibility:List.of("friends","private")) {
   db.update("UPDATE post SET visibility=? WHERE id=?",visibility,post);
   assertThat(send(a,"GET","/api/public/posts/"+post,null).statusCode()).isEqualTo(404);
   assertThat(send(a,"GET","/api/member/posts/"+post,null).statusCode()).isEqualTo(401);
   assertThat(send(a,"PUT","/api/member/posts/"+post,Map.of("body","admin edit","visibility","public","version",0)).statusCode()).isIn(401,403);
  }
 }
 @Test void hiddenAndRestoredPublicSurfaces() throws Exception {
  var a=login(0,false);var m=login(reader,true);
  posts.saveAndFlush(new Post(author,"Profile anchor",PostVisibility.PUBLIC,null,Instant.now()));
  comments.create(post,author,Map.of("body","Restored child"));
  long id=reports.submit(reader,post,false,Map.of("reason","spam")).receipt().id();
  for(boolean hidden:List.of(true,false)) {
   assertThat(send(a,"POST",hidden?"/api/admin/reports/"+id+"/decision":"/api/admin/posts/"+post+"/unhide",hidden?Map.of("decision","hide","note","moderated"):Map.of("note","restore")).statusCode()).isEqualTo(200);
   for(String prefix:List.of("/api/public","/api/member")) {
    var viewer=prefix.endsWith("member")?m:null;
    for(String suffix:List.of("","/comments","/reactions")) assertThat(send(viewer,"GET",prefix+"/posts/"+post+suffix,null).statusCode()).isEqualTo(hidden?404:200);
    var profile=send(viewer,"GET",prefix+"/members/"+author+"/posts",null);
    assertThat(profile.statusCode()).isEqualTo(200);
    assertThat(profile.body().contains("QA secret body "+author)).isEqualTo(!hidden);
    if(viewer==null) assertThat(json.readTree(send(null,"GET",prefix+"/members/"+author,null).body()).path("publicPostCount").asLong()).isEqualTo(hidden?1:2);
   }
   var feed=send(null,"GET","/api/public/feed?size=50",null);assertThat(feed.body().contains("QA secret body "+author)).isEqualTo(!hidden);
  }
 }

 @org.springframework.test.context.bean.override.mockito.MockitoSpyBean Clock clock;
 @Autowired ReportRateLimiter reportLimiter;
 @Test void defaultDailyThirtyAndBadRequestsRefunded() throws Exception {
  var originalClock=org.springframework.test.util.ReflectionTestUtils.getField(reportLimiter,"clock");
  try {
  Instant now=Instant.now(); var m=login(reader,true);
  for(int i=0;i<35;i++) assertThat(send(m,"POST",path(post),Map.of("reason","invalid")).statusCode()).isEqualTo(400);
  for(int i=0;i<30;i++) {
   if(i%10==0 && i>0) {now=now.plus(Duration.ofMinutes(61)); org.springframework.test.util.ReflectionTestUtils.setField(reportLimiter,"clock",Clock.fixed(now,ZoneOffset.UTC));}
   long p=posts.saveAndFlush(new Post(author,"Daily quota",PostVisibility.PUBLIC,null,Instant.now())).getId();
   assertThat(send(m,"POST",path(p),Map.of("reason","spam")).statusCode()).isEqualTo(201);
  }
  now=now.plus(Duration.ofMinutes(61));org.springframework.test.util.ReflectionTestUtils.setField(reportLimiter,"clock",Clock.fixed(now,ZoneOffset.UTC));
  var r=send(m,"POST",path(post),Map.of("reason","spam"));assertThat(r.statusCode()).isEqualTo(429);assertThat(r.headers().firstValue("Retry-After")).isPresent();
  } finally { org.springframework.test.util.ReflectionTestUtils.setField(reportLimiter,"clock",originalClock); }
 }
 @Test void expiredAdminSessionIsUnauthorized() throws Exception {
  var a=login(0,false);org.mockito.Mockito.doReturn(Instant.now().plus(Duration.ofHours(9))).when(clock).instant();
  assertThat(send(a,"GET","/api/admin/reports",null).statusCode()).isEqualTo(401);
 }

 @Test void attachedRecipeSearchIdsAndDetailRestoreTogether() throws Exception {
  db.update("INSERT INTO cuisine(id,name_vi,name_en) VALUES('report-cuisine','Việt','Vietnamese') ON CONFLICT DO NOTHING");
  db.update("INSERT INTO ingredient(id,name_vi,name_en,default_available) VALUES('report-ingredient','Gạo','Rice',false) ON CONFLICT DO NOTHING");
  var owner=login(author,true);var a=login(0,false);
  String title="ReportRecipe"+author;
  var created=send(owner,"POST","/api/member/posts",Map.of("body","Recipe body","visibility","public","recipe",Map.of("title",title,"language","vi","cuisineId","report-cuisine","servings",2,"ingredients",List.of(Map.of("ingredientId","report-ingredient","amountText","2","role","main","optional",false)),"steps",List.of("Nấu chín"))));
  assertThat(created.statusCode()).as(created.body()).isEqualTo(201);
  long p=json.readTree(created.body()).path("id").asLong();
  String recipe=db.queryForObject("SELECT recipe_id FROM post WHERE id=?",String.class,p);
  long views=db.queryForObject("SELECT count(*) FROM recipe_view_dedupe WHERE recipe_id=?",Long.class,recipe);
  assertThat(send(a,"POST","/api/public/events/view",Map.of("recipeId",recipe,"sessionId","report-admin-view")).statusCode()).isEqualTo(204);
  assertThat(db.queryForObject("SELECT count(*) FROM recipe_view_dedupe WHERE recipe_id=?",Long.class,recipe)).isEqualTo(views);
  long id=reports.submit(reader,p,false,Map.of("reason","spam")).receipt().id();
  for(boolean hidden:List.of(true,false)) {
   assertThat(send(a,"POST",hidden?"/api/admin/reports/"+id+"/decision":"/api/admin/posts/"+p+"/unhide",hidden?Map.of("decision","hide","note","hide"):Map.of("note","restore")).statusCode()).isEqualTo(200);
   assertThat(send(null,"GET","/api/public/recipes/"+recipe,null).statusCode()).isEqualTo(hidden?404:200);
   assertThat(send(null,"GET","/api/public/recipes/ids",null).body().contains(recipe)).isEqualTo(!hidden);
   var match=send(null,"POST","/api/public/recipes/match",Map.of("q",title));assertThat(match.statusCode()).isEqualTo(200);assertThat(match.body().contains(recipe)).isEqualTo(!hidden);
  }
 }

 @Test void allQueueDirectionsTraverseExactTimestampTiesIncludingLastPage() throws Exception {
  var session=login(0,false);
  for(String status:List.of("open","dismissed","actioned")) {
   long reporter=member();
   var expected=new ArrayList<Long>();
   for(int i=0;i<7;i++) {
    long target=posts.saveAndFlush(new Post(author,"Queue tie",PostVisibility.PUBLIC,null,Instant.now())).getId();
    long report=reports.submit(reporter,target,false,Map.of("reason","spam")).receipt().id();
    db.update("UPDATE content_report SET status=?, decision_note='fixture', created_at='2020-01-01T00:00:00.123456Z' WHERE id=?",status,report);
    expected.add(report);
   }
   if(!status.equals("open")) Collections.reverse(expected);
   for(int repeat=0;repeat<2;repeat++) {
    var actual=new ArrayList<Long>(); String cursor=""; int pages=0;
    do {
     var response=send(session,"GET","/api/admin/reports?status="+status+"&size=2"+cursor,null);
     assertThat(response.statusCode()).as(response.body()).isEqualTo(200);
     var page=json.readTree(response.body());
     for(var item:page.path("items")) { long id=item.path("id").asLong(); if(expected.contains(id)) actual.add(id); }
     pages++;
     if(page.path("nextCursor").isNull() || page.path("nextCursor").isMissingNode()) {
      break;
     }
     cursor="&cursor="+page.path("nextCursor").asText();
     assertThat(pages).isLessThan(1000);
    } while(true);
    assertThat(actual).doesNotHaveDuplicates().containsExactlyElementsOf(expected);
   }
  }
 }
}
