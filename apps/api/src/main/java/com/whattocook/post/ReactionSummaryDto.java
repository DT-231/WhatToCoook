package com.whattocook.post;

import java.util.Map;

public record ReactionSummaryDto(Map<String, Long> counts, long total, String mine) {
    public record PublicSummary(Map<String, Long> counts, long total) {}
    public PublicSummary publicSummary() { return new PublicSummary(counts, total); }
}
