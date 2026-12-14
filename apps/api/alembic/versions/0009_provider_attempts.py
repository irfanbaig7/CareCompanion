"""Record assistant provider attempts and support Groq."""

from alembic import op

revision = "0009_provider_attempts"
down_revision = "0008_agent_state"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE agent_runs ADD COLUMN provider_attempts jsonb NOT NULL DEFAULT '[]'")
    op.drop_constraint("agent_runs_provider_check", "agent_runs", type_="check")
    op.create_check_constraint(
        "agent_runs_provider_check", "agent_runs", "provider IN ('gemini', 'fixture', 'groq')"
    )


def downgrade() -> None:
    op.execute("UPDATE agent_runs SET provider = 'gemini' WHERE provider = 'groq'")
    op.drop_constraint("agent_runs_provider_check", "agent_runs", type_="check")
    op.create_check_constraint(
        "agent_runs_provider_check", "agent_runs", "provider IN ('gemini', 'fixture')"
    )
    op.drop_column("agent_runs", "provider_attempts")
