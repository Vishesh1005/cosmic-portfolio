"""Public, unauthenticated, read-only portfolio endpoints + the contact form."""
from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import models as m
from .. import schemas as s
from ..core.security import rate_limit
from ..database import get_db
from ..services import portfolio_service as ps

router = APIRouter(prefix="/api", tags=["public portfolio"])


@router.get("/portfolio", response_model=s.PortfolioOut, summary="All published portfolio content")
def get_portfolio(db: Session = Depends(get_db)):
    return ps.portfolio_snapshot(db, published_only=True)


@router.get("/projects/{slug}", response_model=s.ProjectOut, summary="One published project (case study)")
def get_project(slug: str, db: Session = Depends(get_db)):
    row = db.scalars(select(m.Project).where(m.Project.slug == slug, m.Project.published.is_(True))).first()
    if not row:
        raise HTTPException(404, "Project not found")
    return row


@router.post("/contact", status_code=201, summary="Submit the contact form",
             dependencies=[Depends(rate_limit("contact", 5, 3600))])
def submit_contact(body: s.ContactIn, db: Session = Depends(get_db)):
    # Honeypot: bots fill the hidden field. Pretend success but store nothing.
    if body.website:
        return {"ok": True}
    db.add(m.ContactMessage(name=body.name, email=str(body.email), subject=body.subject, message=body.message))
    db.commit()
    # Email notification is NOT implemented: messages are stored in the database and read in /admin.
    return {"ok": True}
