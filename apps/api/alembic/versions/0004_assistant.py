"""Persist assistant conversations, run state, tool results and action approvals."""

from alembic import op

revision = "0004_assistant"
down_revision = "0003_hospital"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""CREATE TABLE conversations (
      id uuid PRIMARY KEY, created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      owner_user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title varchar(100) NOT NULL
    )""")
    op.execute("""CREATE TABLE agent_runs (
      id uuid PRIMARY KEY, created_at timestamptz NOT NULL DEFAULT now(),
      conversation_id uuid NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      actor_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      status varchar(16) NOT NULL
        CHECK (status IN ('queued', 'running', 'completed', 'failed', 'cancelled')),
      provider varchar(16) NOT NULL CHECK (provider IN ('gemini','fixture')),
      model varchar(60) NOT NULL, label varchar(100) NOT NULL,
      error_code varchar(40), finished_at timestamptz
    )""")
    op.execute("""CREATE UNIQUE INDEX ux_agent_runs_active_conversation
      ON agent_runs (conversation_id)
      WHERE status IN ('queued','running')""")
    op.execute("""CREATE TABLE messages (
      id uuid PRIMARY KEY, created_at timestamptz NOT NULL DEFAULT now(),
      conversation_id uuid NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      run_id uuid NOT NULL REFERENCES agent_runs(id) ON DELETE CASCADE,
      role varchar(12) NOT NULL CHECK (role IN ('user', 'assistant')), content text NOT NULL,
      UNIQUE (run_id, role)
    )""")
    op.execute("""CREATE TABLE tool_calls (
      id uuid PRIMARY KEY, created_at timestamptz NOT NULL DEFAULT now(),
      run_id uuid NOT NULL REFERENCES agent_runs(id) ON DELETE CASCADE, name varchar(40) NOT NULL,
      status varchar(16) NOT NULL, items jsonb NOT NULL
    )""")
    op.execute("""CREATE TABLE approvals (
      id uuid PRIMARY KEY, created_at timestamptz NOT NULL DEFAULT now(),
      run_id uuid NOT NULL UNIQUE REFERENCES agent_runs(id) ON DELETE CASCADE,
      actor_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      action_type varchar(20) NOT NULL CHECK (action_type IN ('book', 'reschedule', 'cancel')),
      payload jsonb NOT NULL, payload_hash varchar(64) NOT NULL,
      status varchar(16) NOT NULL
        CHECK (status IN ('pending', 'executed', 'rejected', 'expired', 'failed')),
      expires_at timestamptz NOT NULL, decided_at timestamptz,
      version integer NOT NULL CHECK (version > 0), appointment_id uuid
    )""")
    op.create_index(
        "ix_conversations_owner_updated", "conversations", ["owner_user_id", "updated_at"]
    )
    op.create_index(
        "ix_messages_conversation_created", "messages", ["conversation_id", "created_at"]
    )
    op.create_index("ix_agent_runs_actor_created", "agent_runs", ["actor_id", "created_at"])
    op.create_index("ix_tool_calls_run", "tool_calls", ["run_id"])
    op.create_index("ix_approvals_actor_created", "approvals", ["actor_id", "created_at"])


def downgrade() -> None:
    for table in ("approvals", "tool_calls", "messages", "agent_runs", "conversations"):
        op.drop_table(table)
