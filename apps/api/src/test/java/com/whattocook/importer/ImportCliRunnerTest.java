package com.whattocook.importer;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.whattocook.catalog.CatalogValidator;
import com.whattocook.importer.ImportReport.Action;
import com.whattocook.importer.ImportReport.Entry;
import com.whattocook.recipe.RecipeValidator;
import java.io.ByteArrayOutputStream;
import java.io.PrintStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.function.BiFunction;
import org.junit.jupiter.api.Test;
import org.springframework.boot.DefaultApplicationArguments;

class ImportCliRunnerTest {

    private record Call(Path path, boolean apply) {}

    private static final class StubImportService extends JsonImportService {
        final List<Call> calls = new ArrayList<>();
        private final BiFunction<Path, Boolean, ImportReport> handler;

        StubImportService(BiFunction<Path, Boolean, ImportReport> handler) {
            super(
                    new ObjectMapper(),
                    new CatalogValidator(),
                    new RecipeValidator(),
                    null,
                    null,
                    null,
                    null,
                    null,
                    null);
            this.handler = handler;
        }

        @Override
        public ImportReport importPath(Path inputPath, boolean apply) {
            calls.add(new Call(inputPath, apply));
            return handler.apply(inputPath, apply);
        }
    }

    @Test
    void defaultsToDryRunAndNeverSilentlyAppliesOnApplyFalse() {
        ImportReport okDryRun = new ImportReport(
                false,
                false,
                List.of(new Entry("cuisine", "vietnamese", "cuisines[0]", Action.CREATE, "dry-run")),
                List.of());
        StubImportService service = new StubImportService((path, apply) -> okDryRun);

        // 1. Default (no --apply / --dry-run) -> dry-run
        ByteArrayOutputStream buf1 = new ByteArrayOutputStream();
        ImportCliRunner runner1 = new ImportCliRunner(service, new PrintStream(buf1, true, StandardCharsets.UTF_8));
        runner1.run(new DefaultApplicationArguments("--file=/tmp/synth"));
        assertThat(runner1.getExitCode()).isZero();
        assertThat(buf1.toString(StandardCharsets.UTF_8))
                .contains("ACTION")
                .contains("create")
                .contains("Summary [mode=dry-run, applied=false]: create=1, unchanged=0, conflict=0, invalid=0");

        // 2. --apply=false -> MUST remain dry-run (apply == false), never apply!
        ByteArrayOutputStream buf2 = new ByteArrayOutputStream();
        ImportCliRunner runner2 = new ImportCliRunner(service, new PrintStream(buf2, true, StandardCharsets.UTF_8));
        runner2.run(new DefaultApplicationArguments("--file=/tmp/synth", "--apply=false"));
        assertThat(runner2.getExitCode()).isZero();

        // 3. --apply=FALSE --dry-run=true -> also dry-run
        ImportCliRunner runner3 = new ImportCliRunner(service, new PrintStream(new ByteArrayOutputStream()));
        runner3.run(new DefaultApplicationArguments(
                "--file=/tmp/synth", "--apply=FALSE", "--dry-run=true", "--spring.profiles.active=import"));
        assertThat(runner3.getExitCode()).isZero();

        assertThat(service.calls)
                .containsExactly(
                        new Call(Path.of("/tmp/synth"), false),
                        new Call(Path.of("/tmp/synth"), false),
                        new Call(Path.of("/tmp/synth"), false));
    }

