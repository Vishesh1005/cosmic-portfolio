"""FastAPI application entry point.

Run locally (from the backend folder):  uvicorn app.main:app --reload
Interactive API docs:                   http://localhost:8000/docs
"""
from __future__ import annotations

import logging
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles
from starlette.exceptions import HTTPException as StarletteHTTPException

from .config import ROOT_DIR, settings
from .database import SessionLocal, init_db
from .routers import admin, auth, public, uploads
from .scripts.create_admin import bootstrap_admin
from .services import portfolio_service

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
log = logging.getLogger("portfolio")
FRONTEND_DIR = ROOT_DIR / "frontend"


@asynccontextmanager
async def lifespan(_app: FastAPI):
    init_db()
    with SessionLocal() as db:
        bootstrap_admin(db)
        if settings.seed_demo_content and portfolio_service.seed_placeholder_content(db):
            log.info("Inserted editable placeholder portfolio content.")
    yield


app = FastAPI(title="Portfolio API", version="1.0.0", lifespan=lifespan,
              description="Dynamic personal portfolio with an admin dashboard (CIA 1).")

@app.get("/api/health", tags=["meta"], summary="Liveness + database check (used by Render and uptime pingers)")
def health():
    from sqlalchemy import text
    with SessionLocal() as db:
        db.execute(text("SELECT 1"))
    return {"status": "ok"}


app.add_middleware(CORSMiddleware, allow_origins=settings.cors_origins, allow_credentials=False,
                   allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
                   allow_headers=["Authorization", "Content-Type", "X-Filename"], max_age=600)

# Three.js is loaded from the local /vendor folder when present, otherwise from the pinned jsDelivr build.
_CSP = ("default-src 'self'; script-src 'self' https://cdn.jsdelivr.net; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; "
        "font-src https://fonts.gstatic.com; img-src 'self' data: blob: https:; connect-src 'self' https://cdn.jsdelivr.net " + " ".join(settings.cors_origins)
        + "; frame-ancestors 'none'; base-uri 'self'; form-action 'self'")


@app.middleware("http")
async def security_headers(request: Request, call_next):
    resp = await call_next(request)
    resp.headers.setdefault("X-Content-Type-Options", "nosniff")
    resp.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
    resp.headers.setdefault("X-Frame-Options", "DENY")
    if not request.url.path.startswith(("/docs", "/redoc", "/openapi")):
        resp.headers.setdefault("Content-Security-Policy", _CSP)
    if request.url.path.startswith("/api/admin") or request.url.path.startswith("/api/auth"):
        resp.headers["Cache-Control"] = "no-store"
    return resp


# ---- centralised error handling: uniform JSON, no stack traces ----------------------------------------
@app.exception_handler(StarletteHTTPException)
async def http_error(_req: Request, exc: StarletteHTTPException):
    return JSONResponse({"error": {"status": exc.status_code, "message": exc.detail}}, status_code=exc.status_code,
                        headers=getattr(exc, "headers", None))


@app.exception_handler(RequestValidationError)
async def validation_error(_req: Request, exc: RequestValidationError):
    fields = [{"field": ".".join(str(p) for p in e["loc"] if p != "body"), "message": e["msg"]} for e in exc.errors()]
    return JSONResponse({"error": {"status": 422, "message": "Please check the highlighted fields.", "fields": fields}},
                        status_code=422)


@app.exception_handler(Exception)
async def unhandled(_req: Request, exc: Exception):
    log.exception("Unhandled error")
    return JSONResponse({"error": {"status": 500, "message": "Internal server error"}}, status_code=500)


for r in (public.router, auth.router, admin.router, uploads.router):
    app.include_router(r)

# uploaded images / documents (written by the admin upload endpoint); mounted BEFORE "/" so it is reachable
app.mount("/uploads", StaticFiles(directory=uploads.upload_root()), name="uploads")

# ---- serve the static frontend from the same origin (simplest local run / single-host deploy) ------------
if settings.serve_frontend and FRONTEND_DIR.exists():
    def _page(name: str):
        return lambda: FileResponse(FRONTEND_DIR / name)

    app.add_api_route("/admin", _page("admin.html"), include_in_schema=False)
    app.add_api_route("/portfolio", lambda: RedirectResponse("/", status_code=301), include_in_schema=False)  # old URL
    app.mount("/", StaticFiles(directory=FRONTEND_DIR, html=True), name="frontend")
