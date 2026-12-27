package com.whattocook.post;
import com.whattocook.AbstractPostgresIT;
import com.whattocook.member.*;
import java.time.*; import java.util.*; import java.net.*; import java.net.http.*; import java.util.concurrent.*;
import org.junit.jupiter.api.*; import org.springframework.beans.factory.annotation.Autowired; import org.springframework.boot.test.context.SpringBootTest; import org.springframework.boot.test.web.server.LocalServerPort; import org.springframework.jdbc.core.JdbcTemplate;
import static org.assertj.core.api.Assertions.*;
@SpringBootTest(webEnvironment=SpringBootTest.WebEnvironment.RANDOM_PORT)
class CommunityQueryReplayHttpIT extends AbstractPostgresIT {
 @LocalServerPort int port; @Autowired JdbcTemplate db; @Autowired MemberAccountRepository members; @Autowired PostRepository posts; @Autowired PostCommentService comments; @Autowired org.springframework.security.crypto.password.PasswordEncoder encoder; @Autowired com.fasterxml.jackson.databind.ObjectMapper json;
 long author, reader, post; static final String PW="independent-qa-password";
 record Session(HttpClient client,String token,boolean member) {}
 HttpResponse<String> send(Session s,String method,String path,Object body) throws Exception { var b=HttpRequest.newBuilder(URI.create("http://127.0.0.1:"+port+path)); if(s!=null && s.token()!=null) b.header(s.member()?"X-MEMBER-XSRF-TOKEN":"X-XSRF-TOKEN",s.token()); b.header("Content-Type","application/json"); b.method(method,body==null?HttpRequest.BodyPublishers.noBody():HttpRequest.BodyPublishers.ofString(json.writeValueAsString(body))); return (s==null?HttpClient.newHttpClient():s.client()).send(b.build(),HttpResponse.BodyHandlers.ofString()); }
 Session login(long id,boolean member) throws Exception { var c=HttpClient.newBuilder().cookieHandler(new CookieManager(null,CookiePolicy.ACCEPT_ALL)).build(); String prefix=member?"/api/member":"/api/auth"; var pre=new Session(c,null,member); var csrf=send(pre,"GET",prefix+"/csrf",null); var session=new Session(c,json.readTree(csrf.body()).get("token").asText(),member); var response=send(session,"POST",prefix+"/login",member?Map.of("email",members.findById(id).orElseThrow().getEmailCanonical(),"password",PW):Map.of("username","admin","password",DEFAULT_IT_LOGIN_VALUE)); assertThat(response.statusCode()).as(response.body()).isEqualTo(200); return session; }
 long member() {var m=new MemberAccount(UUID.randomUUID()+"@example.test","QA Reporter","vi",Instant.now()); m.activateWithPassword(encoder.encode(PW),Instant.now()); return members.saveAndFlush(m).getId();}
 @BeforeEach void setup(){ author=member(); reader=member(); db.update("UPDATE member_account SET display_name='QA Author' WHERE id=?",author); post=posts.saveAndFlush(new Post(author,"QA secret body",PostVisibility.PUBLIC,null,Instant.now())).getId(); }
 String path(long id){return "/api/member/posts/"+id+"/report";}



 @Test void replayTask35Through37QueryContracts() throws Exception {
  var member=login(reader,true);
  long comment=comments.create(post,reader,Map.of("body","Replay child")).id();
  String token=comments.list(post,null,null,null).syncToken();
  var rows=new ArrayList<String>();
  for(String route:List.of("/api/public/feed","/api/member/feed","/api/public/members/"+author+"/posts","/api/member/members/"+author+"/posts")) {
   for(String query:List.of("size=1","=x","unknown=1","size=","size=0","size=1&size=2","cursor=bad")) {
    boolean invalid=query.startsWith("size=")&&!query.equals("size=1") || query.startsWith("cursor=");
    checkReplay(rows,member,"GET",route,query,null,invalid?400:200,invalid?"VALIDATION_FAILED":"");
   }
  }
  for(String query:List.of("=x","unknown=1","size=","size=1&size=2","since=bad")) {
   checkReplay(rows,member,"GET","/api/member/members/"+author+"/relation",query,null,200,"");
   checkReplay(rows,member,"PUT","/api/member/posts/"+post+"/reaction",query,Map.of("kind","like"),200,"");
   checkReplay(rows,member,"GET","/api/public/posts/"+post+"/reactions",query,null,200,"");
   checkReplay(rows,member,"DELETE","/api/member/posts/"+post+"/reaction",query,null,204,"");
  }
  for(String prefix:List.of("/api/public","/api/member")) {
   String route=prefix+"/posts/"+post+"/comments";
   boolean baseline=Boolean.getBoolean("replay.baseline");
   checkReplay(rows,member,"GET",route,"=x",null,baseline?200:400,baseline?"":"INVALID_PARAMETER");
   checkReplay(rows,member,"GET",route,"size=1",null,200,"");
   checkReplay(rows,member,"GET",route+"/changes","since="+token,null,200,"");
   for(String query:List.of("unknown=1","size=","size=1&size=2","cursor=bad"))
    checkReplay(rows,member,"GET",route,query,null,400,"INVALID_PARAMETER");
   checkReplay(rows,member,"GET",route+"/changes","since=bad",null,400,"INVALID_PARAMETER");
  }
  for(String query:List.of("unknown=1","size=","since=bad","body=a&body=b")) {
   checkReplay(rows,member,"POST","/api/member/posts/"+post+"/comments",query,Map.of("body","Rejected"),400,"INVALID_PARAMETER");
   checkReplay(rows,member,"PATCH","/api/member/comments/"+comment,query,Map.of("body","Rejected"),400,"INVALID_PARAMETER");
   checkReplay(rows,member,"DELETE","/api/member/comments/"+comment,query,null,400,"INVALID_PARAMETER");
   checkReplay(rows,member,"POST","/api/member/posts/"+post+"/typing",query,Map.of(),400,"INVALID_PARAMETER");
  }
  checkReplay(rows,member,"POST","/api/member/posts/"+post+"/comments","",Map.of("body","Created"),201,"");
  checkReplay(rows,member,"PATCH","/api/member/comments/"+comment,"",Map.of("body","Edited"),200,"");
  checkReplay(rows,member,"POST","/api/member/posts/"+post+"/typing","",Map.of(),204,"");
  checkReplay(rows,member,"DELETE","/api/member/comments/"+comment,"",null,204,"");
  assertThat(rows.size()).isGreaterThanOrEqualTo(40);
  String output=System.getProperty("replay.output");
  if(output!=null) java.nio.file.Files.write(java.nio.file.Path.of(output),rows);
 }
 void checkReplay(List<String> rows,Session session,String method,String route,String query,Object body,int status,String code) throws Exception {
  var response=send(route.contains("/public/")?null:session,method,route+(query.isEmpty()?"":"?"+query),body);
  assertThat(response.statusCode()).as(method+" "+route+"?"+query+" "+response.body()).isEqualTo(status);
  String actual=status>=400?json.readTree(response.body()).path("code").asText():"";
  assertThat(actual).isEqualTo(code);
  rows.add(method+" "+route.replaceAll("/[0-9]+","/{id}")+"?"+(query.startsWith("since=")&&status==200?"since={token}":query)+" | "+status+" | "+actual);
 }
}
