"""Shared test setup. The environment is configured BEFORE the app is imported, and a throw-away SQLite
file is used, so running the tests never touches your real portfolio database."""
import os
import tempfile
from pathlib import Path

_tmp = tempfile.mkdtemp(prefix="portfolio-test-")
DB_FILE = Path(_tmp, "test.db")
os.environ["DATABASE_URL"] = f"sqlite:///{DB_FILE.as_posix()}"
os.environ["SECRET_KEY"] = "test-secret-key-test-secret-key-test-secret-key"
os.environ["SEED_DEMO_CONTENT"] = "true"
os.environ["UPLOAD_DIR"] = str(Path(_tmp, "uploads"))

import pytest  # noqa: E402

ADMIN_USER, ADMIN_PASS = "tester", "a-very-long-test-passphrase"


@pytest.fixture()
def client():
    from fastapi.testclient import TestClient
    from app.core.security import limiter
    from app.main import app
    limiter.reset()
    with TestClient(app) as c:
        yield c


@pytest.fixture()
def admin_headers(client):
    from app.core.security import hash_password
    from app.database import SessionLocal
    from app.models import AdminUser
    with SessionLocal() as db:
        if not db.query(AdminUser).filter_by(username=ADMIN_USER).first():
            db.add(AdminUser(username=ADMIN_USER, password_hash=hash_password(ADMIN_PASS)))
            db.commit()
    tok = client.post("/api/auth/login", json={"username": ADMIN_USER, "password": ADMIN_PASS}).json()["access_token"]
    return {"Authorization": f"Bearer {tok}"}
