package com.whattocook.post;

import java.time.*;
import java.util.*;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

@Component
public class PostCommentTyping {
    public record Snapshot(int count,List<String> names, @com.fasterxml.jackson.annotation.JsonIgnore String fingerprint) {}
    private record Entry(String name,Instant sent) {}
    private final Map<Long,Map<Long,Entry>> posts=new TreeMap<>();
    private final Clock clock;
    public PostCommentTyping(Clock clock) { this.clock=clock; }
    @Scheduled(fixedDelay=8000)
    public synchronized void purge() {
        Instant cutoff=clock.instant().minusSeconds(8);
        posts.values().forEach(m->m.values().removeIf(e->!e.sent.isAfter(cutoff)));
        posts.values().removeIf(Map::isEmpty);
    }
    public synchronized void heartbeat(long post,long member,String name) {
        purge();
        var members=posts.get(post);
        if(members==null) { if(posts.size()>=10000) return; members=new TreeMap<>(); posts.put(post,members); }
        var entry=members.get(member);
        if(entry!=null && entry.sent.plusSeconds(3).isAfter(clock.instant())) return;
        if(entry==null && members.size()>=50) return;
        members.put(member,new Entry(name,clock.instant()));
    }
    public synchronized void remove(long post,long member) { var members=posts.get(post); if(members!=null) { members.remove(member); if(members.isEmpty()) posts.remove(post); } }
    public synchronized Snapshot snapshot(long post,Long viewer) {
        purge(); var members=posts.getOrDefault(post,Map.of());
        var entries=members.entrySet().stream().filter(e->!Objects.equals(e.getKey(),viewer)).toList();
        return new Snapshot(entries.size(),entries.stream().limit(3).map(e->e.getValue().name).toList(), entries.stream().map(e->e.getKey()+":"+e.getValue().name).toList().toString());
    }
}
