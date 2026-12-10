"""Schedule durable reminders and track redacted run telemetry."""

from alembic import op

revision = "0007_operations"
down_revision = "0006_documents"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""CREATE TABLE reminder_jobs (
      id uuid PRIMARY KEY, created_at timestamptz NOT NULL DEFAULT now(),
      recipient_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      target_id uuid NOT NULL, kind varchar(24) NOT NULL
        CHECK (kind IN ('appointment_reminder', 'follow_up_reminder')),
      dedupe_key varchar(80) NOT NULL UNIQUE,
      status varchar(12) NOT NULL
        CHECK (status IN ('pending', 'running', 'done', 'cancelled', 'failed')),
      attempts integer NOT NULL CHECK (attempts >= 0),
      run_after timestamptz NOT NULL, due_at timestamptz NOT NULL,
      lease_until timestamptz, lease_token uuid
    )""")
    op.create_index(
        "ix_reminder_jobs_recipient_due",
        "reminder_jobs",
        ["recipient_id", "status", "run_after"],
    )
    op.execute("""CREATE TABLE notifications (
      id uuid PRIMARY KEY, created_at timestamptz NOT NULL DEFAULT now(),
      recipient_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      target_id uuid NOT NULL, kind varchar(24) NOT NULL
        CHECK (kind IN ('appointment_reminder', 'follow_up_reminder')),
      message varchar(160) NOT NULL, dedupe_key varchar(80) NOT NULL UNIQUE,
      due_at timestamptz NOT NULL, read_at timestamptz
    )""")
    op.create_index(
        "ix_notifications_recipient_created", "notifications", ["recipient_id", "created_at"]
    )
    op.execute("ALTER TABLE agent_runs ADD COLUMN input_tokens integer CHECK (input_tokens >= 0)")
    op.execute("ALTER TABLE agent_runs ADD COLUMN output_tokens integer CHECK (output_tokens >= 0)")
    op.execute("ALTER TABLE tool_calls ADD COLUMN latency_ms integer CHECK (latency_ms >= 0)")
    op.create_index("ix_agent_runs_monitoring_created", "agent_runs", ["created_at", "id"])
    op.create_index("ix_audit_logs_monitoring_created", "audit_logs", ["created_at", "id"])
    op.execute("""INSERT INTO reminder_jobs (
      id, recipient_id, target_id, kind, dedupe_key, status, attempts, run_after, due_at
    ) SELECT gen_random_uuid(), patients.user_id, appointments.id, 'appointment_reminder',
      'appointment_reminder:' || appointments.id::text, 'pending', 0,
      availability_slots.starts_at - interval '1 hour', availability_slots.starts_at
    FROM appointments
    JOIN patients ON appointments.patient_id = patients.id
    JOIN availability_slots ON appointments.slot_id = availability_slots.id
    WHERE appointments.status = 'confirmed' AND availability_slots.starts_at > now()""")


def downgrade() -> None:
    op.drop_index("ix_audit_logs_monitoring_created", table_name="audit_logs")
    op.drop_index("ix_agent_runs_monitoring_created", table_name="agent_runs")
    op.drop_column("tool_calls", "latency_ms")
    op.drop_column("agent_runs", "output_tokens")
    op.drop_column("agent_runs", "input_tokens")
    op.drop_table("notifications")
    op.drop_table("reminder_jobs")
