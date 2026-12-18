package com.whattocook.auth;

import jakarta.servlet.http.HttpServletRequest;
import java.net.InetAddress;
import java.net.UnknownHostException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Enumeration;
import java.util.List;

/**
 * Xác định IP client cho rate-limit chống giả mạo X-Forwarded-For (SEC-55).
 * Không bao giờ gọi DNS lookup; mặc định chỉ dùng remoteAddr trừ khi remoteAddr thuộc proxy tin cậy.
 */
public final class ClientIpResolver {

    private record CidrRule(byte[] network, int prefixBits) {
        boolean matches(byte[] address) {
            if (address == null || address.length != network.length) {
                return false;
            }
            int fullBytes = prefixBits / 8;
            for (int i = 0; i < fullBytes; i++) {
                if (address[i] != network[i]) {
                    return false;
                }
            }
            int remBits = prefixBits % 8;
            if (remBits > 0) {
                int mask = (0xFF << (8 - remBits)) & 0xFF;
                if ((address[fullBytes] & mask) != (network[fullBytes] & mask)) {
                    return false;
                }
            }
            return true;
        }
    }

    private final List<CidrRule> trustedProxies;

    public ClientIpResolver(List<String> trustedProxySpecs) {
        List<CidrRule> parsed = new ArrayList<>();
        if (trustedProxySpecs != null) {
            for (String rawSpec : trustedProxySpecs) {
                if (rawSpec == null || rawSpec.isBlank()) {
                    continue;
                }
                for (String item : rawSpec.split(",")) {
                    String spec = item.trim();
                    if (!spec.isEmpty()) {
                        parsed.add(parseCidrOrIp(spec));
                    }
                }
            }
        }
        this.trustedProxies = List.copyOf(parsed);
    }

    public String resolve(HttpServletRequest request) {
        String rawRemote = request.getRemoteAddr();
        if (rawRemote == null || rawRemote.isBlank()) {
            return "unknown";
        }
        byte[] remoteBytes = parseNumericIp(rawRemote);
        if (remoteBytes == null) {
            return rawRemote.trim();
        }
        String canonicalRemote = formatCanonical(remoteBytes);
        if (trustedProxies.isEmpty() || !isTrusted(remoteBytes)) {
            return canonicalRemote;
        }

        List<String> xffHops = extractXForwardedForHops(request);
        if (xffHops.isEmpty()) {
            return canonicalRemote;
        }

        String lastAccepted = canonicalRemote;
        for (int i = xffHops.size() - 1; i >= 0; i--) {
            byte[] hopBytes = parseNumericIp(xffHops.get(i));
            if (hopBytes == null) {
                // Hop ngay trước proxy tin cậy bị hỏng/giả mạo định dạng -> dừng ngay, không nhảy sang đầu chuỗi.
                return lastAccepted;
            }
            String canonicalHop = formatCanonical(hopBytes);
            if (!isTrusted(hopBytes)) {
                return canonicalHop;
            }
            lastAccepted = canonicalHop;
        }
        return lastAccepted;
    }

    private boolean isTrusted(byte[] ipBytes) {
        for (CidrRule rule : trustedProxies) {
            if (rule.matches(ipBytes)) {
                return true;
            }
        }
        return false;
    }

    private static List<String> extractXForwardedForHops(HttpServletRequest request) {
        Enumeration<String> headers = request.getHeaders("X-Forwarded-For");
        if (headers == null || !headers.hasMoreElements()) {
            return List.of();
        }
        List<String> hops = new ArrayList<>();
        while (headers.hasMoreElements()) {
            String header = headers.nextElement();
            if (header == null || header.isBlank()) {
                continue;
            }
            for (String part : header.split(",")) {
                String trimmed = part.trim();
                if (!trimmed.isEmpty()) {
                    hops.add(trimmed);
                }
            }
        }
        return hops;
    }

    private static CidrRule parseCidrOrIp(String spec) {
        int slash = spec.indexOf('/');
        String ipPart = slash >= 0 ? spec.substring(0, slash).trim() : spec;
        byte[] bytes = parseNumericIp(ipPart);
        if (bytes == null) {
            throw new IllegalArgumentException("trusted-proxies không hợp lệ (chỉ nhận IP/CIDR số): " + spec);
        }
        int maxBits = bytes.length * 8;
        int prefix = maxBits;
        if (slash >= 0) {
            String prefixStr = spec.substring(slash + 1).trim();
            try {
                prefix = Integer.parseInt(prefixStr);
            } catch (NumberFormatException ex) {
                throw new IllegalArgumentException("CIDR prefix không hợp lệ: " + spec, ex);
            }
            if (prefix < 0 || prefix > maxBits) {
                throw new IllegalArgumentException("CIDR prefix vượt miền: " + spec);
            }
        }
        return new CidrRule(bytes, prefix);
    }

