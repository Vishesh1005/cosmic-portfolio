"""One-off: copy your existing local SQLite data (profile, projects, admin account, messages...) into the hosted database.

    $env:DATABASE_URL = "<Supabase session-pooler URL>"
    python -m app.scripts.copy_sqlite_to_postgres                       # source defaults to backend/data/portfolio.db
    python -m app.scripts.copy_sqlite_to_postgres --source C:\\path\\to\\portfolio.db --replace

The target must be empty unless --replace is given (then its rows are deleted first). The source file is never modified
except for the safe additive column upgrade (a backup copy is taken first). Uploaded files are NOT copied: re-upload
them in the admin (they then go to Supabase Storage) or copy them into the bucket yourself.
"""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

from sqlalchemy import create_engine, delete, func, inspect, select, text

from ..config import BACKEND_DIR
from ..database import Base, engine, init_db, migrate_schema


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--source", default=str(BACKEND_DIR / "data" / "portfolio.db"))
    ap.add_argument("--replace", action="store_true", help="delete existing rows in the target first")
    args = ap.parse_args(argv)
    src_path = Path(args.source)
    if not src_path.exists():
        print(f"Source database not found: {src_path}")
        return 1
    if engine.dialect.name == "sqlite":
        print("DATABASE_URL still points to SQLite. Set it to your Postgres URL first.")
        return 1
    src = create_engine(f"sqlite:///{src_path.as_posix()}")
    migrate_schema(src)                         # make sure an older file has every column (backs the file up first)
    init_db()                                   # creates the tables in the target
    tables = [t for t in Base.metadata.sorted_tables if inspect(src).has_table(t.name)]
    with engine.begin() as tgt, src.connect() as s:
        existing = {t.name: tgt.execute(select(func.count()).select_from(t)).scalar() for t in tables}
        if any(existing.values()) and not args.replace:
            print("The target database already contains data: " + ", ".join(f"{k}={v}" for k, v in existing.items() if v)
                  + "\nRe-run with --replace to overwrite it.")
            return 1
        for t in reversed(tables):
            tgt.execute(delete(t))
        for t in tables:
            rows = [dict(r._mapping) for r in s.execute(select(t))]
            if rows:
                tgt.execute(t.insert(), rows)
            print(f"{t.name}: {len(rows)} row(s)")
            if rows and "id" in t.c and engine.dialect.name == "postgresql":     # keep auto-increment ids in step
                tgt.execute(text(f"SELECT setval(pg_get_serial_sequence('\"{t.name}\"', 'id'), (SELECT MAX(id) FROM \"{t.name}\"))"))
    print("Done. Start the API and sign in with your existing admin account.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
