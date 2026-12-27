package com.whattocook.post;

import com.whattocook.member.MemberFollowRepository;
import java.util.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.*;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.ErrorResponseException;

@Service
public class ContentReportService {
    public record Receipt(long id, String status) {}
    public record Submission(Receipt receipt, boolean created) {}
    private final PostRepository posts;
    private final MemberFollowRepository follows;
    private final NamedParameterJdbcTemplate jdbc;
    private final ReportRateLimiter limiter;
    private final int maxOpen;
    public ContentReportService(PostRepository posts,MemberFollowRepository follows,NamedParameterJdbcTemplate jdbc,
            ReportRateLimiter limiter,@Value("${whattocook.post.report.max-open}") int maxOpen) {
        if(maxOpen<1) throw new IllegalArgumentException("Invalid report cap");
        this.posts=posts; this.follows=follows; this.jdbc=jdbc; this.limiter=limiter; this.maxOpen=maxOpen;
    }
    static String note(Object value,boolean required) {
        if(value==null) { if(required) throw PostCommentService.invalid("INVALID_PARAMETER"); return null; }
        if(!(value instanceof String text)) throw PostCommentService.invalid("INVALID_PARAMETER");
        text=text.replace("\r\n","\n");
        if(text.codePoints().anyMatch(c->(Character.isISOControl(c)&&c!='\n'&&c!='\t') || Character.getType(c)==Character.SURROGATE)
                || text.indexOf('<')>=0 || text.indexOf('>')>=0) throw PostCommentService.invalid("INVALID_PARAMETER");
        text=text.strip();
        if(text.codePointCount(0,text.length())>500 || required&&text.isBlank()) throw PostCommentService.invalid("INVALID_PARAMETER");
        return text;
    }
    static ErrorResponseException problem(HttpStatus status,String code) {
        var pd=ProblemDetail.forStatusAndDetail(status,code); pd.setProperty("code",code);
        return new ErrorResponseException(status,pd,null);
    }
    @Transactional
    public Submission submit(long member,long target,boolean comment,Map<String,Object> input) {
        if(input==null || !Set.of("reason","note").containsAll(input.keySet()) || !(input.get("reason") instanceof String reason)
                || !Set.of("spam","abusive","inappropriate","copyright","other").contains(reason)) throw PostCommentService.invalid("INVALID_PARAMETER");
        String note=note(input.get("note"),false);
        Long post=comment?jdbc.query("SELECT post_id FROM post_comment WHERE id=:id",Map.of("id",target),rs->rs.next()?rs.getLong(1):null):target;
        if(post==null) throw PostMemberController.postNotFound();
        var p=posts.findByIdForUpdate(post).orElseThrow(PostMemberController::postNotFound);
        boolean mutual=p.getAuthorMemberId()!=null && follows.areMutualFriends(member,p.getAuthorMemberId());
        if(!PostVisibilityPolicy.canView(p.toPolicyView(),PostVisibilityPolicy.Viewer.member(member),mutual)) throw PostMemberController.postNotFound();
        Long author=p.getAuthorMemberId();
        if(comment) {
            var rows=jdbc.query("SELECT member_id,status FROM post_comment WHERE id=:id FOR UPDATE",Map.of("id",target),(rs,n)->new Object[]{rs.getObject(1,Long.class),rs.getString(2)});
            if(rows.isEmpty() || !rows.getFirst()[1].equals("visible")) throw PostMemberController.postNotFound();
            author=(Long)rows.getFirst()[0];
        }
        if(Objects.equals(author,member)) throw PostCommentService.invalid("CANNOT_REPORT_OWN");
        // Serialize one member's submissions across targets, after locking the target.
        jdbc.query("SELECT id FROM member_account WHERE id=:member FOR UPDATE",Map.of("member",member),rs->{ return rs.next(); });
        Map<String,Object> args=new HashMap<>(Map.of("member",member,"post",post,"target",target,"type",comment?"comment":"post","reason",reason));
        args.put("comment",comment?target:null); args.put("note",note);
        String same="target_type=:type AND "+(comment?"comment_id=:target":"post_id=:target");
        Long old=jdbc.query("SELECT id FROM content_report WHERE reporter_member_id=:member AND status='open' AND "+same,args,rs->rs.next()?rs.getLong(1):null);
        if(old!=null) return new Submission(new Receipt(old,"received"),false);
        long count=jdbc.queryForObject("SELECT count(*) FROM content_report WHERE reporter_member_id=:member AND status='open'",args,Long.class);
        if(count>=maxOpen) { var ex=problem(HttpStatus.TOO_MANY_REQUESTS,"TOO_MANY_OPEN_REPORTS"); ex.getHeaders().set("Retry-After","3600"); throw ex; }
        limiter.acquire(member);
        long id=jdbc.queryForObject("INSERT INTO content_report(reporter_member_id,target_type,post_id,comment_id,reason,note) VALUES(:member,:type,:post,:comment,:reason,:note) RETURNING id",args,Long.class);
        return new Submission(new Receipt(id,"received"),true);
    }
}
