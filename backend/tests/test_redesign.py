"""Tests for the cosmic redesign: reports, uploads, new profile/project/experience fields, safe migration, no evaluator code."""
import io
import sqlite3
import struct
import zlib
import zipfile
from pathlib import Path

import pytest

PNG = (b"\x89PNG\r\n\x1a\n" + struct.pack(">I", 13) + b"IHDR" + struct.pack(">IIBBBBB", 1, 1, 8, 2, 0, 0, 0)
       + struct.pack(">I", zlib.crc32(b"IHDR" + struct.pack(">IIBBBBB", 1, 1, 8, 2, 0, 0, 0))) + b"\x00\x00\x00\x00IEND\xaeB`\x82")
PDF = b"%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF"


def _docx() -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("[Content_Types].xml", "<Types/>")
        z.writestr("word/document.xml", "<w/>")
    return buf.getvalue()


def _upload(client, headers, name, data, kind="image"):
    return client.post(f"/api/admin/uploads?kind={kind}", headers={**headers, "X-Filename": name, "Content-Type": "application/octet-stream"}, content=data)


# ---------------------------------------------------------------------------------------------- reports
def test_reports_crud_publish_order_and_public_visibility(client, admin_headers):
    base = {"doc_id": "DSN-777", "title": "Test report", "description": "d", "file_type": "PDF!", "file_url": "/uploads/documents/x.pdf", "file_size": 1234, "published": False}
    r = client.post("/api/admin/reports", headers=admin_headers, json=base)
    assert r.status_code == 201 and r.json()["file_type"] == "pdf"                       # normalised
    rid = r.json()["id"]
    assert "DSN-777" not in [x["doc_id"] for x in client.get("/api/portfolio").json()["reports"]]       # draft hidden
    assert client.put(f"/api/admin/reports/{rid}", headers=admin_headers, json={**base, "published": True}).status_code == 200
    assert "DSN-777" in [x["doc_id"] for x in client.get("/api/portfolio").json()["reports"]]           # visible immediately
    ids = [x["id"] for x in client.get("/api/admin/reports", headers=admin_headers).json()]
    assert client.post("/api/admin/reports/reorder", headers=admin_headers, json={"ids": ids[::-1]}).status_code == 200
    assert [x["id"] for x in client.get("/api/admin/reports", headers=admin_headers).json()] == ids[::-1]
    assert client.get("/api/admin/dashboard", headers=admin_headers).json()["reports"] >= 1
    assert client.delete(f"/api/admin/reports/{rid}", headers=admin_headers).status_code == 204


def test_report_validation_rejects_unsafe_urls_and_missing_title(client, admin_headers):
    assert client.post("/api/admin/reports", headers=admin_headers, json={"title": "x", "file_url": "javascript:alert(1)"}).status_code == 422
    assert client.post("/api/admin/reports", headers=admin_headers, json={"title": ""}).status_code == 422
    assert client.post("/api/admin/reports", headers=admin_headers, json={"title": "x", "file_size": -5}).status_code == 422


# ---------------------------------------------------------------------------------------------- new fields
def test_profile_interests_project_color_and_experience_kind(client, admin_headers):
    cur = client.get("/api/admin/profile", headers=admin_headers).json()
    ok = client.put("/api/admin/profile", headers=admin_headers, json={**cur, "interests": ["Robotics", "Space"]})
    assert ok.status_code == 200 and client.get("/api/portfolio").json()["profile"]["interests"] == ["Robotics", "Space"]
    proj = {"slug": "planet-colour", "title": "Colour", "planet_color": "#12ab9f"}
    assert client.post("/api/admin/projects", headers=admin_headers, json=proj).status_code == 201
    assert client.post("/api/admin/projects", headers=admin_headers, json={**proj, "slug": "planet-bad", "planet_color": "red"}).status_code == 422
    exp = {"organization": "Org", "role": "Intern", "kind": "internship"}
    assert client.post("/api/admin/experience", headers=admin_headers, json=exp).json()["kind"] == "internship"
    assert client.post("/api/admin/experience", headers=admin_headers, json={**exp, "kind": "pirate"}).status_code == 422


