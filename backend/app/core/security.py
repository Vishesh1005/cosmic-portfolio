"""Password hashing, JWT tokens, the admin dependency and a small in-memory rate limiter."""
from __future__ import annotations

import threading
import time
from collections import defaultdict, deque
from datetime import datetime, timedelta, timezone

import bcrypt
import jwt
from fastapi import Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.orm import Session

from ..config import settings
from ..database import get_db
from ..models import AdminUser

ALGORITHM = "HS256"
_bearer = HTTPBearer(auto_error=False)

# A real bcrypt hash of a random string: verified against when the username does not exist so that
# "unknown user" and "wrong password" take about the same time.
_DUMMY_HASH = bcrypt.hashpw(b"not-a-real-password", bcrypt.gensalt(rounds=12))


def hash_password(password: str) -> str:
    return bcrypt.hashpw(password.encode("utf-8")[:72], bcrypt.gensalt(rounds=12)).decode()


def verify_password(password: str, hashed: str | None) -> bool:
    target = hashed.encode() if hashed else _DUMMY_HASH
    ok = bcrypt.checkpw(password.encode("utf-8")[:72], target)
    return bool(ok and hashed)


def create_token(username: str) -> tuple[str, int]:
    ttl = settings.token_ttl_minutes
    now = datetime.now(timezone.utc)
    payload = {"sub": username, "iat": now, "exp": now + timedelta(minutes=ttl), "scope": "admin"}
    return jwt.encode(payload, settings.secret_key, algorithm=ALGORITHM), ttl * 60


def require_admin(creds: HTTPAuthorizationCredentials | None = Depends(_bearer),
                  db: Session = Depends(get_db)) -> AdminUser:
    """Dependency attached to EVERY admin route (the router itself is protected, not just the page)."""
    unauthorized = HTTPException(status.HTTP_401_UNAUTHORIZED, "Authentication required",
                                 headers={"WWW-Authenticate": "Bearer"})
    if creds is None:
        raise unauthorized
    try:
        data = jwt.decode(creds.credentials, settings.secret_key, algorithms=[ALGORITHM])
    except jwt.PyJWTError:
        raise unauthorized
    if data.get("scope") != "admin":
        raise unauthorized
    user = db.query(AdminUser).filter(AdminUser.username == data.get("sub")).first()
    if not user:
        raise unauthorized
    return user


# ---------------------------------------------------------------------------------------------
# Rate limiting (sliding window, in memory, keyed by client address; the address is never stored
# on disk). Good enough for one process; use a shared store if you run several workers.
# ---------------------------------------------------------------------------------------------
class RateLimiter:
    def __init__(self) -> None:
        self._hits: dict[str, deque] = defaultdict(deque)
        self._lock = threading.Lock()

    def check(self, key: str, limit: int, window_s: int) -> int | None:
        """Return None if allowed, otherwise the seconds to wait."""
        now = time.monotonic()
        with self._lock:
            q = self._hits[key]
            while q and now - q[0] > window_s:
                q.popleft()
            if len(q) >= limit:
                return max(1, int(window_s - (now - q[0])))
            q.append(now)
            if len(self._hits) > 5000:           # crude memory guard
                for k in [k for k, v in self._hits.items() if not v][:1000]:
                    self._hits.pop(k, None)
            return None

    def reset(self) -> None:
        with self._lock:
            self._hits.clear()


limiter = RateLimiter()


def client_ip(request: Request) -> str:
    if settings.trust_proxy_headers:
        fwd = request.headers.get("x-forwarded-for")
        if fwd:
            return fwd.split(",")[0].strip()
    return request.client.host if request.client else "unknown"


def rate_limit(name: str, limit: int, window_s: int):
    """FastAPI dependency factory: `Depends(rate_limit("contact", 5, 3600))`."""
    def _dep(request: Request) -> None:
        wait = limiter.check(f"{name}:{client_ip(request)}", limit, window_s)
        if wait is not None:
            raise HTTPException(status.HTTP_429_TOO_MANY_REQUESTS,
                                f"Too many requests. Try again in about {wait} seconds.",
                                headers={"Retry-After": str(wait)})
    return _dep
