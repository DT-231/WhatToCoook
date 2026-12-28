package com.whattocook.post;

import com.whattocook.post.PostQuerySupport;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

/** Giới hạn tốc độ gửi góp ý định lượng theo thành viên (T40c, OPEN: Q13), hoàn quota nếu rollback. */
@Component
public class QuantitySuggestionRateLimiter {

    private record Entry(Instant time) {}

    private final Map<Long, List<Entry>> entries = new HashMap<>();
    private final Clock clock;
    private final int hourly;
    private final int daily;
    private final int maxMembers;

    public QuantitySuggestionRateLimiter(
            Clock clock,
            @Value("${whattocook.post.quantity-suggestion.per-hour}") int hourly,
            @Value("${whattocook.post.quantity-suggestion.per-day}") int daily,
            @Value("${whattocook.post.quantity-suggestion.max-tracked-members}") int maxMembers) {
        if (hourly < 1 || daily < 1 || maxMembers < 1) {
            throw new IllegalArgumentException("Invalid quantity suggestion rate limits");
        }
        this.clock = clock;
        this.hourly = hourly;
        this.daily = daily;
        this.maxMembers = maxMembers;
    }

    public synchronized void acquire(long memberId) {
        if (!TransactionSynchronizationManager.isSynchronizationActive()) {
            throw new IllegalStateException("Transaction required");
        }
        Instant now = clock.instant();
        entries.values().forEach(list -> list.removeIf(e -> !e.time().isAfter(now.minus(Duration.ofDays(1)))));
        entries.values().removeIf(List::isEmpty);

        List<Entry> list = entries.get(memberId);
        if (list == null) {
            if (entries.size() >= maxMembers) {
                throw PostQuerySupport.tooManyRequests(3600);
            }
            list = new ArrayList<>();
            entries.put(memberId, list);
        }

        List<Entry> hour = list.stream().filter(e -> e.time().isAfter(now.minus(Duration.ofHours(1)))).toList();
        long retry = 0;
        if (hour.size() >= hourly) {
            retry = Math.max(1, Duration.between(now, hour.getFirst().time().plus(Duration.ofHours(1))).toSeconds() + 1);
        }
        if (list.size() >= daily) {
            retry = Math.max(retry, Duration.between(now, list.getFirst().time().plus(Duration.ofDays(1))).toSeconds() + 1);
        }
        if (retry > 0) {
            throw PostQuerySupport.tooManyRequests(retry);
        }

        Entry entry = new Entry(now);
        list.add(entry);
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override
            public void afterCompletion(int status) {
                if (status != STATUS_COMMITTED) {
                    synchronized (QuantitySuggestionRateLimiter.this) {
                        List<Entry> current = entries.get(memberId);
                        if (current != null) {
                            current.removeIf(e -> e == entry);
                        }
                    }
                }
            }
        });
    }
}
