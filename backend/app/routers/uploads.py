"""Admin-only file uploads (images and documents).

The browser sends the raw file as the request body with an `X-Filename` header (no multipart parser needed).
Safety rules: extension allow-list AND a content check (magic bytes), size limits, random server-side file
names (the original name is never used on disk), no SVG/HTML/script files ever, files live outside the code
folder and are served read-only from /uploads.
"""
from __future__ import annotations

import io
import re
import uuid
import zipfile
from pathlib import Path

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.concurrency import run_in_threadpool

from .. import models as m
from ..config import settings
from ..core.security import require_admin
from ..database import SessionLocal
from ..services import portfolio_service as ps

router = APIRouter(prefix="/api/admin/uploads", tags=["admin uploads"], dependencies=[Depends(require_admin)])

IMAGE_TYPES = {"png", "jpg", "jpeg", "webp", "gif"}
DOCUMENT_TYPES = {"pdf", "docx", "doc", "pptx", "xlsx", "txt", "md", "csv"}
OFFICE_ZIP = {"docx", "pptx", "xlsx"}


MIME = {"png": "image/png", "jpg": "image/jpeg", "jpeg": "image/jpeg", "webp": "image/webp", "gif": "image/gif", "pdf": "application/pdf",
        "doc": "application/msword", "txt": "text/plain; charset=utf-8", "md": "text/markdown; charset=utf-8", "csv": "text/csv; charset=utf-8",
        "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        "xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"}


def _supabase_headers(content_type: str | None = None) -> dict:
    key = settings.supabase_service_key
    h = {"apikey": key}
    if key.startswith("eyJ"):                       # legacy JWT-style service_role key also goes in Authorization
        h["Authorization"] = f"Bearer {key}"
    if content_type:
        h["Content-Type"] = content_type
    return h


def _supabase_put(path: str, data: bytes, content_type: str) -> str:
    """Upload to Supabase Storage (server-side, with the secret key) and return the PUBLIC url. Creates the bucket if missing."""
    base, bucket = settings.supabase_url, settings.supabase_bucket
    url = f"{base}/storage/v1/object/{bucket}/{path}"
    try:
        r = httpx.post(url, headers={**_supabase_headers(content_type), "x-upsert": "false"}, content=data, timeout=60)
        if r.status_code >= 300:        # most likely the bucket does not exist yet: create it (public) and retry once
            httpx.post(f"{base}/storage/v1/bucket", headers=_supabase_headers("application/json"),
                       json={"id": bucket, "name": bucket, "public": True}, timeout=30)
            r = httpx.post(url, headers={**_supabase_headers(content_type), "x-upsert": "false"}, content=data, timeout=60)
    except httpx.HTTPError as exc:
        raise HTTPException(502, "The storage service could not be reached.") from exc
    if r.status_code >= 300:
        raise HTTPException(502, "The storage service rejected the upload (check SUPABASE_URL, SUPABASE_SERVICE_KEY and the bucket).")
    return f"{base}/storage/v1/object/public/{bucket}/{path}"


def upload_root() -> Path:
    root = Path(settings.upload_dir)
    (root / "images").mkdir(parents=True, exist_ok=True)
    (root / "documents").mkdir(parents=True, exist_ok=True)
    return root


def _looks_valid(ext: str, data: bytes) -> bool:
    """Check that the bytes really are what the extension claims."""
    if ext == "png":
        return data.startswith(b"\x89PNG\r\n\x1a\n")
    if ext in ("jpg", "jpeg"):
        return data.startswith(b"\xff\xd8\xff")
    if ext == "gif":
        return data[:6] in (b"GIF87a", b"GIF89a")
    if ext == "webp":
        return data[:4] == b"RIFF" and data[8:12] == b"WEBP"
    if ext == "pdf":
        return data[:1024].lstrip().startswith(b"%PDF-")
    if ext == "doc":
        return data.startswith(b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1")
    if ext in OFFICE_ZIP:
        try:
            with zipfile.ZipFile(io.BytesIO(data)) as z:
                return "[Content_Types].xml" in z.namelist()
        except zipfile.BadZipFile:
            return False
    if ext in ("txt", "md", "csv"):
        if b"\x00" in data:
            return False
        try:
            data.decode("utf-8")
        except UnicodeDecodeError:
            return False
        return True
    return False


async def _read_limited(request: Request, limit: int) -> bytes:
    declared = request.headers.get("content-length")
    if declared and declared.isdigit() and int(declared) > limit:
        raise HTTPException(413, f"File is too large (limit {limit // (1024 * 1024)} MB).")
    buf = bytearray()
    async for chunk in request.stream():
        buf += chunk
        if len(buf) > limit:
            raise HTTPException(413, f"File is too large (limit {limit // (1024 * 1024)} MB).")
    return bytes(buf)


@router.post("", status_code=201, summary="Upload an image or a document")
async def upload(request: Request, kind: str = "image", user: m.AdminUser = Depends(require_admin)):
    if kind not in ("image", "document"):
        raise HTTPException(422, "kind must be 'image' or 'document'")
    raw_name = request.headers.get("x-filename", "")
    original = re.sub(r"[^\w.\- ]", "_", raw_name.split("/")[-1].split("\\")[-1])[:120] or "upload"
    ext = original.rsplit(".", 1)[-1].lower() if "." in original else ""
    allowed = IMAGE_TYPES if kind == "image" else DOCUMENT_TYPES
    if ext not in allowed:
        raise HTTPException(422, f"File type .{ext or '?'} is not allowed. Allowed: " + ", ".join(sorted(allowed)))
    limit = (settings.max_image_mb if kind == "image" else settings.max_document_mb) * 1024 * 1024
    data = await _read_limited(request, limit)
    if not data:
        raise HTTPException(422, "The file is empty.")
    if not _looks_valid(ext, data):
        raise HTTPException(422, f"The file content does not look like a real .{ext} file.")
    sub = "images" if kind == "image" else "documents"
    stored = f"{uuid.uuid4().hex}.{'jpg' if ext == 'jpeg' else ext}"
    if settings.supabase_enabled:        # persistent storage (Render's disk is ephemeral)
        public_url = await run_in_threadpool(_supabase_put, f"{sub}/{stored}", data, MIME.get(ext, "application/octet-stream"))
    else:
        (upload_root() / sub / stored).write_bytes(data)
        public_url = f"/uploads/{sub}/{stored}"
    with SessionLocal() as db:
        ps.log_change(db, user.username, "uploads", "create", f"{original} ({len(data) // 1024} KB)")
        db.commit()
    return {"url": public_url, "file_type": "jpg" if ext == "jpeg" else ext,
            "size": len(data), "original_name": original}
