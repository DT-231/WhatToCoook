package com.whattocook.post;

import java.time.*;
import java.util.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.*;

@Component
public class ReportRateLimiter {
    private record Entry(Instant time) {}
    private final Map<Long,List<Entry>> entries = new HashMap<>();
    private final Clock clock;
    private final int hourly, daily, maxMembers;
    public ReportRateLimiter(Clock clock,
            @Value("${whattocook.post.report.per-hour}") int hourly,
            @Value("${whattocook.post.report.per-day}") int daily,
            @Value("${whattocook.post.report.max-tracked-members}") int maxMembers) {
        if(hourly<1 || daily<1 || maxMembers<1) throw new IllegalArgumentException("Invalid report limits");
        this.clock=clock; this.hourly=hourly; this.daily=daily; this.maxMembers=maxMembers;
    }
    public synchronized void acquire(long member) {
        if(!TransactionSynchronizationManager.isSynchronizationActive()) throw new IllegalStateException("Transaction required");
        Instant now=clock.instant();
        entries.values().forEach(list->list.removeIf(e->!e.time.isAfter(now.minus(Duration.ofDays(1)))));
        entries.values().removeIf(List::isEmpty);
        var list=entries.get(member);
        if(list==null) {
            if(entries.size()>=maxMembers) throw PostQuerySupport.tooManyRequests(3600);
            list=new ArrayList<>(); entries.put(member,list);
        }
        var hour=list.stream().filter(e->e.time.isAfter(now.minus(Duration.ofHours(1)))).toList();
        long retry=0;
        if(hour.size()>=hourly) retry=Math.max(1,Duration.between(now,hour.getFirst().time.plus(Duration.ofHours(1))).toSeconds()+1);
        if(list.size()>=daily) retry=Math.max(retry,Duration.between(now,list.getFirst().time.plus(Duration.ofDays(1))).toSeconds()+1);
        if(retry>0) throw PostQuerySupport.tooManyRequests(retry);
        Entry entry=new Entry(now); list.add(entry);
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override public void afterCompletion(int status) {
                if(status!=STATUS_COMMITTED) synchronized(ReportRateLimiter.this) {
                    var current=entries.get(member); if(current!=null) current.removeIf(e->e==entry);
                }
            }
        });
    }
}
