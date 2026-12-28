CREATE TABLE catalog_suggestion (
    id                  BIGSERIAL    PRIMARY KEY,
    submitter_member_id BIGINT       REFERENCES member_account (id) ON DELETE SET NULL,
    kind                TEXT         NOT NULL CHECK (kind IN ('new_ingredient', 'rename_ingredient', 'rename_unit')),
    target_id           VARCHAR(64)  NULL,
    lang                TEXT         NULL CHECK (lang IN ('vi', 'en')),
    proposed_value      VARCHAR(150) NOT NULL,
    proposed_value_en   VARCHAR(150) NULL,
    base_value          TEXT         NULL,
    base_version        BIGINT       NULL,
    status              TEXT         NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'accepted', 'rejected', 'obsolete')),
    decision_note       VARCHAR(500) NULL,
    approved_value      TEXT         NULL,
    resolved_by         BIGINT       NULL REFERENCES admin_user (id) ON DELETE SET NULL,
    resolved_at         TIMESTAMPTZ  NULL,
    created_at          TIMESTAMPTZ  NOT NULL DEFAULT clock_timestamp(),
    normalized_key      TEXT         NOT NULL,
    CONSTRAINT ck_catalog_suggestion_kind_fields CHECK (
        (
            kind = 'new_ingredient'
            AND target_id IS NULL
            AND lang IS NULL
            AND base_value IS NULL
            AND base_version IS NULL
            AND proposed_value_en IS NOT NULL
        )
        OR (
            kind IN ('rename_ingredient', 'rename_unit')
            AND target_id IS NOT NULL
            AND lang IS NOT NULL
            AND proposed_value_en IS NULL
        )
    ),
    CONSTRAINT ck_catalog_suggestion_status_fields CHECK (
        (
            status = 'open'
            AND resolved_at IS NULL
            AND resolved_by IS NULL
            AND decision_note IS NULL
            AND approved_value IS NULL
        )
        OR (
            status <> 'open'
            AND resolved_at IS NOT NULL
            AND (status <> 'rejected' OR (decision_note IS NOT NULL AND length(btrim(decision_note)) > 0))
            AND (status <> 'accepted' OR (approved_value IS NOT NULL AND length(btrim(approved_value)) > 0))
        )
    )
);

CREATE UNIQUE INDEX uq_catalog_suggestion_open
    ON catalog_suggestion (
        submitter_member_id,
        kind,
        COALESCE(target_id, ''),
        COALESCE(lang, ''),
        normalized_key
    )
    WHERE status = 'open' AND submitter_member_id IS NOT NULL;

CREATE INDEX ix_catalog_suggestion_queue ON catalog_suggestion (status, created_at, id);
CREATE INDEX ix_catalog_suggestion_member ON catalog_suggestion (submitter_member_id, created_at DESC, id DESC);
CREATE INDEX ix_catalog_suggestion_target ON catalog_suggestion (kind, target_id);
