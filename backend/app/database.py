"""Database engine and session handling (SQLAlchemy 2.x). SQLite locally, any SQLAlchemy URL in production."""
from __future__ import annotations

from pathlib import Path

from sqlalchemy import create_engine, event
from sqlalchemy.orm import DeclarativeBase, sessionmaker

from .config import settings

_is_sqlite = settings.database_url.startswith("sqlite")
if _is_sqlite:
    db_path = settings.database_url.replace("sqlite:///", "", 1)
    if db_path and db_path != ":memory:":
        Path(db_path).parent.mkdir(parents=True, exist_ok=True)

_url = settings.database_url
for _legacy in ("postgres://", "postgresql://"):   # hosts hand out plain URLs; we use the psycopg 3 driver
    if _url.startswith(_legacy):
        _url = "postgresql+psycopg://" + _url[len(_legacy):]
        break

if _is_sqlite:
    engine = create_engine(_url, connect_args={"check_same_thread": False}, pool_pre_ping=True)
else:   # hosted Postgres (Supabase pooler): small pool, recycle idle connections, verify before use
    engine = create_engine(_url, pool_pre_ping=True, pool_size=5, max_overflow=2, pool_recycle=240)

if _is_sqlite:
    @event.listens_for(engine, "connect")
    def _sqlite_pragmas(dbapi_conn, _):  # noqa: ANN001
        cur = dbapi_conn.cursor()
        cur.execute("PRAGMA foreign_keys=ON")
        cur.execute("PRAGMA journal_mode=WAL")
        cur.close()

SessionLocal = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)


class Base(DeclarativeBase):
    pass


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def _literal_default(col, eng=None) -> str:
    """SQL literal used when an old database lacks a column that the code now has."""
    from sqlalchemy import JSON, Boolean, Float, Integer
    t = col.type
    if isinstance(t, JSON):
        return "'[]'"
    if isinstance(t, Boolean):
        return "0" if (eng or engine).dialect.name == "sqlite" else "false"
    if isinstance(t, (Integer, Float)):
        return "0"
    return "''"


def _sqlite_file(eng) -> Path | None:
    if eng.url.get_backend_name() != "sqlite" or not eng.url.database or eng.url.database == ":memory:":
        return None
    return Path(eng.url.database)


def backup_sqlite(reason: str = "manual", eng=None) -> Path | None:
    """Copy the SQLite file to <data folder>/backups/ (no-op for other databases or an empty/new database)."""
    eng = eng or engine
    src = _sqlite_file(eng)
    if not src or not src.exists() or src.stat().st_size == 0:
        return None
    import shutil
    from datetime import datetime
    dest_dir = src.parent / "backups"
    dest_dir.mkdir(parents=True, exist_ok=True)
    dest = dest_dir / f"{src.stem}-{reason}-{datetime.now().strftime('%Y%m%d-%H%M%S-%f')}{src.suffix}"
    try:
        with eng.connect() as c:                          # fold the WAL file into the main file first
            c.exec_driver_sql("PRAGMA wal_checkpoint(TRUNCATE)")
    except Exception:  # noqa: BLE001
        pass
    shutil.copy2(src, dest)
    return dest


def migrate_schema(eng=None) -> list[str]:
    """Safe, additive schema upgrade: ADDS columns that the code has and an older database lacks. It never drops,
    renames or rewrites anything. A timestamped copy of the SQLite file is taken first when columns must be added.
    (New tables are created afterwards by create_all.)"""
    from sqlalchemy import inspect
    eng = eng or engine
    insp = inspect(eng)
    missing: list[tuple[str, object]] = []
    for table in Base.metadata.sorted_tables:
        if not insp.has_table(table.name):
            continue
        have = {c["name"] for c in insp.get_columns(table.name)}
        missing += [(table.name, c) for c in table.columns if c.name not in have]
    if not missing:
        return []
    backup_sqlite("pre-migration", eng)
    added = []
    with eng.begin() as conn:
        for tname, col in missing:
            conn.exec_driver_sql(f'ALTER TABLE "{tname}" ADD COLUMN "{col.name}" {col.type.compile(eng.dialect)} DEFAULT {_literal_default(col, eng)}')
            added.append(f"{tname}.{col.name}")
    return added


def init_db() -> None:
    from . import models  # noqa: F401  (registers tables)
    migrate_schema()
    Base.metadata.create_all(bind=engine)
