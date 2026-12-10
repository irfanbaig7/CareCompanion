from alembic import context
from app.core.settings import load_settings
from app.db.database import Base, database_engine
from app.modules.assistant import models as assistant_models  # noqa: F401
from app.modules.auth import models  # noqa: F401 - register auth tables on Base.metadata
from app.modules.documents import models as document_models  # noqa: F401
from app.modules.hospital import models as hospital_models  # noqa: F401
from app.modules.operations import models as operation_models  # noqa: F401
from app.modules.policies import models as policy_models  # noqa: F401

if context.is_offline_mode():
    context.configure(dialect_name="postgresql", target_metadata=Base.metadata, literal_binds=True)
    with context.begin_transaction():
        context.run_migrations()
else:
    settings = load_settings()
    if settings.database_url is None:
        raise RuntimeError("Set DATABASE_URL before running migrations.")
    engine = database_engine(str(settings.database_url))
    try:
        with engine.connect() as connection:
            context.configure(connection=connection, target_metadata=Base.metadata)
            with context.begin_transaction():
                context.run_migrations()
    finally:
        engine.dispose()
