"""Store private synthetic document metadata and clinician-reviewed summaries."""

from alembic import op

revision = "0006_documents"
down_revision = "0005_policy"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""CREATE TABLE documents (
      id uuid PRIMARY KEY, created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      patient_id uuid NOT NULL REFERENCES patients(id),
      uploader_id uuid NOT NULL REFERENCES users(id),
      filename varchar(160) NOT NULL, storage_key varchar(160) NOT NULL UNIQUE,
      mime_type varchar(64) NOT NULL CHECK (mime_type = 'application/pdf'),
      size_bytes integer NOT NULL CHECK (size_bytes BETWEEN 1 AND 10485760),
      content_hash varchar(64) NOT NULL, page_count integer NOT NULL
        CHECK (page_count BETWEEN 1 AND 30),
      status varchar(20) NOT NULL
        CHECK (status IN ('uploaded', 'processing', 'review_required', 'published', 'failed')),
      error_code varchar(40), version integer NOT NULL CHECK (version > 0),
      UNIQUE (patient_id, content_hash)
    )""")
    op.execute("""CREATE TABLE discharge_summaries (
      document_id uuid PRIMARY KEY REFERENCES documents(id) ON DELETE CASCADE,
      title varchar(200), discharge_date date, follow_up_date date, follow_up_at timestamptz,
      instructions jsonb NOT NULL, department varchar(160), contact varchar(180),
      plain_language text, source_pages jsonb NOT NULL,
      review_status varchar(16) NOT NULL CHECK (review_status IN ('draft','reviewed','published')),
      reviewer_id uuid REFERENCES users(id),
      review_updated_at timestamptz, published_at timestamptz,
      CHECK (review_status = 'draft' OR reviewer_id IS NOT NULL),
      CHECK ((review_status = 'published') = (published_at IS NOT NULL))
    )""")
    op.create_index("ix_documents_patient_status", "documents", ["patient_id", "status"])


def downgrade() -> None:
    op.drop_table("discharge_summaries")
    op.drop_table("documents")
