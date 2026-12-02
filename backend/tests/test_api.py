from .conftest import ADMIN_PASS, ADMIN_USER


def test_public_portfolio_is_served_from_database(client):
    r = client.get("/api/portfolio")
    assert r.status_code == 200
    body = r.json()
    assert body["projects"] and body["profile"]["name"]


def test_every_admin_route_requires_authentication(client):
    """Walk the published OpenAPI schema so a newly added admin route cannot be forgotten."""
    import re
    from app.main import app
    checked = 0
    for path, ops in app.openapi()["paths"].items():
        if not path.startswith("/api/admin"):
            continue
        for method in ops:
            url = re.sub(r"\{[^}]+\}", "1", path)
            r = client.request(method.upper(), url, json={})
            assert r.status_code == 401, f"{method.upper()} {path} -> {r.status_code}"
            checked += 1
    assert checked >= 20


def test_invalid_and_forged_tokens_rejected(client):
    import jwt
    assert client.get("/api/admin/dashboard", headers={"Authorization": "Bearer garbage"}).status_code == 401
    forged = jwt.encode({"sub": ADMIN_USER, "scope": "admin"}, "wrong-key-wrong-key-wrong-key-123456", algorithm="HS256")
    assert client.get("/api/admin/dashboard", headers={"Authorization": f"Bearer {forged}"}).status_code == 401


def test_login_wrong_password_and_rate_limit(client, admin_headers):
    assert client.post("/api/auth/login", json={"username": ADMIN_USER, "password": "nope"}).status_code == 401
    assert client.post("/api/auth/login", json={"username": "ghost", "password": "nope"}).status_code == 401
    codes = [client.post("/api/auth/login", json={"username": ADMIN_USER, "password": "bad"}).status_code for _ in range(12)]
    assert 429 in codes


def test_password_is_stored_hashed(client, admin_headers):
    from app.database import SessionLocal
    from app.models import AdminUser
    with SessionLocal() as db:
        u = db.query(AdminUser).filter_by(username=ADMIN_USER).one()
        assert u.password_hash != ADMIN_PASS and u.password_hash.startswith("$2")


def test_project_crud_visibility_and_validation(client, admin_headers):
    base = {"slug": "api-test-project", "title": "API test project", "tech": ["Python"], "published": False}
    r = client.post("/api/admin/projects", headers=admin_headers, json=base)
    assert r.status_code == 201
    pid = r.json()["id"]
    assert "api-test-project" not in [p["slug"] for p in client.get("/api/portfolio").json()["projects"]]      # draft hidden
    assert client.get("/api/projects/api-test-project").status_code == 404
    assert client.post("/api/admin/projects", headers=admin_headers, json=base).status_code == 409             # duplicate slug
    bad = client.post("/api/admin/projects", headers=admin_headers, json={**base, "slug": "Bad Slug!", "repo_url": "javascript:alert(1)"})
    assert bad.status_code == 422 and len(bad.json()["error"]["fields"]) == 2
    r = client.put(f"/api/admin/projects/{pid}", headers=admin_headers, json={**base, "published": True, "title": "Edited title"})
    assert r.status_code == 200
    pub = client.get("/api/projects/api-test-project").json()
    assert pub["title"] == "Edited title"                                          # change visible with no rebuild
    assert client.delete(f"/api/admin/projects/{pid}", headers=admin_headers).status_code == 204
    assert client.get("/api/projects/api-test-project").status_code == 404


def test_reorder_and_dashboard(client, admin_headers):
    ids = [p["id"] for p in client.get("/api/admin/projects", headers=admin_headers).json()]
    assert client.post("/api/admin/projects/reorder", headers=admin_headers, json={"ids": ids[::-1]}).status_code == 200
    assert [p["id"] for p in client.get("/api/admin/projects", headers=admin_headers).json()] == ids[::-1]
    d = client.get("/api/admin/dashboard", headers=admin_headers).json()
    assert d["projects"]["total"] >= 1 and d["recent_changes"]


def test_profile_update_and_resume_url_validation(client, admin_headers):
    cur = client.get("/api/admin/profile", headers=admin_headers).json()
    assert client.put("/api/admin/profile", headers=admin_headers, json={**cur, "resume_url": "data:text/html,x"}).status_code == 422
    ok = client.put("/api/admin/profile", headers=admin_headers, json={**cur, "resume_url": "https://example.org/cv.pdf"})
    assert ok.status_code == 200 and client.get("/api/portfolio").json()["profile"]["resume_url"].endswith("cv.pdf")


def test_contact_form_validation_storage_privacy_and_spam(client, admin_headers):
    good = {"name": "Visitor", "email": "v@example.org", "subject": "Hi", "message": "Hello, I like your work."}
    assert client.post("/api/contact", json=good).status_code == 201
    assert client.post("/api/contact", json={**good, "email": "nope"}).status_code == 422
    assert client.post("/api/contact", json={**good, "message": "short"}).status_code == 422
    before = len(client.get("/api/admin/messages", headers=admin_headers).json())
    assert client.post("/api/contact", json={**good, "website": "http://spam"}).status_code == 201       # honeypot: silently dropped
    assert len(client.get("/api/admin/messages", headers=admin_headers).json()) == before
    assert client.get("/api/contact").status_code in (404, 405)                                         # no public read
    assert client.get("/api/messages").status_code == 404
    codes = [client.post("/api/contact", json=good).status_code for _ in range(8)]
    assert 429 in codes


def test_errors_are_uniform_json_without_internals(client):
    r = client.get("/api/projects/does-not-exist")
    assert r.status_code == 404 and "error" in r.json() and "Traceback" not in r.text


def test_security_headers_present(client):
    r = client.get("/api/portfolio")
    assert r.headers["x-content-type-options"] == "nosniff" and "default-src 'self'" in r.headers["content-security-policy"]
    assert client.get("/api/admin/dashboard").headers["cache-control"] == "no-store"
