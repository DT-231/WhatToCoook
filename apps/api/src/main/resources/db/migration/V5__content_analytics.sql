-- T20: Tổng hợp lượt xem theo đầu ngày lịch Asia/Ho_Chi_Minh (lưu UTC) và khóa chống lặp tự hết hạn.
CREATE TABLE recipe_view_daily (
    recipe_id        VARCHAR(64) NOT NULL REFERENCES recipe (id) ON DELETE CASCADE,
    period_start_utc TIMESTAMPTZ NOT NULL,
    views            BIGINT      NOT NULL DEFAULT 0 CHECK (views >= 0),
    PRIMARY KEY (recipe_id, period_start_utc)
);
CREATE INDEX ix_recipe_view_daily_period ON recipe_view_daily (period_start_utc, recipe_id);

CREATE TABLE recipe_view_dedupe (
    session_key VARCHAR(64) NOT NULL,
    recipe_id   VARCHAR(64) NOT NULL REFERENCES recipe (id) ON DELETE CASCADE,
    expires_at  TIMESTAMPTZ NOT NULL,
    PRIMARY KEY (session_key, recipe_id)
);
CREATE INDEX ix_recipe_view_dedupe_expires_at ON recipe_view_dedupe (expires_at);
