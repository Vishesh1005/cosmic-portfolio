"""Feature tests: every content type, messages, persistence, separation from the evaluator, static pages."""
import pytest
from sqlalchemy import inspect

SAMPLES = {
    "skills": {"name": "Rust", "category": "Languages"},
    "education": {"institution": "Test University", "degree": "MCA", "period": "2023-2026", "description": "x"},
    "experience": {"organization": "Test Co", "role": "Intern", "period": "2025", "description": "x"},
    "research": {"title": "A paper", "status": "none", "description": "x"},
    "links": {"label": "Site", "url": "https://example.org/me"},
}


@pytest.mark.parametrize("name", list(SAMPLES))
def test_crud_for_every_content_type(client, admin_headers, name):
    base = f"/api/admin/{name}"
    r = client.post(base, headers=admin_headers, json=SAMPLES[name])
    assert r.status_code == 201, r.text
    rid = r.json()["id"]
    assert any(x["id"] == rid for x in client.get(base, headers=admin_headers).json())
    key = next(iter(SAMPLES[name]))
    edited = {**SAMPLES[name], key: "Edited value"}
    r = client.put(f"{base}/{rid}", headers=admin_headers, json=edited)
    assert r.status_code == 200 and r.json()[key] == "Edited value"
    assert client.delete(f"{base}/{rid}", headers=admin_headers).status_code == 204
    assert client.delete(f"{base}/{rid}", headers=admin_headers).status_code == 404
    assert not any(x["id"] == rid for x in client.get(base, headers=admin_headers).json())


def test_public_page_shows_edits_and_hides_unpublished(client, admin_headers):
    r = client.post("/api/admin/skills", headers=admin_headers, json={"name": "HiddenSkill", "category": "T", "published": False})
    assert r.status_code == 201
    assert "HiddenSkill" not in [s["name"] for s in client.get("/api/portfolio").json()["skills"]]
    client.put(f"/api/admin/skills/{r.json()['id']}", headers=admin_headers, json={"name": "HiddenSkill", "category": "T", "published": True})
    assert "HiddenSkill" in [s["name"] for s in client.get("/api/portfolio").json()["skills"]]


def test_message_workflow_read_unread_delete(client, admin_headers):
    client.post("/api/contact", json={"name": "Pat", "email": "pat@example.org", "subject": "Hello", "message": "A message long enough."})
    msgs = client.get("/api/admin/messages", headers=admin_headers).json()
    mid = next(m["id"] for m in msgs if m["name"] == "Pat")
    assert client.patch(f"/api/admin/messages/{mid}/read?read=true", headers=admin_headers).json()["is_read"] is True
    assert client.patch(f"/api/admin/messages/{mid}/read?read=false", headers=admin_headers).json()["is_read"] is False
    assert client.get("/api/admin/dashboard", headers=admin_headers).json()["unread_messages"] >= 1
    assert client.delete(f"/api/admin/messages/{mid}", headers=admin_headers).status_code == 204
    assert client.delete(f"/api/admin/messages/{mid}", headers=admin_headers).status_code == 404


def test_login_flow_and_me(client, admin_headers):
    assert client.get("/api/auth/me", headers=admin_headers).json()["username"] == "tester"
    assert client.get("/api/auth/me").status_code == 401


def test_data_persists_in_the_database_file_across_app_restarts(admin_headers):
    """Create content, shut the whole app down, start it again on the SAME database file, and read it back."""
    from fastapi.testclient import TestClient
    from app.main import app
    from app.database import engine
    with TestClient(app) as c1:
        c1.post("/api/admin/projects", headers=admin_headers, json={"slug": "persist-me", "title": "Persistent project", "tech": ["SQL"]})
        cur = c1.get("/api/admin/profile", headers=admin_headers).json()
        c1.put("/api/admin/profile", headers=admin_headers, json={**cur, "name": "Persisted Name"})
    engine.dispose()                      # closes every connection: the next start reads from the file only
    with TestClient(app) as c2:
        pub = c2.get("/api/portfolio").json()
        assert pub["profile"]["name"] == "Persisted Name"
        assert "persist-me" in [p["slug"] for p in pub["projects"]]


def test_seed_runs_only_once(client):
    from app.database import SessionLocal
    from app.services import portfolio_service as ps
    with SessionLocal() as db:
        assert ps.seed_placeholder_content(db) is False       # profile already exists


def test_database_has_exactly_the_cia1_tables():
    from app.database import engine
    assert set(inspect(engine).get_table_names()) == {
        "profile", "social_links", "skills", "projects", "education", "experience", "research",
        "contact_messages", "admin_users", "change_log", "reports"}


def test_no_evaluator_or_ml_routes_or_modules(client):
    from app.main import app
    paths = list(app.openapi()["paths"])
    assert not any(("evaluat" in p or "audit" in p or "diagnos" in p or "health" in p) for p in paths)
    assert client.post("/api/evaluate", json={"url": "https://example.org"}).status_code in (404, 405)
    import importlib.util
    for mod in ("app.ml", "app.services.evaluation_service", "app.routers.evaluator", "app.services.screenshot"):
        try:
            found = importlib.util.find_spec(mod) is not None
        except ModuleNotFoundError:
            found = False
        assert not found, mod


def test_create_admin_script_stores_only_a_hash(monkeypatch):
    from app.scripts import create_admin
    from app.database import SessionLocal
    from app.models import AdminUser
    monkeypatch.setenv("ADMIN_USERNAME", "scripted")
    monkeypatch.setenv("ADMIN_PASSWORD", "scripted-long-passphrase")
    assert create_admin.main() == 0
    with SessionLocal() as db:
        u = db.query(AdminUser).filter_by(username="scripted").one()
        assert u.password_hash.startswith("$2") and "scripted-long" not in u.password_hash
    monkeypatch.setenv("ADMIN_PASSWORD", "short")
    assert create_admin.main() == 1


@pytest.mark.parametrize("path,needle", [("/", "contact-form"), ("/index.html", "contact-form"), ("/portfolio", "contact-form"),
                                           ("/admin", "login-form"), ("/admin.html", "login-form")])
def test_frontend_pages_are_served_without_evaluator_links(client, path, needle):
    r = client.get(path)
    assert r.status_code == 200 and needle in r.text
    assert "evaluator" not in r.text.lower()
    assert client.get("/evaluator.html").status_code == 404


@pytest.mark.parametrize("path", ["/js/api.js", "/js/admin.js", "/js/portfolio.js", "/js/cosmos.js", "/js/planets.js", "/js/widgets.js",
                                  "/css/cosmos.css", "/css/admin.css", "/assets/favicon.svg"])
def test_static_assets_exist(client, path):
    assert client.get(path).status_code == 200
