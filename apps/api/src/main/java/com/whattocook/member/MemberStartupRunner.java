package com.whattocook.member;

import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;

/** Dọn tài khoản pending quá 7 ngày, token hết hạn và counter hết hạn khi web app khởi động (MA-AC23, MA-BR13). */
@Component
@Order(Ordered.LOWEST_PRECEDENCE)
@ConditionalOnWebApplication(type = ConditionalOnWebApplication.Type.SERVLET)
public class MemberStartupRunner implements ApplicationRunner {

    private final MemberAccountService memberAccountService;
    private final MemberRateLimitService memberRateLimitService;

    public MemberStartupRunner(
            MemberAccountService memberAccountService, MemberRateLimitService memberRateLimitService) {
        this.memberAccountService = memberAccountService;
        this.memberRateLimitService = memberRateLimitService;
    }

    @Override
    public void run(ApplicationArguments args) {
        memberRateLimitService.validateProdConfiguration();
        memberAccountService.cleanupExpiredPendingAndTokens();
        memberRateLimitService.purgeExpiredEvents();
    }
}
