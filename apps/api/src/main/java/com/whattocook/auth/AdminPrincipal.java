package com.whattocook.auth;

import java.util.Collection;
import java.util.List;
import org.springframework.security.core.CredentialsContainer;
import org.springframework.security.core.GrantedAuthority;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.userdetails.UserDetails;

/** Principal lưu trong phiên PO; xóa passwordHash ngay sau khi xác thực. */
public final class AdminPrincipal implements UserDetails, CredentialsContainer {

    private static final long serialVersionUID = 1L;
    private static final List<GrantedAuthority> ADMIN_AUTHORITIES =
            List.of(new SimpleGrantedAuthority("ROLE_ADMIN"));

    private final Long id;
    private final String username;
    private String passwordHash;
    private final boolean enabled;
    private final long tokenVersion;

    public AdminPrincipal(Long id, String username, String passwordHash, boolean enabled, long tokenVersion) {
        this.id = id;
        this.username = username;
        this.passwordHash = passwordHash;
        this.enabled = enabled;
        this.tokenVersion = tokenVersion;
    }

    public static AdminPrincipal fromEntity(AdminUser user) {
        return new AdminPrincipal(
                user.getId(), user.getUsername(), user.getPasswordHash(), user.isEnabled(), user.getTokenVersion());
    }

    public Long getId() {
        return id;
    }

    public long getTokenVersion() {
        return tokenVersion;
    }

    @Override
    public Collection<? extends GrantedAuthority> getAuthorities() {
        return ADMIN_AUTHORITIES;
    }

    @Override
    public String getPassword() {
        return passwordHash;
    }

    @Override
    public String getUsername() {
        return username;
    }

    @Override
    public boolean isEnabled() {
        return enabled;
    }

    @Override
    public void eraseCredentials() {
        this.passwordHash = null;
    }
}
