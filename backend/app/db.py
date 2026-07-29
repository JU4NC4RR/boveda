import logging
import time

from sqlalchemy import create_engine, text
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import scoped_session, sessionmaker

from .config import Config
from .models import Base

log = logging.getLogger(__name__)

engine = create_engine(
    Config.database_url(),
    pool_pre_ping=True,
    pool_size=5,
    max_overflow=10,
    future=True,
)

SessionLocal = scoped_session(
    sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)
)


# Idempotent DDL applied before create_all, so an existing database is upgraded
# in place instead of ending up with two half-populated tables.
MIGRATIONS: list[tuple[str, str]] = [
    (
        "incomes -> movements",
        """
        DO $$
        BEGIN
          IF EXISTS (SELECT 1 FROM information_schema.tables
                     WHERE table_schema = 'public' AND table_name = 'incomes')
             AND NOT EXISTS (SELECT 1 FROM information_schema.tables
                             WHERE table_schema = 'public' AND table_name = 'movements')
          THEN
            ALTER TABLE incomes RENAME TO movements;
          END IF;
        END $$;
        """,
    ),
    (
        "received_on -> occurred_on",
        """
        DO $$
        BEGIN
          IF EXISTS (SELECT 1 FROM information_schema.columns
                     WHERE table_schema = 'public' AND table_name = 'movements'
                       AND column_name = 'received_on')
          THEN
            ALTER TABLE movements RENAME COLUMN received_on TO occurred_on;
          END IF;
        END $$;
        """,
    ),
    (
        "add movements.kind",
        """
        DO $$
        BEGIN
          IF EXISTS (SELECT 1 FROM information_schema.tables
                     WHERE table_schema = 'public' AND table_name = 'movements')
          THEN
            ALTER TABLE movements
              ADD COLUMN IF NOT EXISTS kind VARCHAR(7) NOT NULL DEFAULT 'income';
          END IF;
        END $$;
        """,
    ),
    (
        "kind check constraint",
        """
        DO $$
        BEGIN
          IF EXISTS (SELECT 1 FROM information_schema.tables
                     WHERE table_schema = 'public' AND table_name = 'movements')
             AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ck_movement_kind')
          THEN
            ALTER TABLE movements
              ADD CONSTRAINT ck_movement_kind CHECK (kind IN ('income', 'expense'));
          END IF;
        END $$;
        """,
    ),
]


def wait_for_db(attempts: int = 30, delay: float = 2.0) -> None:
    """Postgres accepts TCP before it accepts queries, so poll until it answers."""
    for attempt in range(1, attempts + 1):
        try:
            with engine.connect() as conn:
                conn.execute(text("SELECT 1"))
            log.info("Database is ready (attempt %s)", attempt)
            return
        except OperationalError as exc:
            log.warning("Database not ready yet (%s/%s): %s", attempt, attempts, exc)
            time.sleep(delay)
    raise RuntimeError("Database did not become available in time")


def run_migrations() -> None:
    with engine.begin() as conn:
        for label, statement in MIGRATIONS:
            conn.execute(text(statement))
            log.info("Migration applied: %s", label)


def init_db() -> None:
    wait_for_db()
    run_migrations()
    Base.metadata.create_all(engine)
    log.info("Schema ensured")
