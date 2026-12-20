ALTER TABLE recipe DROP CONSTRAINT IF EXISTS recipe_status_check;
ALTER TABLE recipe
    ADD CONSTRAINT recipe_status_check
    CHECK (status IN ('draft', 'pending_review', 'approved', 'rejected', 'withdrawn'));

CREATE INDEX ix_audit_log_created_at_id ON audit_log (created_at DESC, id DESC);
