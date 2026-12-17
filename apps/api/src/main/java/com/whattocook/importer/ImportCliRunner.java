package com.whattocook.importer;

import com.whattocook.catalog.NameNormalizer;
import java.io.PrintStream;
import java.nio.file.InvalidPathException;
import java.nio.file.Path;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.Set;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.boot.ExitCodeGenerator;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Component;

/**
 * CLI runner riêng cho profile {@code import}; không bao giờ chạy khi khởi động ứng dụng bình thường.
 * Mặc định chạy {@code --dry-run}; chỉ ghi tạo mới khi có {@code --apply} (hoặc {@code --apply=true}).
 */
@Component
@Profile("import")
public class ImportCliRunner implements ApplicationRunner, ExitCodeGenerator {

    private static final Set<String> ALLOWED_OPTIONS = Set.of("file", "apply", "dry-run");
    private static final List<String> ALLOWED_SPRING_PREFIXES =
            List.of("spring.", "logging.", "management.", "server.", "whattocook.");

    private final JsonImportService importService;
    private final PrintStream out;
    private volatile int exitCode = 0;

    @Autowired
    public ImportCliRunner(JsonImportService importService) {
        this(importService, System.out);
    }

    ImportCliRunner(JsonImportService importService, PrintStream out) {
        this.importService = importService;
        this.out = out;
    }

    @Override
    public void run(ApplicationArguments args) {
        CliParseResult parsed = parseArgs(args);
        if (parsed.errorReport() != null) {
            out.print(parsed.errorReport().formatTable());
            this.exitCode = 1;
            return;
        }
        ImportReport report = importService.importPath(parsed.path(), parsed.apply());
        out.print(report.formatTable());
        this.exitCode = report.hasInvalid() ? 1 : 0;
    }

    @Override
    public int getExitCode() {
        return exitCode;
    }

    static CliParseResult parseArgs(ApplicationArguments args) {
        if (!args.getNonOptionArgs().isEmpty()) {
            return CliParseResult.error(
                    false, "args", "INVALID_ARGS", "Không hỗ trợ tham số vị trí: " + args.getNonOptionArgs());
        }
        for (String opt : args.getOptionNames()) {
            if (!ALLOWED_OPTIONS.contains(opt) && !isAllowedPropertyOption(opt)) {
                return CliParseResult.error(false, "--" + opt, "UNKNOWN_OPTION", "Tùy chọn không hợp lệ: --" + opt);
            }
        }

        int rawFileCount = countRawOccurrences(args.getSourceArgs(), "file");
        int rawApplyCount = countRawOccurrences(args.getSourceArgs(), "apply");
        int rawDryRunCount = countRawOccurrences(args.getSourceArgs(), "dry-run");
        if (rawApplyCount > 1) {
            return CliParseResult.error(false, "--apply", "DUPLICATE_OPTION", "Không được truyền lặp --apply");
        }
        if (rawDryRunCount > 1) {
            return CliParseResult.error(false, "--dry-run", "DUPLICATE_OPTION", "Không được truyền lặp --dry-run");
        }

        Optional<Boolean> applyOpt;
        Optional<Boolean> dryRunOpt;
        try {
            applyOpt = parseBooleanFlag(args, "apply");
            dryRunOpt = parseBooleanFlag(args, "dry-run");
        } catch (IllegalArgumentException ex) {
            return CliParseResult.error(false, ex.getMessage(), "INVALID_OPTION_VALUE", "Giá trị cờ boolean phải là true hoặc false");
        }

        boolean apply = applyOpt.orElse(false);
        if (dryRunOpt.isPresent() && dryRunOpt.get() == apply) {
            String msg = apply
                    ? "Không được bật đồng thời --apply và --dry-run"
                    : "Để ghi vào DB, hãy truyền --apply (không dùng --dry-run=false một mình)";
            return CliParseResult.error(false, "--apply/--dry-run", "CONFLICTING_OPTIONS", msg);
        }

        if (rawFileCount > 1) {
            return CliParseResult.error(apply, "--file", "DUPLICATE_FILE_OPTION", "Chỉ được truyền một tùy chọn --file");
        }
        List<String> fileValues = args.getOptionValues("file");
        if (rawFileCount == 0 || fileValues == null || fileValues.isEmpty()) {
            return CliParseResult.error(apply, "--file", "MISSING_FILE_OPTION", "Bắt buộc truyền --file=<đường-dẫn>");
        }
        if (fileValues.size() > 1) {
            return CliParseResult.error(apply, "--file", "DUPLICATE_FILE_OPTION", "Chỉ được truyền một tùy chọn --file");
        }
        String rawFile = fileValues.get(0);
        if (!NameNormalizer.hasText(rawFile)) {
            return CliParseResult.error(apply, "--file", "EMPTY_FILE_OPTION", "Đường dẫn --file không được để trống");
        }

        try {
            return new CliParseResult(Path.of(rawFile), apply, null);
        } catch (InvalidPathException ex) {
            return CliParseResult.error(apply, "--file", "INVALID_FILE_OPTION", "Đường dẫn --file không hợp lệ");
        }
    }

    private static Optional<Boolean> parseBooleanFlag(ApplicationArguments args, String name) {
        if (!args.containsOption(name)) {
            return Optional.empty();
        }
        List<String> values = args.getOptionValues(name);
        if (values == null || values.isEmpty()) {
            return Optional.of(Boolean.TRUE);
        }
        if (values.size() > 1) {
            throw new IllegalArgumentException("--" + name);
        }
        String raw = values.get(0);
        if ("true".equalsIgnoreCase(raw)) {
            return Optional.of(Boolean.TRUE);
        }
        if ("false".equalsIgnoreCase(raw)) {
            return Optional.of(Boolean.FALSE);
        }
        throw new IllegalArgumentException("--" + name + "=" + raw.toLowerCase(Locale.ROOT));
    }

    private static int countRawOccurrences(String[] sourceArgs, String optionName) {
        if (sourceArgs == null) {
            return 0;
        }
        String bare = "--" + optionName;
        String eqPrefix = bare + "=";
        int count = 0;
        for (String arg : sourceArgs) {
            if (bare.equals(arg) || (arg != null && arg.startsWith(eqPrefix))) {
                count++;
            }
        }
        return count;
    }

    private static boolean isAllowedPropertyOption(String optionName) {
        for (String prefix : ALLOWED_SPRING_PREFIXES) {
            if (optionName.startsWith(prefix)) {
                return true;
            }
        }
        return "debug".equals(optionName) || "trace".equals(optionName);
    }

    record CliParseResult(Path path, boolean apply, ImportReport errorReport) {
        static CliParseResult error(boolean applyRequested, String path, String code, String message) {
            return new CliParseResult(null, applyRequested, ImportReport.invalidInput(applyRequested, path, code, message));
        }
    }
}
