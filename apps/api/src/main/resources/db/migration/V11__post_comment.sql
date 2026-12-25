CREATE TABLE post_comment (
    id BIGSERIAL PRIMARY KEY,
    post_id BIGINT NOT NULL REFERENCES post(id) ON DELETE CASCADE,
    member_id BIGINT REFERENCES member_account(id) ON DELETE SET NULL,
    body TEXT NOT NULL CHECK (char_length(body) BETWEEN 1 AND 1000),
    status TEXT NOT NULL CHECK (status IN ('visible', 'hidden', 'deleted')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    edited_at TIMESTAMPTZ
);
CREATE INDEX ix_post_comment_created ON post_comment(post_id, created_at, id);
CREATE INDEX ix_post_comment_updated ON post_comment(post_id, updated_at, id);

CREATE FUNCTION post_comment_timestamp() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF OLD.member_id IS NOT NULL AND NEW.member_id IS NULL THEN
        NEW.status := 'deleted';
    END IF;
    NEW.updated_at := clock_timestamp();
    RETURN NEW;
END;
$$;
CREATE TRIGGER post_comment_updated BEFORE UPDATE ON post_comment
FOR EACH ROW EXECUTE FUNCTION post_comment_timestamp();
