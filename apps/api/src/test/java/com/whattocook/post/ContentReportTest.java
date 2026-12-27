package com.whattocook.post;

import java.time.*;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.ConfigDataApplicationContextInitializer;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import org.springframework.core.env.SystemEnvironmentPropertySource;
import org.springframework.transaction.support.*;
import static org.assertj.core.api.Assertions.*;

class ContentReportTest {
    @Test void notesArePlainBoundedCodePoints() {
        assertThat(ContentReportService.note("  abc\r\n😀  ",true)).isEqualTo("abc\n😀");
        assertThat(ContentReportService.note("😀".repeat(500),true)).hasSize(1000);
        for(Object value:List.of(" ","<b>x</b>","x\u0000","😀".repeat(501),42))
            assertThatThrownBy(()->ContentReportService.note(value,true)).isInstanceOf(org.springframework.web.ErrorResponseException.class);
    }
    @Test void rollbackRefundsAndMembersHaveIndependentLimits() {
        var limiter=new ReportRateLimiter(Clock.systemUTC(),1,2,10);
        TransactionSynchronizationManager.initSynchronization();
        try {
            limiter.acquire(1);
            assertThatThrownBy(()->limiter.acquire(1)).isInstanceOf(org.springframework.web.ErrorResponseException.class);
            TransactionSynchronizationManager.getSynchronizations().forEach(s->s.afterCompletion(TransactionSynchronization.STATUS_ROLLED_BACK));
        } finally { TransactionSynchronizationManager.clearSynchronization(); }
        TransactionSynchronizationManager.initSynchronization();
        try { limiter.acquire(1); limiter.acquire(2); }
        finally { TransactionSynchronizationManager.clearSynchronization(); }
    }
    @Test void defaultYamlAndEnvironmentOverridesBind() {
        var runner=new ApplicationContextRunner().withInitializer(new ConfigDataApplicationContextInitializer());
        runner.run(c->{
            assertThat(c.getEnvironment().getActiveProfiles()).isEmpty();
            for(var e:Map.of("per-hour",10,"per-day",30,"max-open",50,"max-tracked-members",50000).entrySet())
                assertThat(c.getEnvironment().getProperty("whattocook.post.report."+e.getKey(),Integer.class)).isEqualTo(e.getValue());
        });
        runner.withInitializer(c->c.getEnvironment().getPropertySources().addFirst(new SystemEnvironmentPropertySource("report-test-env",
            Map.of("REPORT_PER_HOUR","2","REPORT_PER_DAY","3","REPORT_MAX_OPEN","4","REPORT_MAX_TRACKED_MEMBERS","5"))))
            .run(c->{ for(var e:Map.of("per-hour",2,"per-day",3,"max-open",4,"max-tracked-members",5).entrySet())
                assertThat(c.getEnvironment().getProperty("whattocook.post.report."+e.getKey(),Integer.class)).isEqualTo(e.getValue()); });
    }
}
