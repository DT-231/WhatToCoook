package com.whattocook.importer;

import java.util.List;
import java.util.Locale;
import java.util.Objects;

/** Báo cáo kết quả kiểm/nhập JSON (dry-run hoặc apply). */
public record ImportReport(
        boolean applyRequested,
        boolean applied,
        List<Entry> entries,
        List<String> warnings) {

    public enum Action {
        CREATE,
        UNCHANGED,
        CONFLICT,
        INVALID;

        public String label() {
            return name().toLowerCase(Locale.ROOT);
        }
    }

    public record Entry(
            String targetType,
            String targetId,
            String path,
            Action action,
            String detail) {
        public Entry {
            Objects.requireNonNull(targetType, "targetType");
            Objects.requireNonNull(targetId, "targetId");
            Objects.requireNonNull(path, "path");
            Objects.requireNonNull(action, "action");
            detail = detail == null ? "" : sanitizeCell(detail);
        }
    }

    public ImportReport {
        entries = entries == null ? List.of() : List.copyOf(entries);
        warnings = warnings == null ? List.of() : warnings.stream().map(ImportReport::sanitizeCell).toList();
    }

    public static ImportReport invalidInput(boolean applyRequested, String path, String code, String message) {
        return new ImportReport(
                applyRequested,
                false,
                List.of(new Entry("cli", "-", path, Action.INVALID, code + ": " + message)),
                List.of());
    }

    public long count(Action action) {
        return entries.stream().filter(e -> e.action() == action).count();
    }

    public long createCount() {
        return count(Action.CREATE);
    }

    public long unchangedCount() {
        return count(Action.UNCHANGED);
    }

    public long conflictCount() {
        return count(Action.CONFLICT);
    }

    public long invalidCount() {
        return count(Action.INVALID);
    }

    public boolean hasInvalid() {
        return entries.stream().anyMatch(e -> e.action() == Action.INVALID);
    }

    public String formatTable() {
        StringBuilder sb = new StringBuilder();
        for (String warning : warnings) {
            sb.append("WARN: ").append(warning).append('\n');
        }

        int wAction = "ACTION".length();
        int wType = "TYPE".length();
        int wId = "ID".length();
        int wPath = "PATH".length();
        for (Entry e : entries) {
            wAction = Math.max(wAction, e.action().label().length());
            wType = Math.max(wType, sanitizeCell(e.targetType()).length());
            wId = Math.max(wId, sanitizeCell(e.targetId()).length());
            wPath = Math.max(wPath, sanitizeCell(e.path()).length());
        }

        String rowFmt = "%-" + wAction + "s | %-" + wType + "s | %-" + wId + "s | %-" + wPath + "s | %s%n";
        sb.append(String.format(rowFmt, "ACTION", "TYPE", "ID", "PATH", "DETAIL"));
        sb.append("-".repeat(wAction))
                .append("-+-")
                .append("-".repeat(wType))
                .append("-+-")
                .append("-".repeat(wId))
                .append("-+-")
                .append("-".repeat(wPath))
                .append("-+-")
                .append("------")
                .append('\n');
        for (Entry e : entries) {
            sb.append(String.format(
                    rowFmt,
                    e.action().label(),
                    sanitizeCell(e.targetType()),
                    sanitizeCell(e.targetId()),
                    sanitizeCell(e.path()),
                    e.detail()));
        }
        String mode = applyRequested ? "apply" : "dry-run";
        sb.append(String.format(
                "Summary [mode=%s, applied=%s]: create=%d, unchanged=%d, conflict=%d, invalid=%d%n",
                mode, applied, createCount(), unchangedCount(), conflictCount(), invalidCount()));
        return sb.toString();
    }

    static String sanitizeCell(String text) {
        if (text == null) {
            return "";
        }
        return text.replace("\r\n", " ").replace('\n', ' ').replace('\r', ' ');
    }
}
