"""Add persistent LangGraph checkpoints and assistant action trace fields."""

from alembic import op

revision = "0008_agent_state"
down_revision = "0007_operations"
branch_labels = None
depends_on = None

CHECKPOINT_TABLES = ("checkpoints", "checkpoint_blobs", "checkpoint_writes")


def upgrade() -> None:
    op.execute("""CREATE TABLE checkpoint_migrations (v integer PRIMARY KEY)""")
    op.execute("""CREATE TABLE checkpoints (
        thread_id text NOT NULL, checkpoint_ns text NOT NULL DEFAULT '',
        checkpoint_id text NOT NULL, parent_checkpoint_id text, type text,
        checkpoint jsonb NOT NULL, metadata jsonb NOT NULL DEFAULT '{}',
        PRIMARY KEY (thread_id, checkpoint_ns, checkpoint_id)
    )""")
    op.execute("""CREATE TABLE checkpoint_blobs (
        thread_id text NOT NULL, checkpoint_ns text NOT NULL DEFAULT '',
        channel text NOT NULL, version text NOT NULL, type text NOT NULL, blob bytea,
        PRIMARY KEY (thread_id, checkpoint_ns, channel, version)
    )""")
    op.execute("""CREATE TABLE checkpoint_writes (
        thread_id text NOT NULL, checkpoint_ns text NOT NULL DEFAULT '',
        checkpoint_id text NOT NULL, task_id text NOT NULL, idx integer NOT NULL,
        channel text NOT NULL, type text, blob bytea NOT NULL, task_path text NOT NULL DEFAULT '',
        PRIMARY KEY (thread_id, checkpoint_ns, checkpoint_id, task_id, idx)
    )""")
    for table in CHECKPOINT_TABLES:
        op.create_index(f"{table}_thread_id_idx", table, ["thread_id"])
    op.execute("INSERT INTO checkpoint_migrations SELECT generate_series(0, 9)")
    op.execute("ALTER TABLE tool_calls ADD COLUMN transport varchar(16) NOT NULL DEFAULT 'local'")
    op.execute("ALTER TABLE approvals ADD COLUMN ticket_id uuid REFERENCES tickets(id)")
    op.execute("ALTER TABLE approvals DROP CONSTRAINT approvals_action_type_check")
    op.execute("""ALTER TABLE approvals ADD CONSTRAINT approvals_action_type_check
        CHECK (action_type IN ('book', 'reschedule', 'cancel', 'ticket', 'escalation'))""")


def downgrade() -> None:
    op.execute("DELETE FROM approvals WHERE action_type IN ('ticket', 'escalation')")
    op.execute("ALTER TABLE approvals DROP CONSTRAINT approvals_action_type_check")
    op.execute("""ALTER TABLE approvals ADD CONSTRAINT approvals_action_type_check
        CHECK (action_type IN ('book', 'reschedule', 'cancel'))""")
    op.drop_column("approvals", "ticket_id")
    op.drop_column("tool_calls", "transport")
    for table in (*CHECKPOINT_TABLES, "checkpoint_migrations"):
        op.drop_table(table)
