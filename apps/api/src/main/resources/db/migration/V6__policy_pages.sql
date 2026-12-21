-- T19: Trang chính sách công khai (terms, privacy) và lịch sử phiên bản
CREATE TABLE policy_page (
    type       VARCHAR(32) PRIMARY KEY CHECK (type IN ('terms', 'privacy')),
    version    BIGINT      NOT NULL DEFAULT 0,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Chỉ đăng ký hai loại chính sách được PO chốt (không seed nội dung pháp lý hay tên người vận hành)
INSERT INTO policy_page (type) VALUES ('terms'), ('privacy');

CREATE TABLE policy_version (
    id             BIGSERIAL    PRIMARY KEY,
    type           VARCHAR(32)  NOT NULL REFERENCES policy_page (type),
    locale         VARCHAR(8)   NOT NULL DEFAULT 'vi' CHECK (locale = 'vi'),
    title          VARCHAR(200) NOT NULL,
    body_markdown  TEXT         NOT NULL,
    change_summary VARCHAR(500),
    status         VARCHAR(16)  NOT NULL CHECK (status IN ('draft', 'published', 'superseded')),
    version_number INTEGER,
    effective_from TIMESTAMPTZ,
    created_by     VARCHAR(100) NOT NULL,
    published_by   VARCHAR(100),
    published_at   TIMESTAMPTZ,
    created_at     TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at     TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    version        BIGINT       NOT NULL DEFAULT 0,
    CHECK (
        (status = 'draft'
            AND version_number IS NULL
            AND effective_from IS NULL
            AND published_by IS NULL
            AND published_at IS NULL)
        OR
        (status IN ('published', 'superseded')
            AND version_number IS NOT NULL
            AND version_number > 0
            AND effective_from IS NOT NULL
            AND published_by IS NOT NULL
            AND published_at IS NOT NULL)
    )
);

-- Tối đa một bản đang hiệu lực và một bản nháp cho mỗi (type, locale)
CREATE UNIQUE INDEX uq_policy_version_one_published
    ON policy_version (type, locale)
    WHERE status = 'published';

CREATE UNIQUE INDEX uq_policy_version_one_draft
    ON policy_version (type, locale)
    WHERE status = 'draft';

CREATE UNIQUE INDEX uq_policy_version_number
    ON policy_version (type, locale, version_number)
    WHERE version_number IS NOT NULL;

CREATE INDEX ix_policy_version_type_locale_id
    ON policy_version (type, locale, id DESC);
