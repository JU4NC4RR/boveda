import os


class Config:
    """Runtime configuration, driven entirely by environment variables."""

    SECRET_KEY = os.environ.get("SECRET_KEY", "dev-secret-change-me")
    CURRENCY = os.environ.get("CURRENCY", "EUR")
    CURRENCY_LOCALE = os.environ.get("CURRENCY_LOCALE", "es-ES")

    @staticmethod
    def database_url() -> str:
        url = os.environ.get("DATABASE_URL")
        if url:
            # SQLAlchemy 2 needs the driver spelled out for psycopg 3.
            if url.startswith("postgres://"):
                url = url.replace("postgres://", "postgresql+psycopg://", 1)
            elif url.startswith("postgresql://"):
                url = url.replace("postgresql://", "postgresql+psycopg://", 1)
            return url

        user = os.environ.get("POSTGRES_USER", "ingresos")
        password = os.environ.get("POSTGRES_PASSWORD", "ingresos")
        host = os.environ.get("POSTGRES_HOST", "db")
        port = os.environ.get("POSTGRES_PORT", "5432")
        name = os.environ.get("POSTGRES_DB", "ingresos")
        return f"postgresql+psycopg://{user}:{password}@{host}:{port}/{name}"
