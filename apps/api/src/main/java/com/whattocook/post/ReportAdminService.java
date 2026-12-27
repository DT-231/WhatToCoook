package com.whattocook.post;

import com.whattocook.audit.AuditService;
import java.time.Instant;
import java.nio.charset.StandardCharsets;
import java.util.*;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class ReportAdminService {
    public record Target(long postId,Long commentId,String excerpt,String authorDisplayName,String visibility,String contentStatus) {}
    public record Item(long id,String targetType,String reason,Instant createdAt,String status,long reporterCount,Target target) {}
    public record Page(List<Item> items,String nextCursor,boolean hasMore) {}
    public record Reporter(Long id,String displayName) {}
    public record Report(long id,String reason,String note,String status,Instant createdAt,Reporter reporter,Instant resolvedAt,String resolvedBy,String decisionNote) {}
    public record Decision(String actor,String action,String detail,Instant createdAt) {}
    public record Detail(Item report,String body,List<Report> reports,List<Decision> decisions) {}
    private record Key(long post,Long comment) {}
    private final NamedParameterJdbcTemplate jdbc;
    private final PostRepository posts;
    private final ContentReportRepository reports;
    private final AuditService audit;
    private final PostCommentService comments;
    public ReportAdminService(NamedParameterJdbcTemplate jdbc,PostRepository posts,ContentReportRepository reports,AuditService audit,PostCommentService comments) {
        this.jdbc=jdbc; this.posts=posts; this.reports=reports; this.audit=audit; this.comments=comments;
    }
    private static final String SELECT="""
        SELECT r.id,r.target_type,r.reason,r.created_at,r.status,r.post_id,r.comment_id,
        coalesce(c.body,p.body) AS body,CASE WHEN r.target_type='comment' THEN cm.display_name ELSE pm.display_name END AS author,
        p.visibility,CASE WHEN r.target_type='post' THEN p.status ELSE c.status END AS content_status,
        (SELECT count(*) FROM content_report x WHERE x.status='open' AND x.post_id=r.post_id
          AND x.comment_id IS NOT DISTINCT FROM r.comment_id) AS reporter_count
        FROM content_report r JOIN post p ON p.id=r.post_id
        LEFT JOIN post_comment c ON c.id=r.comment_id
        LEFT JOIN member_account pm ON pm.id=p.author_member_id
        LEFT JOIN member_account cm ON cm.id=c.member_id
        """;
    private Item item(java.sql.ResultSet rs) throws java.sql.SQLException {
        String body=rs.getString("body");
        String excerpt=body.substring(0,body.offsetByCodePoints(0,Math.min(200,body.codePointCount(0,body.length()))));
        return new Item(rs.getLong("id"),rs.getString("target_type"),rs.getString("reason"),rs.getTimestamp("created_at").toInstant(),rs.getString("status"),rs.getLong("reporter_count"),
            new Target(rs.getLong("post_id"),rs.getObject("comment_id",Long.class),excerpt,rs.getString("author"),rs.getString("visibility"),rs.getString("content_status")));
    }
    private Key key(long id) {
        return jdbc.query("SELECT post_id,comment_id FROM content_report WHERE id=:id",Map.of("id",id),rs->{
            if(!rs.next()) throw PostMemberController.postNotFound();
            return new Key(rs.getLong(1),rs.getObject(2,Long.class)); });
    }
    private Post lock(Key key) {
        var post=posts.findByIdForUpdate(key.post).orElseThrow(PostMemberController::postNotFound);
        if(key.comment!=null) jdbc.query("SELECT id FROM post_comment WHERE id=:id FOR UPDATE",Map.of("id",key.comment),rs->{ return rs.next(); });
        return post;
    }
    private void access(Post post) {
        if(PostVisibilityPolicy.access(post.toPolicyView(),PostVisibilityPolicy.Viewer.admin(),false,reports.existsReportForPost(post.getId()))!=PostVisibilityPolicy.Access.FULL)
            throw PostMemberController.postNotFound();
    }
    private static String token(Item item) {
        return Base64.getUrlEncoder().withoutPadding().encodeToString((item.createdAt()+"|"+item.id()).getBytes(StandardCharsets.UTF_8));
    }
    @Transactional(readOnly=true)
    public Page list(String status,String type,String cursor,String size) {
        status=status==null?"open":status;
        if(!Set.of("open","dismissed","actioned").contains(status) || type!=null&&!Set.of("post","comment").contains(type)) throw PostCommentService.invalid("INVALID_PARAMETER");
        int limit=20;
        if(size!=null) { if(!size.matches("[1-9][0-9]?") || Integer.parseInt(size)>50) throw PostCommentService.invalid("INVALID_PARAMETER"); limit=Integer.parseInt(size); }
        var args=new HashMap<String,Object>(Map.of("status",status,"limit",limit+1));
        String where=" WHERE r.status=:status";
        if(type!=null) { where+=" AND r.target_type=:type"; args.put("type",type); }
        boolean open=status.equals("open");
        if(cursor!=null) try {
            if(!cursor.matches("[A-Za-z0-9_-]{1,256}")) throw new IllegalArgumentException();
            String[] parts=new String(Base64.getUrlDecoder().decode(cursor),StandardCharsets.UTF_8).split("\\|",-1);
            if(parts.length!=2) throw new IllegalArgumentException();
            Instant time=Instant.parse(parts[0]); long id=Long.parseLong(parts[1]);
            if(time.getEpochSecond()<0 || time.getEpochSecond()>253402300799L || time.getNano()%1000!=0) throw new IllegalArgumentException();
            String canonical=Base64.getUrlEncoder().withoutPadding().encodeToString((time+"|"+id).getBytes(StandardCharsets.UTF_8));
            if(id<=0 || !canonical.equals(cursor)) throw new IllegalArgumentException();
            args.put("time",java.sql.Timestamp.from(time)); args.put("id",id);
            where+=" AND (r.created_at,r.id) "+(open?">":"<")+" (:time,:id)";
        } catch(RuntimeException ex) { throw PostCommentService.invalid("INVALID_PARAMETER"); }
        var found=jdbc.query(SELECT+where+" ORDER BY r.created_at "+(open?"ASC":"DESC")+",r.id "+(open?"ASC":"DESC")+" LIMIT :limit",args,(rs,n)->item(rs));
        boolean more=found.size()>limit; var items=List.copyOf(found.subList(0,Math.min(limit,found.size())));
        return new Page(items,more?token(items.getLast()):null,more);
    }
    @Transactional(readOnly=true)
    public Detail detail(long id) {
        var key=key(id); var post=posts.findById(key.post).orElseThrow(PostMemberController::postNotFound);
        // Deleted targets remain reviewable as report history, without granting public access.
        if(post.getStatus()!=PostStatus.DELETED) access(post);
        var item=jdbc.query(SELECT+" WHERE r.id=:id",Map.of("id",id),(rs,n)->item(rs)).getFirst();
        String body=key.comment==null?post.getBody():jdbc.queryForObject("SELECT body FROM post_comment WHERE id=:id",Map.of("id",key.comment),String.class);
        var args=new HashMap<String,Object>(); args.put("post",key.post); args.put("comment",key.comment);
        var all=jdbc.query("""
            SELECT r.*,m.display_name FROM content_report r LEFT JOIN member_account m ON m.id=r.reporter_member_id
            WHERE r.post_id=:post AND r.comment_id IS NOT DISTINCT FROM CAST(:comment AS bigint) ORDER BY r.created_at,r.id
            """,args,(rs,n)->new Report(rs.getLong("id"),rs.getString("reason"),rs.getString("note"),rs.getString("status"),rs.getTimestamp("created_at").toInstant(),
                new Reporter(rs.getObject("reporter_member_id",Long.class),rs.getString("display_name")==null?"tài khoản đã xóa":rs.getString("display_name")),
                rs.getTimestamp("resolved_at")==null?null:rs.getTimestamp("resolved_at").toInstant(),rs.getString("resolved_by"),rs.getString("decision_note")));
        var history=jdbc.query("SELECT actor,action,detail,created_at FROM audit_log WHERE target_type=:type AND target_id=:target AND action IN ('report.hide','report.dismiss','report.unhide') ORDER BY created_at,id",
            Map.of("type",key.comment==null?"post":"comment","target",Long.toString(key.comment==null?key.post:key.comment)),
            (rs,n)->new Decision(rs.getString("actor"),rs.getString("action"),rs.getString("detail"),rs.getTimestamp("created_at").toInstant()));
        return new Detail(item,body,all,history);
    }
    @Transactional
    public void decide(long id,String actor,Map<String,Object> input) {
        if(input==null || !Set.of("decision","note").containsAll(input.keySet()) || !(input.get("decision") instanceof String decision)
            || !Set.of("hide","dismiss").contains(decision)) throw PostCommentService.invalid("INVALID_PARAMETER");
        String note=ContentReportService.note(input.get("note"),decision.equals("hide"));
        var key=key(id); var post=lock(key);
        String state=jdbc.queryForObject("SELECT status FROM content_report WHERE id=:id FOR UPDATE",Map.of("id",id),String.class);
        if(!state.equals("open")) throw ContentReportService.problem(HttpStatus.CONFLICT,"ALREADY_DECIDED");
        boolean deleted=post.getStatus()==PostStatus.DELETED;
        if(key.comment!=null) deleted|="deleted".equals(jdbc.queryForObject("SELECT status FROM post_comment WHERE id=:id",Map.of("id",key.comment),String.class));
        if(deleted) { decision="dismiss"; note="Nội dung đã bị gỡ"; } else access(post);
        if(decision.equals("hide")) {
            if(key.comment==null) post.hide(note,Instant.now());
            else jdbc.update("UPDATE post_comment SET status='hidden' WHERE id=:id",Map.of("id",key.comment));
        }
        Map<String,Object> args=new HashMap<>(Map.of("post",key.post,"actor",actor,"status",decision.equals("hide")?"actioned":"dismissed"));
        args.put("comment",key.comment); args.put("note",note);
        jdbc.update("UPDATE content_report SET status=:status,resolved_at=clock_timestamp(),resolved_by=:actor,decision_note=:note WHERE post_id=:post AND comment_id IS NOT DISTINCT FROM CAST(:comment AS bigint) AND status='open'",args);
        comments.invalidatePublicPolls(key.post);
        audit.record(actor,"report."+decision,key.comment==null?"post":"comment",Long.toString(key.comment==null?key.post:key.comment),"reportId="+id+"; note="+note);
    }
    @Transactional
    public void unhide(long id,boolean comment,String actor,Map<String,Object> input) {
        if(input==null || !input.keySet().equals(Set.of("note"))) throw PostCommentService.invalid("INVALID_PARAMETER");
        String note=ContentReportService.note(input.get("note"),true);
        Long postId=comment?jdbc.query("SELECT post_id FROM post_comment WHERE id=:id",Map.of("id",id),rs->rs.next()?rs.getLong(1):null):id;
        if(postId==null) throw PostMemberController.postNotFound();
        var key=new Key(postId,comment?id:null); var post=lock(key);
        if(!comment && post.getStatus()!=PostStatus.HIDDEN
                && (post.getVisibility()==PostVisibility.PUBLIC || reports.existsReportForPost(postId)))
            throw ContentReportService.problem(HttpStatus.CONFLICT,"NOT_HIDDEN");
        access(post);
        if(comment) {
            String status=jdbc.queryForObject("SELECT status FROM post_comment WHERE id=:id",Map.of("id",id),String.class);
            if(!status.equals("hidden")) throw ContentReportService.problem(HttpStatus.CONFLICT,"NOT_HIDDEN");
            jdbc.update("UPDATE post_comment SET status='visible' WHERE id=:id",Map.of("id",id));
        } else {
            if(post.getStatus()!=PostStatus.HIDDEN) throw ContentReportService.problem(HttpStatus.CONFLICT,"NOT_HIDDEN");
            post.unhide(Instant.now());
        }
        comments.invalidatePublicPolls(postId);
        audit.record(actor,"report.unhide",comment?"comment":"post",Long.toString(id),note);
    }
}