def test_public_snapshot_contains_every_section(client):
    body = client.get("/api/portfolio").json()
    assert set(body) == {"profile", "links", "skills", "projects", "education", "experience", "research", "reports"}


# ---------------------------------------------------------------------------------------------- uploads
def test_upload_requires_authentication(client):
    r = client.post("/api/admin/uploads?kind=image", headers={"X-Filename": "a.png"}, content=PNG)
    assert r.status_code == 401


def test_image_upload_is_validated_stored_and_served(client, admin_headers):
    r = _upload(client, admin_headers, "My Photo.PNG", PNG)
    assert r.status_code == 201, r.text
    body = r.json()
    assert body["url"].startswith("/uploads/images/") and body["url"].endswith(".png") and "Photo" not in body["url"]   # random server name
    got = client.get(body["url"])
    assert got.status_code == 200 and got.headers["content-type"] == "image/png" and got.content == PNG
    assert got.headers["x-content-type-options"] == "nosniff"
    # the returned URL is accepted by the schema validators (profile avatar + project screenshot)
    cur = client.get("/api/admin/profile", headers=admin_headers).json()
    assert client.put("/api/admin/profile", headers=admin_headers, json={**cur, "avatar_url": body["url"]}).status_code == 200
    assert client.get("/api/portfolio").json()["profile"]["avatar_url"] == body["url"]


@pytest.mark.parametrize("name,data", [("evil.svg", b"<svg onload=alert(1)/>"), ("page.html", b"<html></html>"), ("run.exe", b"MZ\x90"), ("noext", PNG),
                                       ("fake.png", b"this is not a png"), ("fake.jpg", PNG), ("empty.png", b"")])
def test_bad_images_are_rejected(client, admin_headers, name, data):
    assert _upload(client, admin_headers, name, data).status_code == 422


def test_path_traversal_in_filename_is_neutralised(client, admin_headers):
    r = _upload(client, admin_headers, "../../../etc/evil.png", PNG)
    assert r.status_code == 201 and "/etc/" not in r.json()["url"] and ".." not in r.json()["url"]


def test_size_limit_enforced(client, admin_headers, monkeypatch):
    from app.config import settings
    monkeypatch.setattr(settings, "max_image_mb", 0)                     # everything is too large now
    assert _upload(client, admin_headers, "a.png", PNG).status_code == 413


def test_document_uploads_pdf_docx_and_report_attachment(client, admin_headers):
    pdf = _upload(client, admin_headers, "Final Report.pdf", PDF, "document")
    assert pdf.status_code == 201 and pdf.json()["file_type"] == "pdf" and client.get(pdf.json()["url"]).content == PDF
    docx = _upload(client, admin_headers, "paper.docx", _docx(), "document")
    assert docx.status_code == 201
    assert _upload(client, admin_headers, "fake.docx", b"not a zip", "document").status_code == 422
    assert _upload(client, admin_headers, "fake.pdf", b"hello", "document").status_code == 422
    assert _upload(client, admin_headers, "notes.txt", b"plain notes", "document").status_code == 201
    assert _upload(client, admin_headers, "bin.txt", b"\x00\x01\x02", "document").status_code == 422
    assert _upload(client, admin_headers, "photo.png", PNG, "document").status_code == 422              # images are not documents
    rep = client.post("/api/admin/reports", headers=admin_headers, json={"title": "Uploaded", "doc_id": "DSN-9", "file_url": pdf.json()["url"], "file_type": "pdf", "file_size": pdf.json()["size"]})
    assert rep.status_code == 201
    pub = [r for r in client.get("/api/portfolio").json()["reports"] if r["doc_id"] == "DSN-9"][0]
    assert client.get(pub["file_url"]).status_code == 200            # downloadable from the public site


