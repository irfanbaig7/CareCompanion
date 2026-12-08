"""Create the hospital operations, billing and support records."""

from alembic import op

revision = "0003_hospital"
down_revision = "0002_auth"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""CREATE TABLE patients (
      id uuid PRIMARY KEY, created_at timestamptz NOT NULL DEFAULT now(),
      user_id uuid NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
      patient_number varchar(40) NOT NULL UNIQUE,
      date_of_birth date, contact varchar(32)
    )""")
    op.execute("""INSERT INTO patients (id, user_id, patient_number)
      SELECT id, id, CONCAT('P-', replace(id::text, '-', '')) FROM users WHERE role = 'patient'""")
    op.execute("""CREATE TABLE departments (
      id uuid PRIMARY KEY, created_at timestamptz NOT NULL DEFAULT now(),
      name varchar(100) NOT NULL UNIQUE, active boolean NOT NULL
    )""")
    op.execute("""CREATE TABLE doctors (
      id uuid PRIMARY KEY, created_at timestamptz NOT NULL DEFAULT now(),
      user_id uuid NOT NULL UNIQUE REFERENCES users(id),
      department_id uuid NOT NULL REFERENCES departments(id),
      specialty varchar(120) NOT NULL, active boolean NOT NULL
    )""")
    op.execute("""CREATE TABLE care_assignments (
      id uuid PRIMARY KEY, created_at timestamptz NOT NULL DEFAULT now(),
      patient_id uuid NOT NULL REFERENCES patients(id),
      doctor_id uuid NOT NULL REFERENCES doctors(id),
      created_by uuid NOT NULL REFERENCES users(id), active boolean NOT NULL,
      UNIQUE (patient_id, doctor_id)
    )""")
    op.execute("""CREATE TABLE availability_slots (
      id uuid PRIMARY KEY, created_at timestamptz NOT NULL DEFAULT now(),
      doctor_id uuid NOT NULL REFERENCES doctors(id), starts_at timestamptz NOT NULL,
      ends_at timestamptz NOT NULL, active boolean NOT NULL,
      CONSTRAINT valid_slot_interval CHECK (ends_at > starts_at)
    )""")
    op.execute("""CREATE TABLE appointments (
      id uuid PRIMARY KEY, created_at timestamptz NOT NULL DEFAULT now(),
      patient_id uuid NOT NULL REFERENCES patients(id),
      doctor_id uuid NOT NULL REFERENCES doctors(id),
      slot_id uuid NOT NULL REFERENCES availability_slots(id),
      created_by uuid NOT NULL REFERENCES users(id),
      status varchar(16) NOT NULL
        CHECK (status IN ('confirmed', 'cancelled', 'completed', 'no_show')),
      reason varchar(240), version integer NOT NULL CHECK (version > 0)
    )""")
    op.execute("""CREATE UNIQUE INDEX ux_appointment_confirmed_slot ON appointments (slot_id)
      WHERE status = 'confirmed'""")
    op.execute("""CREATE TABLE appointment_events (
      id uuid PRIMARY KEY, created_at timestamptz NOT NULL DEFAULT now(),
      appointment_id uuid NOT NULL REFERENCES appointments(id),
      actor_id uuid NOT NULL REFERENCES users(id),
      old_status varchar(16), new_status varchar(16) NOT NULL,
      old_slot_id uuid REFERENCES availability_slots(id),
      new_slot_id uuid NOT NULL REFERENCES availability_slots(id)
    )""")
    op.execute("""CREATE TABLE appointment_operations (
      actor_id uuid NOT NULL REFERENCES users(id), key varchar(96) NOT NULL,
      fingerprint varchar(64) NOT NULL,
      appointment_id uuid REFERENCES appointments(id), PRIMARY KEY (actor_id, key)
    )""")
    op.execute("""CREATE TABLE bills (
      id uuid PRIMARY KEY, created_at timestamptz NOT NULL DEFAULT now(),
      patient_id uuid NOT NULL REFERENCES patients(id),
      appointment_id uuid REFERENCES appointments(id),
      bill_number varchar(40) NOT NULL UNIQUE,
      status varchar(20) NOT NULL CHECK (status IN ('unpaid', 'partially_paid', 'paid', 'void')),
      total numeric(14,2) NOT NULL CHECK (total >= 0),
      currency varchar(3) NOT NULL CHECK (currency = 'INR')
    )""")
    op.execute("""CREATE TABLE bill_items (
      id uuid PRIMARY KEY, created_at timestamptz NOT NULL DEFAULT now(),
      bill_id uuid NOT NULL REFERENCES bills(id), description varchar(180) NOT NULL,
      quantity integer NOT NULL CHECK (quantity > 0),
      unit_amount numeric(12,2) NOT NULL CHECK (unit_amount >= 0)
    )""")
    op.execute("""CREATE TABLE tickets (
      id uuid PRIMARY KEY, created_at timestamptz NOT NULL DEFAULT now(),
      patient_id uuid NOT NULL REFERENCES patients(id),
      created_by uuid NOT NULL REFERENCES users(id),
      assigned_to uuid REFERENCES users(id), category varchar(32) NOT NULL,
      priority varchar(16) NOT NULL CHECK (priority IN ('normal', 'high')),
      status varchar(16) NOT NULL CHECK (status IN ('open', 'in_progress', 'resolved', 'closed')),
      subject varchar(150) NOT NULL, description text NOT NULL
    )""")
    op.execute("""CREATE TABLE ticket_events (
      id uuid PRIMARY KEY, created_at timestamptz NOT NULL DEFAULT now(),
      ticket_id uuid NOT NULL REFERENCES tickets(id), actor_id uuid NOT NULL REFERENCES users(id),
      event_type varchar(32) NOT NULL, note text NOT NULL
    )""")
    op.create_index("ix_slots_doctor_start", "availability_slots", ["doctor_id", "starts_at"])
    op.create_index("ix_appointments_patient", "appointments", ["patient_id"])
    op.create_index("ix_appointments_doctor", "appointments", ["doctor_id"])
    op.create_index("ix_assignments_doctor", "care_assignments", ["doctor_id", "active"])
    op.create_index("ix_bills_patient", "bills", ["patient_id"])
    op.create_index("ix_tickets_patient", "tickets", ["patient_id"])
    op.create_index("ix_ticket_events_ticket", "ticket_events", ["ticket_id"])


def downgrade() -> None:
    for table in (
        "ticket_events",
        "tickets",
        "bill_items",
        "bills",
        "appointment_operations",
        "appointment_events",
        "appointments",
        "availability_slots",
        "care_assignments",
        "doctors",
        "departments",
        "patients",
    ):
        op.drop_table(table)
