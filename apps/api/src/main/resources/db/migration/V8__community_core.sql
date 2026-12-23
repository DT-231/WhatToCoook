-- T31: Mô hình dữ liệu cộng đồng (post, member_follow) và tác giả thành viên trên recipe.
-- OPEN: Q12 — xóa tài khoản thành viên chuyển bài đăng sang status = 'deleted' và xóa author_member_id để không lộ mồ côi.

ALTER TABLE recipe
    ADD COLUMN author_member_id BIGINT NULL REFERENCES member_account (id) ON DELETE SET NULL,
    ADD CONSTRAINT uq_recipe_id_author UNIQUE (id, author_member_id);

CREATE INDEX ix_recipe_author_member_id
    ON recipe (author_member_id)
    WHERE author_member_id IS NOT NULL;

CREATE TABLE post (
    id               BIGSERIAL   PRIMARY KEY,
    author_member_id BIGINT      NULL REFERENCES member_account (id) ON DELETE SET NULL,
    body             TEXT        NOT NULL,
    visibility       VARCHAR(16) NOT NULL,
    status           VARCHAR(16) NOT NULL,
    recipe_id        VARCHAR(64) NULL,
    version          BIGINT      NOT NULL DEFAULT 0,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    hidden_at        TIMESTAMPTZ NULL,
    hidden_reason    TEXT        NULL,
    CONSTRAINT uq_post_recipe_id UNIQUE (recipe_id),
    CONSTRAINT fk_post_recipe FOREIGN KEY (recipe_id) REFERENCES recipe (id) ON DELETE RESTRICT,
    CONSTRAINT fk_post_recipe_same_author FOREIGN KEY (recipe_id, author_member_id) REFERENCES recipe (id, author_member_id) ON DELETE RESTRICT,
    CONSTRAINT ck_post_visibility CHECK (visibility IN ('public', 'friends', 'private')),
    CONSTRAINT ck_post_status CHECK (status IN ('published', 'hidden', 'deleted')),
    CONSTRAINT ck_post_author_required_unless_deleted CHECK (author_member_id IS NOT NULL OR status = 'deleted')
);

CREATE INDEX ix_post_author_created
    ON post (author_member_id, created_at DESC, id DESC)
    WHERE author_member_id IS NOT NULL;

CREATE INDEX ix_post_feed_public
    ON post (created_at DESC, id DESC)
    WHERE status = 'published' AND visibility = 'public';

CREATE INDEX ix_post_status_visibility
    ON post (status, visibility);

CREATE OR REPLACE FUNCTION fn_soft_delete_member_posts()
RETURNS TRIGGER AS $$
BEGIN
    UPDATE post
       SET status = 'deleted',
           author_member_id = NULL,
           updated_at = NOW(),
           version = version + 1
     WHERE author_member_id = OLD.id;
    RETURN OLD;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_member_account_before_delete
BEFORE DELETE ON member_account
FOR EACH ROW
EXECUTE FUNCTION fn_soft_delete_member_posts();

CREATE TABLE member_follow (
    follower_id BIGINT      NOT NULL REFERENCES member_account (id) ON DELETE CASCADE,
    followee_id BIGINT      NOT NULL REFERENCES member_account (id) ON DELETE CASCADE,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (follower_id, followee_id),
    CONSTRAINT ck_member_follow_no_self CHECK (follower_id <> followee_id)
);

-- PK (follower_id, followee_id) đã đánh index chiều follower -> followee; index chiều ngược lại cho tra cứu mutual & follower.
CREATE INDEX ix_member_follow_followee_follower
    ON member_follow (followee_id, follower_id);