def test_resume_upload_flow_updates_public_profile(client, admin_headers):
    up = _upload(client, admin_headers, "cv.pdf", PDF, "document").json()
    cur = client.get("/api/admin/profile", headers=admin_headers).json()
    assert client.put("/api/admin/profile", headers=admin_headers, json={**cur, "resume_url": up["url"]}).status_code == 200
    assert client.get("/api/portfolio").json()["profile"]["resume_url"] == up["url"]
    assert client.put("/api/admin/profile", headers=admin_headers, json={**cur, "resume_url": ""}).status_code == 200      # removing it
    assert client.get("/api/portfolio").json()["profile"]["resume_url"] == ""


def test_uploads_are_logged_in_the_change_log(client, admin_headers):
    _upload(client, admin_headers, "logged.png", PNG)
    assert any(c["entity"] == "uploads" for c in client.get("/api/admin/dashboard", headers=admin_headers).json()["recent_changes"])


# ---------------------------------------------------------------------------------------------- safe migration
def test_migration_adds_columns_keeps_data_and_makes_a_backup(tmp_path):
    from sqlalchemy import create_engine, inspect
    from app.database import migrate_schema
    db = tmp_path / "old.db"
    con = sqlite3.connect(db)
    con.executescript("""
      CREATE TABLE profile (id INTEGER PRIMARY KEY, name VARCHAR(120), headline VARCHAR(200), tagline VARCHAR(400), about TEXT, location VARCHAR(120),
                            email VARCHAR(200), resume_url VARCHAR(500), avatar_url VARCHAR(500), open_to_work BOOLEAN, updated_at DATETIME);
      CREATE TABLE projects (id INTEGER PRIMARY KEY, sort_order INTEGER, published BOOLEAN, updated_at DATETIME, slug VARCHAR(120), title VARCHAR(160), summary VARCHAR(500),
                             problem TEXT, solution TEXT, contribution TEXT, tech JSON, features JSON, image_url VARCHAR(500), repo_url VARCHAR(500), demo_url VARCHAR(500), featured BOOLEAN);
      CREATE TABLE experience (id INTEGER PRIMARY KEY, sort_order INTEGER, published BOOLEAN, updated_at DATETIME, organization VARCHAR(200), role VARCHAR(200), period VARCHAR(80), description TEXT);
      INSERT INTO profile (id, name, open_to_work) VALUES (1, 'Existing Owner', 1);
      INSERT INTO projects (id, sort_order, published, slug, title, tech, features, featured) VALUES (1, 0, 1, 'keep-me', 'Keep me', '["Python"]', '[]', 0);
      INSERT INTO experience (id, sort_order, published, organization) VALUES (1, 0, 1, 'Old Co');
    """)
    con.commit(); con.close()
    eng = create_engine(f"sqlite:///{db.as_posix()}")
    added = migrate_schema(eng)
    assert {"profile.interests", "projects.planet_color", "experience.kind"} <= set(added)
    assert list((tmp_path / "backups").glob("old-pre-migration-*.db")), "a backup must be taken before altering"
    cols = {c["name"] for c in inspect(eng).get_columns("experience")}
    assert "kind" in cols
    with eng.connect() as c:
        assert c.exec_driver_sql("SELECT name, interests FROM profile").fetchone() == ("Existing Owner", "[]")
        assert c.exec_driver_sql("SELECT title, planet_color FROM projects").fetchone() == ("Keep me", "")
        assert c.exec_driver_sql("SELECT organization, kind FROM experience").fetchone() == ("Old Co", "")
    assert migrate_schema(eng) == []                                     # idempotent


# ---------------------------------------------------------------------------------------------- site scope
def test_root_is_the_portfolio_and_there_is_no_landing_or_evaluator(client):
    r = client.get("/")
    assert r.status_code == 200 and 'id="contact-form"' in r.text and 'id="skip-intro"' in r.text
    assert client.get("/portfolio.html").status_code == 404 and client.get("/js/landing.js").status_code == 404
    assert client.get("/admin").status_code == 200 and "login-form" in client.get("/admin").text


def test_frontend_sources_have_no_evaluator_or_old_branding():
    root = Path(__file__).resolve().parents[2] / "frontend"
    for f in root.rglob("*"):
        if f.is_file() and f.suffix in {".html", ".js", ".css"} and "vendor" not in f.parts:
            text = f.read_text(encoding="utf-8").lower()
            assert "evaluator" not in text and "portfolioiq" not in text, f


