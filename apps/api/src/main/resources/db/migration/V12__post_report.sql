ALTER TABLE post_comment ADD CONSTRAINT uq_post_comment_post UNIQUE (id, post_id);
CREATE TABLE content_report (
    id BIGSERIAL PRIMARY KEY,
    reporter_member_id BIGINT REFERENCES member_account(id) ON DELETE SET NULL,
    target_type TEXT NOT NULL CHECK (target_type IN ('post','comment')),
    post_id BIGINT NOT NULL REFERENCES post(id) ON DELETE CASCADE,
    comment_id BIGINT REFERENCES post_comment(id) ON DELETE CASCADE,
    reason TEXT NOT NULL CHECK (reason IN ('spam','abusive','inappropriate','copyright','other')),
    note TEXT CHECK (char_length(note) <= 500),
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','dismissed','actioned')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    resolved_at TIMESTAMPTZ,
    resolved_by TEXT,
    decision_note TEXT CHECK (char_length(decision_note) <= 500),
    FOREIGN KEY (comment_id, post_id) REFERENCES post_comment(id, post_id) ON DELETE CASCADE,
    CHECK ((target_type='post' AND comment_id IS NULL) OR (target_type='comment' AND comment_id IS NOT NULL)),
    CHECK (status <> 'actioned' OR length(btrim(decision_note)) > 0 AND decision_note IS NOT NULL)
);
CREATE UNIQUE INDEX uq_report_open_post ON content_report(reporter_member_id,post_id)
    WHERE status='open' AND target_type='post';
CREATE UNIQUE INDEX uq_report_open_comment ON content_report(reporter_member_id,comment_id)
    WHERE status='open' AND target_type='comment';
CREATE INDEX ix_report_queue ON content_report(status,created_at,id);
CREATE INDEX ix_report_post ON content_report(post_id);
CREATE INDEX ix_report_comment ON content_report(comment_id);
