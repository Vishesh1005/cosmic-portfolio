"""Create or reset the administrator account WITHOUT hard-coding a password anywhere.

Interactive (recommended locally):
    python -m app.scripts.create_admin

Non-interactive (deployment): set ADMIN_USERNAME and ADMIN_PASSWORD as environment variables for one run:
    $env:ADMIN_USERNAME="owner"; $env:ADMIN_PASSWORD="a-long-unique-passphrase"; python -m app.scripts.create_admin
Remove ADMIN_PASSWORD from the environment afterwards. Only a bcrypt hash is stored.
"""
from __future__ import annotations

import getpass
import os
import sys

from ..core.security import hash_password
from ..database import SessionLocal, init_db
from ..models import AdminUser

MIN_LEN = 12


def bootstrap_admin(db) -> None:
    """Hosts without a shell (Render free): create the admin from ADMIN_USERNAME / ADMIN_PASSWORD at start-up.
    An existing account is only changed when ADMIN_FORCE_RESET=true. The password is never logged."""
    import logging
    from ..config import settings
    log = logging.getLogger("portfolio")
    if not (settings.admin_username and settings.admin_password):
        return
    if len(settings.admin_password) < MIN_LEN:
        log.error("ADMIN_PASSWORD ignored: it must have at least %d characters.", MIN_LEN)
        return
    user = db.query(AdminUser).filter(AdminUser.username == settings.admin_username).first()
    if user is None:
        db.add(AdminUser(username=settings.admin_username, password_hash=hash_password(settings.admin_password)))
        db.commit()
        log.warning("Admin '%s' created from environment variables. Remove ADMIN_PASSWORD from the environment now.", settings.admin_username)
    elif settings.admin_force_reset:
        user.password_hash = hash_password(settings.admin_password)
        db.commit()
        log.warning("Admin '%s' password reset from environment variables. Remove ADMIN_PASSWORD and ADMIN_FORCE_RESET now.", settings.admin_username)


def main() -> int:
    init_db()
    username = os.environ.get("ADMIN_USERNAME") or input("Admin username: ").strip()
    password = os.environ.get("ADMIN_PASSWORD")
    if not password:
        password = getpass.getpass(f"Password (min {MIN_LEN} characters): ")
        if password != getpass.getpass("Repeat password: "):
            print("Passwords do not match.")
            return 1
    if not username or len(password) < MIN_LEN:
        print(f"Username is required and the password must have at least {MIN_LEN} characters.")
        return 1
    with SessionLocal() as db:
        user = db.query(AdminUser).filter(AdminUser.username == username).first()
        if user:
            user.password_hash = hash_password(password)
            print(f"Password updated for '{username}'.")
        else:
            db.add(AdminUser(username=username, password_hash=hash_password(password)))
            print(f"Admin '{username}' created.")
        db.commit()
    return 0


if __name__ == "__main__":
    sys.exit(main())
