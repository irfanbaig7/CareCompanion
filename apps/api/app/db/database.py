from ssl import get_default_verify_paths

from sqlalchemy import Engine, create_engine
from sqlalchemy.engine import make_url
from sqlalchemy.orm import DeclarativeBase


class Base(DeclarativeBase):
    pass


def database_engine(database_url: str) -> Engine:
    url = make_url(database_url).set(drivername="postgresql+psycopg")
    # Bundled libpq may look for trusted certificates in a different directory than Python.
    ca_file = get_default_verify_paths().cafile or "system"
    url = url.update_query_dict({"sslmode": "verify-full", "sslrootcert": ca_file})
    return create_engine(
        url, pool_pre_ping=True, hide_parameters=True, connect_args={"connect_timeout": 8}
    )
