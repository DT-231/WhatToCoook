CREATE TABLE quantity_suggestion (
    id                   BIGSERIAL    PRIMARY KEY,
    submitter_member_id  BIGINT       NULL REFERENCES member_account (id) ON DELETE SET NULL,
    post_id              BIGINT       NOT NULL REFERENCES post (id) ON DELETE CASCADE,
    recipe_id            VARCHAR(64)  NOT NULL,
    line_position        INTEGER      NOT NULL CHECK (line_position >= 0),
    ingredient_id        VARCHAR(64)  NOT NULL,
    base_amount_text     VARCHAR(100) NOT NULL,
    base_unit_id         VARCHAR(64)  NULL,
    base_servings        INTEGER      NOT NULL CHECK (base_servings > 0),
    proposed_amount_text VARCHAR(100) NOT NULL,
    proposed_unit_id     VARCHAR(64)  NULL,
    status               VARCHAR(16)  NOT NULL DEFAULT 'open'
        CHECK (status IN ('open', 'accepted', 'rejected', 'obsolete')),
    decision_note        VARCHAR(500) NULL,
    created_at           TIMESTAMPTZ  NOT NULL DEFAULT clock_timestamp(),
    resolved_at          TIMESTAMPTZ  NULL,
    CONSTRAINT ck_quantity_suggestion_status_fields CHECK (
        (
            (status = 'open' AND resolved_at IS NULL)
            OR (status <> 'open' AND resolved_at IS NOT NULL)
        )
        AND (status = 'rejected' OR decision_note IS NULL)
        AND (decision_note IS NULL OR length(btrim(decision_note)) > 0)
    ),
    CONSTRAINT ck_quantity_suggestion_changed CHECK (
        proposed_amount_text IS DISTINCT FROM base_amount_text
        OR proposed_unit_id IS DISTINCT FROM base_unit_id
    )
);

CREATE UNIQUE INDEX uq_quantity_suggestion_open
    ON quantity_suggestion (submitter_member_id, post_id, line_position)
    WHERE status = 'open' AND submitter_member_id IS NOT NULL;

CREATE INDEX ix_quantity_suggestion_post_status
    ON quantity_suggestion (post_id, status, created_at, id);

CREATE INDEX ix_quantity_suggestion_submitter
    ON quantity_suggestion (submitter_member_id, created_at DESC, id DESC);

CREATE OR REPLACE FUNCTION fn_obsolete_quantity_suggestions_on_post_delete()
RETURNS TRIGGER AS $$
BEGIN
    UPDATE quantity_suggestion
       SET status = 'obsolete',
           resolved_at = clock_timestamp()
     WHERE post_id = NEW.id
       AND status = 'open';
    RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_post_after_delete_obsolete_quantity_suggestions
AFTER UPDATE ON post
FOR EACH ROW
WHEN (OLD.status IS DISTINCT FROM 'deleted' AND NEW.status = 'deleted')
EXECUTE FUNCTION fn_obsolete_quantity_suggestions_on_post_delete();
