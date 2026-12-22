package com.whattocook.member;

import java.io.Serializable;
import java.util.Collection;
import java.util.List;
import org.springframework.security.core.GrantedAuthority;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.userdetails.UserDetails;

/**
 * Principal thành viên lưu trong {@code WTC_MEMBER_SESSION} (T27 §4.2):
 * chỉ giữ {@code memberId} và {@code credentialVersion}; không lưu email, tên hiển thị, mật khẩu hay token.
 */
public final class MemberPrincipal implements UserDetails, Serializable {

    private static final long serialVersionUID = 1L;
    private static final List<GrantedAuthority> MEMBER_AUTHORITIES =
            List.of(new SimpleGrantedAuthority("ROLE_MEMBER"));

    private final long memberId;
    private final long credentialVersion;

    public MemberPrincipal(long memberId, long credentialVersion) {
        this.memberId = memberId;
        this.credentialVersion = credentialVersion;
    }

    public long getMemberId() {
        return memberId;
    }

    public long getCredentialVersion() {
        return credentialVersion;
    }

    @Override
    public Collection<? extends GrantedAuthority> getAuthorities() {
        return MEMBER_AUTHORITIES;
    }

    @Override
    public String getPassword() {
        return null;
    }

    @Override
    public String getUsername() {
        return "member:" + memberId;
    }

    @Override
    public boolean isAccountNonExpired() {
        return true;
    }

    @Override
    public boolean isAccountNonLocked() {
        return true;
    }

    @Override
    public boolean isCredentialsNonExpired() {
        return true;
    }

    @Override
    public boolean isEnabled() {
        return true;
    }
}
