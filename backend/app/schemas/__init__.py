"""Pydantic request / response schemas."""
from __future__ import annotations

import re
from datetime import datetime
from typing import Annotated, Optional

from pydantic import BaseModel, ConfigDict, EmailStr, Field, StringConstraints, field_validator

_SLUG = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")


def _safe_url(v: str) -> str:
    """Only http(s) links or site-relative paths: blocks javascript:, data: and similar schemes."""
    v = (v or "").strip()
    if not v:
        return ""
    if v.startswith("/") and not v.startswith("//"):
        return v
    if re.match(r"^https?://[^\s]+$", v, re.I):
        return v
    if re.match(r"^mailto:[^\s]+$", v, re.I):
        return v
    raise ValueError("must be an http(s) URL, a mailto: link or a site-relative path")


Url = Annotated[str, StringConstraints(max_length=500)]


class _Base(BaseModel):
    model_config = ConfigDict(from_attributes=True, str_strip_whitespace=True)


class _UrlChecked(_Base):
    @field_validator("*", mode="after")
    @classmethod
    def _urls(cls, v, info):  # noqa: ANN001
        if info.field_name and info.field_name.endswith("_url") and isinstance(v, str):
            return _safe_url(v)
        return v


# ---- profile ------------------------------------------------------------------------------------
class ProfileIn(_UrlChecked):
    name: str = Field("", max_length=120)
    headline: str = Field("", max_length=200)
    tagline: str = Field("", max_length=400)
    about: str = Field("", max_length=6000)
    location: str = Field("", max_length=120)
    email: str = Field("", max_length=200)
    resume_url: Url = ""
    avatar_url: Url = ""
    open_to_work: bool = True
    interests: list[Annotated[str, StringConstraints(max_length=60)]] = Field(default_factory=list, max_length=20)


class ProfileOut(ProfileIn):
    pass


# ---- list-type content -------------------------------------------------------------------------
class _Meta(_UrlChecked):
    sort_order: int = 0
    published: bool = True


class LinkIn(_Meta):
    label: str = Field(..., min_length=1, max_length=80)
    url: Url = Field(..., min_length=1)

    @field_validator("url")
    @classmethod
    def _u(cls, v: str) -> str:
        return _safe_url(v)


class SkillIn(_Meta):
    name: str = Field(..., min_length=1, max_length=80)
    category: str = Field("General", min_length=1, max_length=80)


class ProjectIn(_Meta):
    slug: str = Field(..., min_length=1, max_length=120)
    title: str = Field(..., min_length=1, max_length=160)
    summary: str = Field("", max_length=500)
    problem: str = Field("", max_length=4000)
    solution: str = Field("", max_length=4000)
    contribution: str = Field("", max_length=4000)
    tech: list[Annotated[str, StringConstraints(max_length=40)]] = Field(default_factory=list, max_length=30)
    features: list[Annotated[str, StringConstraints(max_length=300)]] = Field(default_factory=list, max_length=20)
    image_url: Url = ""
    repo_url: Url = ""
    demo_url: Url = ""
    featured: bool = False
    planet_color: str = Field("", max_length=20)

    @field_validator("planet_color")
    @classmethod
    def _color(cls, v: str) -> str:
        if v and not re.match(r"^#[0-9a-fA-F]{6}$", v):
            raise ValueError("must be a #rrggbb colour or empty")
        return v

    @field_validator("slug")
    @classmethod
    def _slug(cls, v: str) -> str:
        if not _SLUG.match(v):
            raise ValueError("slug may contain lowercase letters, digits and single hyphens only")
        return v


class EducationIn(_Meta):
    institution: str = Field(..., min_length=1, max_length=200)
    degree: str = Field("", max_length=200)
    period: str = Field("", max_length=80)
    description: str = Field("", max_length=3000)


class ExperienceIn(_Meta):
    organization: str = Field(..., min_length=1, max_length=200)
    role: str = Field("", max_length=200)
    period: str = Field("", max_length=80)
    description: str = Field("", max_length=3000)
    kind: str = Field("work", max_length=30)

    @field_validator("kind")
    @classmethod
    def _kind(cls, v: str) -> str:
        v = (v or "work").strip().lower()
        if v not in {"work", "internship", "academic", "other"}:
            raise ValueError("must be work, internship, academic or other")
        return v


class ResearchIn(_Meta):
    title: str = Field(..., min_length=1, max_length=300)
    venue: str = Field("", max_length=200)
    year: str = Field("", max_length=10)
    status: str = Field("in progress", max_length=40)
    url: Url = ""
    description: str = Field("", max_length=3000)

    @field_validator("url")
    @classmethod
    def _u(cls, v: str) -> str:
        return _safe_url(v)


class ReportIn(_Meta):
    doc_id: str = Field("", max_length=40)
    title: str = Field(..., min_length=1, max_length=200)
    description: str = Field("", max_length=3000)
    file_type: str = Field("", max_length=20)
    file_url: Url = ""
    file_size: int = Field(0, ge=0, le=500_000_000)

    @field_validator("file_url")
    @classmethod
    def _u(cls, v: str) -> str:
        return _safe_url(v)

    @field_validator("file_type")
    @classmethod
    def _t(cls, v: str) -> str:
        return re.sub(r"[^a-z0-9]", "", (v or "").lower())[:20]


class _WithId(BaseModel):
    id: int
    updated_at: Optional[datetime] = None


class LinkOut(LinkIn, _WithId): ...
class SkillOut(SkillIn, _WithId): ...
class ProjectOut(ProjectIn, _WithId): ...
class EducationOut(EducationIn, _WithId): ...
class ExperienceOut(ExperienceIn, _WithId): ...
class ResearchOut(ResearchIn, _WithId): ...
class ReportOut(ReportIn, _WithId): ...


class ReorderIn(BaseModel):
    ids: list[int] = Field(..., min_length=1, max_length=500)


class PortfolioOut(BaseModel):
    profile: ProfileOut
    links: list[LinkOut]
    skills: list[SkillOut]
    projects: list[ProjectOut]
    education: list[EducationOut]
    experience: list[ExperienceOut]
    research: list[ResearchOut]
    reports: list[ReportOut] = []


# ---- contact ----------------------------------------------------------------------------------
class ContactIn(BaseModel):
    name: str = Field(..., min_length=2, max_length=120)
    email: EmailStr
    subject: str = Field("", max_length=200)
    message: str = Field(..., min_length=10, max_length=4000)
    website: str = Field("", max_length=200)       # honeypot: real users never see or fill this field

    @field_validator("name", "subject", "message")
    @classmethod
    def _strip(cls, v: str) -> str:
        return v.strip()


class ContactOut(_Base):
    id: int
    name: str
    email: str
    subject: str
    message: str
    is_read: bool
    created_at: datetime


# ---- auth -------------------------------------------------------------------------------------
class LoginIn(BaseModel):
    username: str = Field(..., min_length=1, max_length=80)
    password: str = Field(..., min_length=1, max_length=200)


class TokenOut(BaseModel):
    access_token: str
    token_type: str = "bearer"
    expires_in: int
    username: str
