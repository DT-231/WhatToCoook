package com.whattocook.analytics;

import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.List;
import java.util.Objects;

/** Tính ranh giới ngày lịch Asia/Ho_Chi_Minh và quy đổi sang Instant UTC cho lưu trữ/truy vấn. */
public final class AnalyticsTimeSupport {

    public static final String REPORT_TIMEZONE = "Asia/Ho_Chi_Minh";
    public static final ZoneId REPORT_ZONE = ZoneId.of(REPORT_TIMEZONE);

    public record DateRange(LocalDate from, LocalDate to) {}

    public record UtcBounds(Instant startUtc, Instant endUtcExclusive) {}

    private AnalyticsTimeSupport() {}

    public static LocalDate localDateFor(Instant instant) {
        Objects.requireNonNull(instant, "instant");
        return instant.atZone(REPORT_ZONE).toLocalDate();
    }

    public static Instant periodStartUtcFor(Instant instant) {
        return periodStartUtcFor(localDateFor(instant));
    }

    public static Instant periodStartUtcFor(LocalDate localDate) {
        Objects.requireNonNull(localDate, "localDate");
        return localDate.atStartOfDay(REPORT_ZONE).toInstant();
    }

    public static DateRange defaultRange(Instant now, int windowDays) {
        if (windowDays < 1) {
            throw new IllegalArgumentException("windowDays phải >= 1");
        }
        LocalDate today = localDateFor(now);
        return new DateRange(today.minusDays(windowDays - 1L), today);
    }

    public static UtcBounds toUtcBounds(LocalDate from, LocalDate to) {
        Objects.requireNonNull(from, "from");
        Objects.requireNonNull(to, "to");
        if (from.isAfter(to)) {
            throw new IllegalArgumentException("from không được sau to");
        }
        return new UtcBounds(periodStartUtcFor(from), periodStartUtcFor(to.plusDays(1L)));
    }

    public static List<LocalDate> enumerateDates(LocalDate from, LocalDate to) {
        Objects.requireNonNull(from, "from");
        Objects.requireNonNull(to, "to");
        if (from.isAfter(to)) {
            throw new IllegalArgumentException("from không được sau to");
        }
        List<LocalDate> dates = new ArrayList<>();
        for (LocalDate d = from; !d.isAfter(to); d = d.plusDays(1L)) {
            dates.add(d);
        }
        return List.copyOf(dates);
    }
}
