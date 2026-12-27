package com.whattocook.post;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.whattocook.member.MemberFollowRepository;
import java.nio.charset.StandardCharsets;
import java.time.*;
import java.util.*;
import org.springframework.http.*;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.ErrorResponseException;

@Service
public class PostCommentService {
    public record Author(long id, String displayName) {}
    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record CommentDto(long id, Author author, String body, Instant createdAt, Instant updatedAt,
                             @JsonInclude(JsonInclude.Include.ALWAYS) Instant editedAt, Boolean mine) {}
    public record Removed(long id, String status) {}
    public record Page(List<CommentDto> items, String nextCursor, boolean hasMore, long total, String syncToken) {}
    public record Changes(List<Object> changes, String syncToken, boolean resync, PostCommentTyping.Snapshot typing) {}
    public record Poll(Changes body, String etag) {}
    private record Row(long id, Long member, String name, String body, String status, Instant created, Instant updated, Instant edited) {
        CommentDto dto(Long viewer) { return new CommentDto(id, new Author(member, name), body, created, updated, edited, viewer == null ? null : viewer.equals(member)); }
    }
    private record Cursor(Instant time, long id) {}
    private record CacheKey(long post, String since) {}
    private record CachedPoll(Poll poll, long expires) {}
    private final Map<CacheKey,CachedPoll> publicPolls = new LinkedHashMap<>();
    private final PostRepository posts;
    private final MemberFollowRepository follows;
    private final NamedParameterJdbcTemplate jdbc;
    private final PostCommentTyping typing;
    private final PostCommentRateLimiter limiter;
    private static final String SELECT = "SELECT c.*,m.display_name FROM post_comment c LEFT JOIN member_account m ON m.id=c.member_id ";
    public PostCommentService(PostRepository posts, MemberFollowRepository follows, NamedParameterJdbcTemplate jdbc,
                              PostCommentTyping typing, PostCommentRateLimiter limiter) {
        this.posts=posts; this.follows=follows; this.jdbc=jdbc; this.typing=typing; this.limiter=limiter;
    }
    static ErrorResponseException invalid(String code) {
        var pd=ProblemDetail.forStatusAndDetail(HttpStatus.BAD_REQUEST, "Invalid comment request"); pd.setProperty("code",code);
        return new ErrorResponseException(HttpStatus.BAD_REQUEST,pd,null);
    }
    static String validate(Map<String,Object> input) {
        if(input==null || input.size()!=1 || !(input.get("body") instanceof String)) throw invalid("INVALID_PARAMETER");
        String body=((String)input.get("body")).replace("\r\n","\n");
        if(body.codePoints().anyMatch(cp -> Character.isISOControl(cp) && cp!='\n' && cp!='\t')) throw invalid("INVALID_PARAMETER");
        body=body.strip();
        if(body.isBlank()) throw invalid("COMMENT_EMPTY");
        if(body.codePointCount(0,body.length())>1000) throw invalid("COMMENT_TOO_LONG");
        if(body.codePoints().anyMatch(cp -> (Character.isISOControl(cp) && cp!='\n' && cp!='\t') || Character.getType(cp)==Character.SURROGATE)) throw invalid("INVALID_PARAMETER");
        // Plain text only: reject markup delimiters rather than parsing or stripping HTML.
        if(body.indexOf('<')>=0 || body.indexOf('>')>=0) throw invalid("INVALID_PARAMETER");
        int empty=0;
        for(String line:body.split("\n",-1)) { empty=line.isBlank()?empty+1:0; if(empty>20) throw invalid("INVALID_PARAMETER"); }
        return body;
    }
    private void access(long post, Long viewer) {
        var p=posts.findByIdForUpdate(post).orElseThrow(PostMemberController::postNotFound);
        boolean mutual=viewer!=null && p.getAuthorMemberId()!=null && follows.areMutualFriends(viewer,p.getAuthorMemberId());
        if(!PostVisibilityPolicy.canView(p.toPolicyView(),viewer==null?PostVisibilityPolicy.Viewer.guest():PostVisibilityPolicy.Viewer.member(viewer),mutual)) throw PostMemberController.postNotFound();
    }
    private List<Row> rows(String sql, Map<String,?> params) {
        return jdbc.query(SELECT+sql,params,(rs,n)->new Row(rs.getLong("id"),rs.getObject("member_id",Long.class),rs.getString("display_name"),rs.getString("body"),rs.getString("status"),rs.getTimestamp("created_at").toInstant(),rs.getTimestamp("updated_at").toInstant(),rs.getTimestamp("edited_at")==null?null:rs.getTimestamp("edited_at").toInstant()));
    }
    private Instant now() { return jdbc.queryForObject("SELECT clock_timestamp()",Map.of(),java.sql.Timestamp.class).toInstant(); }
    private String syncToken(long post,Instant emptyWatermark) {
        return jdbc.query("SELECT updated_at,id FROM post_comment WHERE post_id=:post ORDER BY updated_at DESC,id DESC LIMIT 1",Map.of("post",post),rs->rs.next()?token(rs.getTimestamp(1).toInstant(),rs.getLong(2)):token(emptyWatermark,0));
    }
    private static String token(Instant time,long id) { return Base64.getUrlEncoder().withoutPadding().encodeToString((time.getEpochSecond()+":"+time.getNano()/1000+":"+id).getBytes(StandardCharsets.US_ASCII)); }
    private static Cursor decode(String raw) {
        try {
            if(raw==null || !raw.matches("[A-Za-z0-9_-]{1,256}")) throw new IllegalArgumentException();
            String[] parts=new String(Base64.getUrlDecoder().decode(raw),StandardCharsets.US_ASCII).split(":",-1);
            if(parts.length!=3) throw new IllegalArgumentException();
            long sec=Long.parseLong(parts[0]), micros=Long.parseLong(parts[1]), id=Long.parseLong(parts[2]);
            if(sec<0 || sec>253402300799L || micros<0 || micros>999999 || id<0) throw new IllegalArgumentException();
            Instant time=Instant.ofEpochSecond(sec,micros*1000);
            if(!token(time,id).equals(raw)) throw new IllegalArgumentException();
            return new Cursor(time,id);
        } catch(RuntimeException ex) { throw invalid("INVALID_PARAMETER"); }
    }
    @Transactional
    public Page list(long post,Long viewer,String cursor,String size) {
        int limit=20;
        if(size!=null) { if(!size.matches("[1-9][0-9]{0,2}") || Integer.parseInt(size)>50) throw invalid("INVALID_PARAMETER"); limit=Integer.parseInt(size); }
        Cursor c=cursor==null?null:decode(cursor);
        if(c!=null && c.id<=0) throw invalid("INVALID_PARAMETER");
        access(post,viewer);
        Instant watermark=now();
        Map<String,Object> params=new HashMap<>(Map.of("post",post,"limit",limit+1));
        String after="";
        if(c!=null) { params.put("time",java.sql.Timestamp.from(c.time)); params.put("id",c.id); after=" AND (c.created_at,c.id) > (:time,:id)"; }
        var found=rows("WHERE c.post_id=:post AND c.status='visible'"+after+" ORDER BY c.created_at,c.id LIMIT :limit",params);
        boolean more=found.size()>limit;
        var page=found.subList(0,Math.min(limit,found.size()));
        Row last=page.isEmpty()?null:page.getLast();
        long total=jdbc.queryForObject("SELECT count(*) FROM post_comment WHERE post_id=:post AND status='visible'",Map.of("post",post),Long.class);
        return new Page(page.stream().map(r->r.dto(viewer)).toList(),more?token(last.created,last.id):null,more,total,syncToken(post,watermark));
    }
    @Transactional
    public CommentDto create(long post,long viewer,Map<String,Object> input) {
        String body=validate(input); access(post,viewer); limiter.create(viewer);

        Long id=jdbc.queryForObject("INSERT INTO post_comment(post_id,member_id,body,status) VALUES(:post,:member,:body,'visible') RETURNING id",Map.of("post",post,"member",viewer,"body",body),Long.class);
        typing.remove(post,viewer);
        return rows("WHERE c.id=:id",Map.of("id",id)).getFirst().dto(viewer);
    }
    @Transactional
    public CommentDto mutate(long id,long viewer,Map<String,Object> input,boolean delete) {
        String body=delete?null:validate(input);
        Long post=jdbc.query("SELECT post_id FROM post_comment WHERE id=:id",Map.of("id",id),rs->rs.next()?rs.getLong(1):null);
        if(post==null) throw PostMemberController.postNotFound();
        access(post,viewer); // Lock order: post first, then comment.
        var row=rows("WHERE c.id=:id FOR UPDATE OF c",Map.of("id",id)).getFirst();
        if(!Objects.equals(row.member,viewer) || row.status.equals("hidden") || (!delete && row.status.equals("deleted"))) throw PostMemberController.postNotFound();
        limiter.edit(viewer);

        if(delete) { if(!row.status.equals("deleted")) jdbc.update("UPDATE post_comment SET status='deleted' WHERE id=:id",Map.of("id",id)); return null; }
        jdbc.update("UPDATE post_comment SET body=:body,edited_at=clock_timestamp() WHERE id=:id",Map.of("body",body,"id",id));
        return rows("WHERE c.id=:id",Map.of("id",id)).getFirst().dto(viewer);
    }
    @Transactional
    public Poll changes(long post,Long viewer,String since,long reader) {
        return changes(post,viewer,since,reader,false);
    }
    @Transactional
    public Poll changes(long post,Long viewer,String since,long reader,boolean cache) {
        Cursor c=decode(since); access(post,viewer);
        CacheKey key=new CacheKey(post,since);
        if(viewer==null) {
            limiter.publicRead(post);
            synchronized(publicPolls) {
                publicPolls.values().removeIf(v->v.expires()<=System.nanoTime());
                var cached=publicPolls.get(key);
                if(cache && cached!=null) return cached.poll();
            }
        } else limiter.read(viewer);
        Instant watermark=now();
        boolean resync=c.time.isBefore(watermark.minus(Duration.ofHours(24))) || c.time.isAfter(watermark);
        // 5-second overlap catches late commits; consumers dedupe by id + updatedAt.
        var found=resync?List.<Row>of():rows("WHERE c.post_id=:post AND c.updated_at > :since ORDER BY c.updated_at,c.id LIMIT 101",Map.of("post",post,"since",java.sql.Timestamp.from(c.time.minusSeconds(5))));
        resync=resync || found.size()>100;
        List<Object> changes=new ArrayList<>();
        if(!resync) for(var r:found) changes.add(r.status.equals("visible")?r.dto(viewer):new Removed(r.id,"removed"));
        var active=typing.snapshot(post,viewer);
        String state=jdbc.queryForObject("SELECT COALESCE(max(updated_at)::text,'') || ':' || count(*) FROM post_comment WHERE post_id=:post",Map.of("post",post),String.class);
        String etag="W/\""+digest(state+":"+active.fingerprint())+"\"";
        var poll=new Poll(new Changes(changes,syncToken(post,watermark),resync,active),etag);
        if(cache && viewer==null) synchronized(publicPolls) {
            if(publicPolls.size()>=1000) publicPolls.remove(publicPolls.keySet().iterator().next());
            publicPolls.put(key,new CachedPoll(poll,System.nanoTime()+Duration.ofSeconds(2).toNanos()));
        }
        return poll;
    }
    void invalidatePublicPolls(long post) {
        synchronized(publicPolls) { publicPolls.keySet().removeIf(key->key.post()==post); }
    }
    private static String digest(String value) {
        try { return HexFormat.of().formatHex(java.security.MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8))); }
        catch(java.security.NoSuchAlgorithmException ex) { throw new IllegalStateException(ex); }
    }
    @Transactional
    public void heartbeat(long post,long viewer) { access(post,viewer); String name=jdbc.queryForObject("SELECT display_name FROM member_account WHERE id=:id",Map.of("id",viewer),String.class); typing.heartbeat(post,viewer,name); }
}
