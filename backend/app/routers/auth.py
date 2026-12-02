"""Admin login. Tokens are short-lived JWTs sent as `Authorization: Bearer ...`."""
from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from .. import models as m
from .. import schemas as s
from ..core.security import create_token, rate_limit, require_admin, verify_password
from ..database import get_db

router = APIRouter(prefix="/api/auth", tags=["admin auth"])


@router.post("/login", response_model=s.TokenOut, dependencies=[Depends(rate_limit("login", 10, 900))])
def login(body: s.LoginIn, db: Session = Depends(get_db)):
    user = db.query(m.AdminUser).filter(m.AdminUser.username == body.username).first()
    ok = verify_password(body.password, user.password_hash if user else None)
    if not user or not ok:
        raise HTTPException(401, "Invalid username or password")
    token, ttl = create_token(user.username)
    return s.TokenOut(access_token=token, expires_in=ttl, username=user.username)


@router.get("/me")
def me(user: m.AdminUser = Depends(require_admin)):
    return {"username": user.username}