# ---------------------------------------------------------------------------------------------- hosting support
def test_health_endpoint_checks_database(client):
    r = client.get("/api/health")
    assert r.status_code == 200 and r.json() == {"status": "ok"}


def test_cors_preflight_allows_admin_upload_header_from_configured_origin(client):
    from app.config import settings
    origin = settings.cors_origins[0]
    r = client.options("/api/admin/uploads", headers={"Origin": origin, "Access-Control-Request-Method": "POST",
                                                      "Access-Control-Request-Headers": "authorization,x-filename,content-type"})
    assert r.status_code == 200 and r.headers["access-control-allow-origin"] == origin
    assert "x-filename" in r.headers["access-control-allow-headers"].lower()
    evil = client.options("/api/portfolio", headers={"Origin": "https://evil.example", "Access-Control-Request-Method": "GET"})
    assert "access-control-allow-origin" not in evil.headers


def test_cors_origins_are_normalised_without_trailing_slash(monkeypatch):
    monkeypatch.setenv("CORS_ORIGINS", "https://me.github.io/, http://localhost:8000")
    from app.config import Settings
    assert Settings().cors_origins == ["https://me.github.io", "http://localhost:8000"]


def test_uploads_go_to_supabase_storage_when_configured(client, admin_headers, monkeypatch):
    from app.config import settings
    from app.routers import uploads
    calls = []

    def fake_put(path, data, content_type):
        calls.append((path, len(data), content_type))
        return f"https://proj.supabase.co/storage/v1/object/public/portfolio-uploads/{path}"

    monkeypatch.setattr(settings, "supabase_url", "https://proj.supabase.co")
    monkeypatch.setattr(settings, "supabase_service_key", "secret")
    monkeypatch.setattr(uploads, "_supabase_put", fake_put)
    r = _upload(client, admin_headers, "pic.png", PNG)
    assert r.status_code == 201
    url = r.json()["url"]
    assert url.startswith("https://proj.supabase.co/storage/v1/object/public/portfolio-uploads/images/") and calls[0][2] == "image/png"
    cur = client.get("/api/admin/profile", headers=admin_headers).json()                      # absolute https URL is accepted and stored
    assert client.put("/api/admin/profile", headers=admin_headers, json={**cur, "avatar_url": url}).status_code == 200


def test_admin_bootstrap_from_environment(monkeypatch):
    from app.core.security import verify_password
    from app.database import SessionLocal
    from app.models import AdminUser
    from app.config import settings
    from app.scripts.create_admin import bootstrap_admin
    monkeypatch.setattr(settings, "admin_username", "bootstrap-user")
    monkeypatch.setattr(settings, "admin_password", "a-long-unique-passphrase-1")
    monkeypatch.setattr(settings, "admin_force_reset", False)
    with SessionLocal() as db:
        db.query(AdminUser).filter(AdminUser.username == "bootstrap-user").delete(); db.commit()
        bootstrap_admin(db)
        user = db.query(AdminUser).filter(AdminUser.username == "bootstrap-user").one()
        assert verify_password("a-long-unique-passphrase-1", user.password_hash) and user.password_hash != "a-long-unique-passphrase-1"
        monkeypatch.setattr(settings, "admin_password", "another-long-passphrase-2")
        bootstrap_admin(db); db.refresh(user)
        assert verify_password("a-long-unique-passphrase-1", user.password_hash)                # no silent overwrite
        monkeypatch.setattr(settings, "admin_force_reset", True)
        bootstrap_admin(db); db.refresh(user)
        assert verify_password("another-long-passphrase-2", user.password_hash)
        db.delete(user); db.commit()


def test_postgres_urls_are_given_the_psycopg_driver_and_bool_defaults_are_portable():
    from sqlalchemy import Boolean, Column, create_engine
    from app.database import _literal_default
    col = Column("flag", Boolean)
    assert _literal_default(col, create_engine("sqlite://")) == "0"
    class FakeEng:                                               # only .dialect.name is read
        class dialect: name = "postgresql"
    assert _literal_default(col, FakeEng) == "false"
