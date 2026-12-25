CREATE TABLE post_reaction (
 post_id BIGINT NOT NULL REFERENCES post(id) ON DELETE CASCADE,
 member_id BIGINT NOT NULL REFERENCES member_account(id) ON DELETE CASCADE,
 kind VARCHAR(8) NOT NULL CHECK (kind IN ('like','love','yum','wow')),
 created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
 updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY(post_id, member_id)
);
CREATE INDEX ix_post_reaction_kind ON post_reaction(post_id, kind);
