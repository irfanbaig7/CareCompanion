"""Versioned policy sources, searchable chunks and message citations."""

from alembic import op

revision = "0005_policy"
down_revision = "0004_assistant"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""CREATE TABLE policies (
        id uuid PRIMARY KEY, created_at timestamptz NOT NULL DEFAULT now(),
        title varchar(160) NOT NULL, version varchar(32) NOT NULL,
        filename varchar(180) NOT NULL, source bytea NOT NULL, checksum char(64) NOT NULL,
        audience varchar(12) NOT NULL CHECK (audience IN ('all','patient','staff')),
        status varchar(16) NOT NULL CHECK
            (status IN ('draft','indexing','ready','published','archived','failed')),
        effective_at timestamptz NOT NULL, published_at timestamptz,
        published_by uuid REFERENCES users(id), indexed_at timestamptz,
        chunk_count integer NOT NULL DEFAULT 0, error_code varchar(40),
        UNIQUE (title, audience, version)
    )""")
    op.execute("""CREATE UNIQUE INDEX ux_policies_published
        ON policies (title, audience) WHERE status = 'published'""")
    op.execute("""CREATE TABLE document_chunks (
        id uuid PRIMARY KEY, policy_id uuid NOT NULL REFERENCES policies(id) ON DELETE CASCADE,
        chunk_index integer NOT NULL, page integer NOT NULL, section varchar(160),
        content text NOT NULL, embedding vector(768) NOT NULL,
        embedding_model varchar(40) NOT NULL,
        keywords tsvector GENERATED ALWAYS AS (to_tsvector('english',content)) STORED,
        UNIQUE (policy_id, chunk_index)
    )""")
    op.execute("CREATE INDEX ix_policy_keywords ON document_chunks USING gin (keywords)")
    op.execute("ALTER TABLE messages ADD COLUMN citations jsonb NOT NULL DEFAULT '[]'::jsonb")


def downgrade() -> None:
    op.drop_column("messages", "citations")
    op.drop_table("document_chunks")
    op.drop_table("policies")
