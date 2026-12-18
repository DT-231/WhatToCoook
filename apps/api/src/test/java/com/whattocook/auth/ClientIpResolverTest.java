package com.whattocook.auth;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;

class ClientIpResolverTest {

    @Test
    void ignoresForwardedHeadersByDefaultWhenNoTrustedProxiesConfigured() {
        ClientIpResolver resolver = new ClientIpResolver(List.of());

        MockHttpServletRequest req = new MockHttpServletRequest();
        req.setRemoteAddr("203.0.113.42");
        req.addHeader("X-Forwarded-For", "198.51.100.1, 198.51.100.2");
        req.addHeader("Forwarded", "for=198.51.100.1");

        assertThat(resolver.resolve(req)).isEqualTo("203.0.113.42");
    }

    @Test
    void ignoresForwardedHeadersWhenRemoteAddrIsNotInTrustedProxyList() {
        ClientIpResolver resolver = new ClientIpResolver(List.of("10.0.0.1", "172.16.0.0/12"));

        MockHttpServletRequest req = new MockHttpServletRequest();
        req.setRemoteAddr("203.0.113.99");
        req.addHeader("X-Forwarded-For", "1.2.3.4");

        assertThat(resolver.resolve(req)).isEqualTo("203.0.113.99");
    }

    @Test
    void extractsExactUntrustedHopBeforeTrustedProxyChainAndIgnoresClientPrependedSpoof() {
        ClientIpResolver resolver = new ClientIpResolver(List.of("10.0.0.1", "172.16.0.0/12", "::1"));

        // Client chèn 1.2.3.4 ở đầu; proxy ngoài 172.16.5.4 và proxy trong 10.0.0.1 nối IP thật 198.51.100.77
        MockHttpServletRequest singleHeader = new MockHttpServletRequest();
        singleHeader.setRemoteAddr("10.0.0.1");
        singleHeader.addHeader("X-Forwarded-For", "1.2.3.4, 198.51.100.77, 172.16.5.4");
        assertThat(resolver.resolve(singleHeader)).isEqualTo("198.51.100.77");

        // Client tách nhiều dòng header X-Forwarded-For để cố lách bộ tách chuỗi
        MockHttpServletRequest multiHeader = new MockHttpServletRequest();
        multiHeader.setRemoteAddr("::ffff:10.0.0.1");
        multiHeader.addHeader("X-Forwarded-For", "1.2.3.4");
        multiHeader.addHeader("X-Forwarded-For", "198.51.100.88");
        assertThat(resolver.resolve(multiHeader)).isEqualTo("198.51.100.88");

        // Hop hỏng ngay trước proxy tin cậy: dừng ngay, không nhảy sang IP giả đầu chuỗi và không gọi DNS
        MockHttpServletRequest malformedHop = new MockHttpServletRequest();
        malformedHop.setRemoteAddr("10.0.0.1");
        malformedHop.addHeader("X-Forwarded-For", "1.2.3.4, invalid-hostname.evil.invalid");
        assertThat(resolver.resolve(malformedHop)).isEqualTo("10.0.0.1");

        // IPv6 qua loopback proxy tin cậy
        MockHttpServletRequest ipv6Req = new MockHttpServletRequest();
        ipv6Req.setRemoteAddr("::1");
        ipv6Req.addHeader("X-Forwarded-For", "2001:db8::1, 2001:db8::99");
        assertThat(resolver.resolve(ipv6Req)).isEqualTo("2001:db8:0:0:0:0:0:99");
    }

    @Test
    void rejectsNonNumericOrInvalidCidrInTrustedProxyConfiguration() {
        assertThatThrownBy(() -> new ClientIpResolver(List.of("proxy.internal.local")))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new ClientIpResolver(List.of("10.0.0.1/33")))
                .isInstanceOf(IllegalArgumentException.class);
    }
}