    static byte[] parseNumericIp(String rawInput) {
        if (rawInput == null) {
            return null;
        }
        String s = rawInput.trim();
        if (s.isEmpty()) {
            return null;
        }
        if (s.startsWith("[")) {
            int close = s.indexOf(']');
            if (close < 0) {
                return null;
            }
            String rest = s.substring(close + 1);
            if (!rest.isEmpty() && !isValidOptionalPort(rest)) {
                return null;
            }
            s = s.substring(1, close);
        }
        int zoneIdx = s.indexOf('%');
        if (zoneIdx > 0) {
            s = s.substring(0, zoneIdx);
        }
        if (s.indexOf(':') < 0) {
            return parseIpv4(s);
        }
        byte[] v6 = parseIpv6(s);
        if (v6 == null) {
            return null;
        }
        // Chuẩn hóa IPv4-mapped IPv6 (::ffff:a.b.c.d) về IPv4 4 byte
        if (isIpv4MappedIpv6(v6)) {
            return Arrays.copyOfRange(v6, 12, 16);
        }
        return v6;
    }

    private static boolean isValidOptionalPort(String rest) {
        if (!rest.startsWith(":") || rest.length() < 2 || rest.length() > 6) {
            return false;
        }
        int port = 0;
        for (int i = 1; i < rest.length(); i++) {
            char c = rest.charAt(i);
            if (c < '0' || c > '9') {
                return false;
            }
            port = port * 10 + (c - '0');
        }
        return port >= 1 && port <= 65535;
    }

    private static byte[] parseIpv4(String s) {
        String[] parts = s.split("\\.", -1);
        if (parts.length != 4) {
            return null;
        }
        byte[] out = new byte[4];
        for (int i = 0; i < 4; i++) {
            String p = parts[i];
            if (p.isEmpty() || p.length() > 3) {
                return null;
            }
            if (p.length() > 1 && p.charAt(0) == '0') {
                return null;
            }
            int val = 0;
            for (int j = 0; j < p.length(); j++) {
                char c = p.charAt(j);
                if (c < '0' || c > '9') {
                    return null;
                }
                val = val * 10 + (c - '0');
            }
            if (val > 255) {
                return null;
            }
            out[i] = (byte) val;
        }
        return out;
    }

    private static byte[] parseIpv6(String s) {
        if (s.length() < 2) {
            return null;
        }
        int doubleColon = s.indexOf("::");
        if (doubleColon >= 0 && s.indexOf("::", doubleColon + 1) >= 0) {
            return null;
        }
        String leftPart = doubleColon >= 0 ? s.substring(0, doubleColon) : s;
        String rightPart = doubleColon >= 0 ? s.substring(doubleColon + 2) : "";
        if (doubleColon < 0 && (s.startsWith(":") || s.endsWith(":"))) {
            return null;
        }

        List<Integer> leftGroups = parseIpv6Side(leftPart, doubleColon < 0 && rightPart.isEmpty());
        if (leftGroups == null) {
            return null;
        }
        List<Integer> rightGroups = parseIpv6Side(rightPart, true);
        if (rightGroups == null) {
            return null;
        }

        int totalGroups = leftGroups.size() + rightGroups.size();
        if (doubleColon >= 0) {
            if (totalGroups >= 8) {
                return null;
            }
        } else if (totalGroups != 8) {
            return null;
        }

        byte[] out = new byte[16];
        int pos = 0;
        for (int g : leftGroups) {
            out[pos++] = (byte) ((g >>> 8) & 0xFF);
            out[pos++] = (byte) (g & 0xFF);
        }
        int zerosToFill = 8 - totalGroups;
        pos += zerosToFill * 2;
        for (int g : rightGroups) {
            out[pos++] = (byte) ((g >>> 8) & 0xFF);
            out[pos++] = (byte) (g & 0xFF);
        }
        return out;
    }

    private static List<Integer> parseIpv6Side(String side, boolean allowTrailingIpv4) {
        if (side.isEmpty()) {
            return List.of();
        }
        String[] tokens = side.split(":", -1);
        List<Integer> groups = new ArrayList<>(tokens.length + 1);
        for (int i = 0; i < tokens.length; i++) {
            String tok = tokens[i];
            if (tok.isEmpty()) {
                return null;
            }
            if (allowTrailingIpv4 && i == tokens.length - 1 && tok.indexOf('.') >= 0) {
                byte[] v4 = parseIpv4(tok);
                if (v4 == null) {
                    return null;
                }
                groups.add(((v4[0] & 0xFF) << 8) | (v4[1] & 0xFF));
                groups.add(((v4[2] & 0xFF) << 8) | (v4[3] & 0xFF));
                continue;
            }
            if (tok.length() > 4) {
                return null;
            }
            int val = 0;
            for (int j = 0; j < tok.length(); j++) {
                int digit = Character.digit(tok.charAt(j), 16);
                if (digit < 0) {
                    return null;
                }
                val = (val << 4) | digit;
            }
            groups.add(val);
        }
        return groups;
    }

    private static boolean isIpv4MappedIpv6(byte[] v6) {
        for (int i = 0; i < 10; i++) {
            if (v6[i] != 0) {
                return false;
            }
        }
        return (v6[10] & 0xFF) == 0xFF && (v6[11] & 0xFF) == 0xFF;
    }

    private static String formatCanonical(byte[] bytes) {
        try {
            return InetAddress.getByAddress(bytes).getHostAddress();
        } catch (UnknownHostException ex) {
            throw new IllegalStateException(ex);
        }
    }
}
