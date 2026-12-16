-- Danh mục
CREATE TABLE cuisine (
    id      VARCHAR(64)  PRIMARY KEY,
    name_vi VARCHAR(100) NOT NULL,
    name_en VARCHAR(100) NOT NULL
);

CREATE TABLE unit (
    id      VARCHAR(64)  PRIMARY KEY,
    name_vi VARCHAR(100) NOT NULL,
    name_en VARCHAR(100) NOT NULL
);

CREATE TABLE ingredient (
    id                VARCHAR(64)  PRIMARY KEY,
    name_vi           VARCHAR(150) NOT NULL,
    name_en           VARCHAR(150) NOT NULL,
    default_available BOOLEAN      NOT NULL DEFAULT FALSE
);

-- Alias không được mơ hồ: một alias chỉ thuộc về một nguyên liệu
CREATE TABLE ingredient_alias (
    id            BIGSERIAL    PRIMARY KEY,
    ingredient_id VARCHAR(64)  NOT NULL REFERENCES ingredient (id),
    alias         VARCHAR(150) NOT NULL
);
CREATE UNIQUE INDEX uq_ingredient_alias_lower ON ingredient_alias (LOWER(alias));

-- Công thức
CREATE TABLE recipe (
    id                  VARCHAR(64)  PRIMARY KEY,
    title               VARCHAR(200) NOT NULL,
    language            VARCHAR(8)   NOT NULL,
    cuisine_id          VARCHAR(64)  NOT NULL REFERENCES cuisine (id),
    servings            INTEGER      NOT NULL CHECK (servings > 0),
    status              VARCHAR(16)  NOT NULL CHECK (status IN ('draft', 'approved', 'withdrawn')),
    source_title        VARCHAR(300),
    source_url          VARCHAR(1000),
    source_accessed_on  DATE,
    review_notes        TEXT,
    version             BIGINT       NOT NULL DEFAULT 0,
    created_at          TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
CREATE INDEX ix_recipe_status ON recipe (status);

CREATE TABLE recipe_ingredient (
    id            BIGSERIAL    PRIMARY KEY,
    recipe_id     VARCHAR(64)  NOT NULL REFERENCES recipe (id) ON DELETE CASCADE,
    position      INTEGER      NOT NULL,
    ingredient_id VARCHAR(64)  NOT NULL REFERENCES ingredient (id),
    amount_text   VARCHAR(100) NOT NULL,
    unit_id       VARCHAR(64)  REFERENCES unit (id),
    role          VARCHAR(16)  NOT NULL CHECK (role IN ('main', 'secondary')),
    optional      BOOLEAN      NOT NULL DEFAULT FALSE
);
CREATE INDEX ix_recipe_ingredient_recipe ON recipe_ingredient (recipe_id);

CREATE TABLE recipe_step (
    recipe_id VARCHAR(64) NOT NULL REFERENCES recipe (id) ON DELETE CASCADE,
    position  INTEGER     NOT NULL,
    content   TEXT        NOT NULL,
    PRIMARY KEY (recipe_id, position)
);

-- Audit: quyết định duyệt/sửa phải ghi cùng transaction
CREATE TABLE audit_log (
    id          BIGSERIAL    PRIMARY KEY,
    actor       VARCHAR(100) NOT NULL,
    action      VARCHAR(64)  NOT NULL,
    target_type VARCHAR(64)  NOT NULL,
    target_id   VARCHAR(64)  NOT NULL,
    detail      TEXT,
    created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
