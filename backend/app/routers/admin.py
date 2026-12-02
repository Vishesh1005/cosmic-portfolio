"""Admin CRUD. The router-level dependency means NO route in this file works without a valid token."""

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from .. import models as m
from .. import schemas as s
from ..core.security import require_admin
from ..database import get_db
from ..services import portfolio_service as ps

router = APIRouter(prefix="/api/admin", tags=["admin"], dependencies=[Depends(require_admin)])


def _actor(user: m.AdminUser) -> str:
    return user.username


@router.get("/dashboard")
def dashboard(db: Session = Depends(get_db)):
    def count(model, *where):
        return db.scalar(select(func.count()).select_from(model).where(*where)) or 0
    recent = db.scalars(select(m.ChangeLog).order_by(m.ChangeLog.created_at.desc(), m.ChangeLog.id.desc()).limit(10))
    return {
        "projects": {"total": count(m.Project), "published": count(m.Project, m.Project.published.is_(True)),
                     "featured": count(m.Project, m.Project.featured.is_(True))},
        "skills": count(m.Skill), "education": count(m.Education), "experience": count(m.Experience),
        "research": count(m.Research), "links": count(m.SocialLink), "reports": count(m.Report),
        "unread_messages": count(m.ContactMessage, m.ContactMessage.is_read.is_(False)),
        "recent_changes": [{"actor": c.actor, "entity": c.entity, "action": c.action, "detail": c.detail,
                            "at": c.created_at.isoformat()} for c in recent],
    }


# ---- profile (single row) ----------------------------------------------------------------------
@router.get("/profile", response_model=s.ProfileOut)
def read_profile(db: Session = Depends(get_db)):
    return ps.get_profile(db)


@router.put("/profile", response_model=s.ProfileOut)
def update_profile(body: s.ProfileIn, db: Session = Depends(get_db), user: m.AdminUser = Depends(require_admin)):
    prof = ps.get_profile(db)
    for k, v in body.model_dump().items():
        setattr(prof, k, v)
    ps.log_change(db, _actor(user), "profile", "update", body.name)
    db.commit()
    return prof


# ---- contact messages (private) ----------------------------------------------------------------
@router.get("/messages", response_model=list[s.ContactOut])
def list_messages(db: Session = Depends(get_db)):
    return list(db.scalars(select(m.ContactMessage).order_by(m.ContactMessage.created_at.desc()).limit(500)))


@router.patch("/messages/{mid}/read", response_model=s.ContactOut)
def mark_read(mid: int, read: bool = True, db: Session = Depends(get_db)):
    row = db.get(m.ContactMessage, mid)
    if not row:
        raise HTTPException(404, "Message not found")
    row.is_read = read
    db.commit()
    return row


@router.delete("/messages/{mid}", status_code=204)
def delete_message(mid: int, db: Session = Depends(get_db)):
    row = db.get(m.ContactMessage, mid)
    if not row:
        raise HTTPException(404, "Message not found")
    db.delete(row)
    db.commit()


# ---- generic CRUD for the list-type content ------------------------------------------------------
def _register(name, Model, In, Out):
    @router.get(f"/{name}", response_model=list[Out], name=f"admin_list_{name}")
    def list_all(db: Session = Depends(get_db)):
        return list(db.scalars(select(Model).order_by(Model.sort_order, Model.id)))

    @router.post(f"/{name}", response_model=Out, status_code=201, name=f"admin_create_{name}")
    def create(body: In, db: Session = Depends(get_db), user: m.AdminUser = Depends(require_admin)):  # type: ignore[valid-type]
        row = Model(**body.model_dump())
        db.add(row)
        try:
            db.flush()
        except IntegrityError:
            db.rollback()
            raise HTTPException(409, "A record with this unique value (for example the slug) already exists")
        ps.log_change(db, _actor(user), name, "create", _label(row))
        db.commit()
        return row

    @router.put(f"/{name}/{{rid}}", response_model=Out, name=f"admin_update_{name}")
    def update(rid: int, body: In, db: Session = Depends(get_db), user: m.AdminUser = Depends(require_admin)):  # type: ignore[valid-type]
        row = db.get(Model, rid)
        if not row:
            raise HTTPException(404, "Not found")
        for k, v in body.model_dump().items():
            setattr(row, k, v)
        try:
            db.flush()
        except IntegrityError:
            db.rollback()
            raise HTTPException(409, "A record with this unique value (for example the slug) already exists")
        ps.log_change(db, _actor(user), name, "update", _label(row))
        db.commit()
        return row

    @router.delete(f"/{name}/{{rid}}", status_code=204, name=f"admin_delete_{name}")
    def delete(rid: int, db: Session = Depends(get_db), user: m.AdminUser = Depends(require_admin)):
        row = db.get(Model, rid)
        if not row:
            raise HTTPException(404, "Not found")
        ps.log_change(db, _actor(user), name, "delete", _label(row))
        db.delete(row)
        db.commit()

    @router.post(f"/{name}/reorder", name=f"admin_reorder_{name}")
    def reorder(body: s.ReorderIn, db: Session = Depends(get_db), user: m.AdminUser = Depends(require_admin)):
        rows = {r.id: r for r in db.scalars(select(Model).where(Model.id.in_(body.ids)))}
        for pos, rid in enumerate(body.ids):
            if rid in rows:
                rows[rid].sort_order = pos
        ps.log_change(db, _actor(user), name, "reorder", f"{len(rows)} items")
        db.commit()
        return {"ok": True}


def _label(row) -> str:
    for attr in ("title", "name", "label", "institution", "organization"):
        if getattr(row, attr, None):
            return str(getattr(row, attr))
    return str(getattr(row, "id", ""))


for _name, (_M, _In, _Out) in ps.ENTITIES.items():
    _register(_name, _M, _In, _Out)