    @Test
    void enablesApplyOnlyOnExplicitApplyOrApplyTrueAndPropagatesInvalidExitCode() {
        ImportReport appliedReport = new ImportReport(
                true,
                true,
                List.of(new Entry("recipe", "R01", "recipes[0]", Action.CREATE, "created")),
                List.of("Bộ gia vị mặc định khác [cooking-oil, fish-sauce, salt, sugar]"));
        ImportReport invalidReport = new ImportReport(
                true,
                false,
                List.of(new Entry("recipe", "R01", "recipes[0].servings", Action.INVALID, "INVALID_SERVINGS: <= 0")),
                List.of());
        StubImportService service = new StubImportService(
                (path, apply) -> path.equals(Path.of("/tmp/synth")) ? appliedReport : invalidReport);

        ByteArrayOutputStream out = new ByteArrayOutputStream();
        ImportCliRunner runner = new ImportCliRunner(service, new PrintStream(out, true, StandardCharsets.UTF_8));
        runner.run(new DefaultApplicationArguments("--file=/tmp/synth", "--apply"));
        assertThat(runner.getExitCode()).isZero();
        assertThat(out.toString(StandardCharsets.UTF_8))
                .contains("WARN: Bộ gia vị mặc định khác")
                .contains("Summary [mode=apply, applied=true]: create=1, unchanged=0, conflict=0, invalid=0");

        ByteArrayOutputStream errOut = new ByteArrayOutputStream();
        ImportCliRunner failingRunner =
                new ImportCliRunner(service, new PrintStream(errOut, true, StandardCharsets.UTF_8));
        failingRunner.run(new DefaultApplicationArguments("--file=/tmp/broken", "--apply=true", "--dry-run=false"));
        assertThat(failingRunner.getExitCode()).isEqualTo(1);
        assertThat(errOut.toString(StandardCharsets.UTF_8))
                .contains("recipes[0].servings")
                .contains("Summary [mode=apply, applied=false]: create=0, unchanged=0, conflict=0, invalid=1");

        assertThat(service.calls)
                .containsExactly(
                        new Call(Path.of("/tmp/synth"), true),
                        new Call(Path.of("/tmp/broken"), true));
    }

    @Test
    void preservesExactRawFilePathWithTrailingSpaceDistinctFromTrimmedSibling() {
        ImportReport ok = new ImportReport(false, false, List.of(), List.of());
        StubImportService service = new StubImportService((path, apply) -> ok);

        ImportCliRunner spaceRunner = new ImportCliRunner(service, new PrintStream(new ByteArrayOutputStream()));
        spaceRunner.run(new DefaultApplicationArguments("--file=/tmp/batch "));
        assertThat(spaceRunner.getExitCode()).isZero();

        ImportCliRunner plainRunner = new ImportCliRunner(service, new PrintStream(new ByteArrayOutputStream()));
        plainRunner.run(new DefaultApplicationArguments("--file=/tmp/batch"));
        assertThat(plainRunner.getExitCode()).isZero();

        assertThat(service.calls)
                .containsExactly(new Call(Path.of("/tmp/batch "), false), new Call(Path.of("/tmp/batch"), false));
        assertThat(service.calls.get(0).path()).isNotEqualTo(service.calls.get(1).path());
    }

    @Test
    void rejectsMissingDuplicateEmptyOrMalformedCliOptionsWithoutCallingService() {
        List<String[]> badArgSets = List.of(
                new String[] {},
                new String[] {"--apply"},
                new String[] {"--file"},
                new String[] {"--file="},
                new String[] {"--file=   "},
                new String[] {"--file=/tmp/a", "--file=/tmp/b"},
                new String[] {"--file", "--file=/tmp/a"},
                new String[] {"--file=/tmp/a", "--file"},
                new String[] {"--file=/tmp/a", "--apply", "--dry-run"},
                new String[] {"--file=/tmp/a", "--apply=true", "--dry-run=true"},
                new String[] {"--file=/tmp/a", "--dry-run=false"},
                new String[] {"--file=/tmp/a", "--apply=false", "--dry-run=false"},
                new String[] {"--file=/tmp/a", "--apply=yes"},
                new String[] {"--file=/tmp/a", "--apply="},
                new String[] {"--file=/tmp/a", "--apply", "--apply=false"},
                new String[] {"--file=/tmp/a", "--dry-run", "--dry-run=false"},
                new String[] {"--file=/tmp/a", "--overwrite"},
                new String[] {"--file=/tmp/a", "positional-arg"});

        for (String[] rawArgs : badArgSets) {
            StubImportService service = new StubImportService((p, a) -> {
                throw new AssertionError("Should not invoke importService for invalid CLI args");
            });
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            ImportCliRunner runner = new ImportCliRunner(service, new PrintStream(out, true, StandardCharsets.UTF_8));

            runner.run(new DefaultApplicationArguments(rawArgs));

            assertThat(runner.getExitCode())
                    .as("rawArgs=%s", List.of(rawArgs))
                    .isEqualTo(1);
            assertThat(out.toString(StandardCharsets.UTF_8))
                    .as("tabular invalid output for %s", List.of(rawArgs))
                    .contains("invalid");
            assertThat(service.calls).isEmpty();
        }
    }
}
