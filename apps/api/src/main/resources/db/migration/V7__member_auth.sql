-- T27: Tài khoản thành viên, token xác minh/đặt lại một lần (chỉ băm) và bộ đếm hạn mức giả danh
CREATE TABLE member_account (
    id                 BIGSERIAL    PRIMARY KEY,
    email_canonical    VARCHAR(320) NOT NULL,
    display_name       VARCHAR(255) NOT NULL,
    locale             VARCHAR(8)   NOT NULL CHECK (locale IN ('vi', 'en')),
    password_hash      VARCHAR(255),
    verified_at        TIMESTAMPTZ,
    credential_version BIGINT       NOT NULL DEFAULT 0,
    created_at         TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at         TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_member_account_email UNIQUE (email_canonical),
    CONSTRAINT ck_member_account_email_canonical CHECK (
        BTRIM(email_canonical) <> ''
        AND email_canonical = LOWER(BTRIM(email_canonical))
    ),
    CONSTRAINT ck_member_account_display_name_not_blank CHECK (BTRIM(display_name) <> ''),
    CONSTRAINT ck_member_account_verified_password CHECK (
        (verified_at IS NULL AND password_hash IS NULL)
        OR (verified_at IS NOT NULL AND password_hash IS NOT NULL)
    )
);

CREATE INDEX ix_member_account_pending_created
    ON member_account (created_at)
    WHERE verified_at IS NULL;

CREATE TABLE member_action_token (
    id          BIGSERIAL   PRIMARY KEY,
    member_id   BIGINT      NOT NULL REFERENCES member_account (id) ON DELETE CASCADE,
    purpose     VARCHAR(16) NOT NULL CHECK (purpose IN ('verify', 'reset')),
    token_hash  VARCHAR(64) NOT NULL,
    expires_at  TIMESTAMPTZ NOT NULL,
    consumed_at TIMESTAMPTZ,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_member_action_token_hash UNIQUE (token_hash),
    CONSTRAINT ck_member_action_token_hash_hex CHECK (token_hash ~ '^[0-9a-f]{64}$')
);

CREATE INDEX ix_member_action_token_active_member_purpose
    ON member_action_token (member_id, purpose)
    WHERE consumed_at IS NULL;

CREATE INDEX ix_member_action_token_expires
    ON member_action_token (expires_at);

CREATE TABLE member_rate_limit_event (
    id          BIGSERIAL   PRIMARY KEY,
    bucket_type VARCHAR(16) NOT NULL CHECK (bucket_type IN ('mail_email', 'mail_ip', 'login_email', 'login_ip')),
    subject_key VARCHAR(64) NOT NULL,
    created_at  TIMESTAMPTZ NOT NULL,
    expires_at  TIMESTAMPTZ NOT NULL,
    CONSTRAINT ck_member_rate_limit_subject_hex CHECK (subject_key ~ '^[0-9a-f]{64}$'),
    CONSTRAINT ck_member_rate_limit_window CHECK (expires_at > created_at)
);

CREATE INDEX ix_member_rate_limit_lookup
    ON member_rate_limit_event (bucket_type, subject_key, created_at DESC);

CREATE INDEX ix_member_rate_limit_expires
    ON member_rate_limit_event (expires_at);
