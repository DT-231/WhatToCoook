package com.whattocook.analytics;

import static org.assertj.core.api.Assertions.assertThat;

import com.whattocook.analytics.AnalyticsTimeSupport.DateRange;
import com.whattocook.analytics.AnalyticsTimeSupport.UtcBounds;
import java.time.Instant;
import java.time.LocalDate;
import java.util.TimeZone;
import org.junit.jupiter.api.Test;

class AnalyticsTimeSupportTest {

    @Test
    void splitsVnCalendarDayAt1700UtcRegardlessOfJvmTimezone() {
        TimeZone original = TimeZone.getDefault();
        try {
            for (String tz : new String[] {"UTC", "America/Los_Angeles", "Asia/Ho_Chi_Minh"}) {
                TimeZone.setDefault(TimeZone.getTimeZone(tz));

                Instant beforeMidnightVn = Instant.parse("2026-12-20T16:59:59Z");
                Instant midnightVn = Instant.parse("2026-12-20T17:00:00Z");

                assertThat(AnalyticsTimeSupport.localDateFor(beforeMidnightVn))
                        .isEqualTo(LocalDate.of(2026, 12, 20));
                assertThat(AnalyticsTimeSupport.periodStartUtcFor(beforeMidnightVn))
                        .isEqualTo(Instant.parse("2026-12-19T17:00:00Z"));

                assertThat(AnalyticsTimeSupport.localDateFor(midnightVn))
                        .isEqualTo(LocalDate.of(2026, 12, 21));
                assertThat(AnalyticsTimeSupport.periodStartUtcFor(midnightVn))
                        .isEqualTo(Instant.parse("2026-12-20T17:00:00Z"));
            }
        } finally {
            TimeZone.setDefault(original);
        }
    }

    @Test
    void computesSevenCalendarDaysTodayPlusSixBeforeNotSliding168Hours() {
        // 2026-12-20T17:00:00Z = 2026-12-21 00:00:00 +07:00
        Instant justAfterVnMidnight = Instant.parse("2026-12-20T17:00:01Z");
        DateRange range = AnalyticsTimeSupport.defaultRange(justAfterVnMidnight, 7);
        assertThat(range.from()).isEqualTo(LocalDate.of(2026, 12, 15));
        assertThat(range.to()).isEqualTo(LocalDate.of(2026, 12, 21));

        UtcBounds bounds = AnalyticsTimeSupport.toUtcBounds(range.from(), range.to());
        assertThat(bounds.startUtc()).isEqualTo(Instant.parse("2026-12-14T17:00:00Z"));
        assertThat(bounds.endUtcExclusive()).isEqualTo(Instant.parse("2026-12-21T17:00:00Z"));
        assertThat(AnalyticsTimeSupport.enumerateDates(range.from(), range.to())).hasSize(7);
    }
}
