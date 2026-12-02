"""Portfolio content helpers: entity registry, change log, public read model, placeholder seed data."""
from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import models as m
from .. import schemas as s

# entity name used in URLs -> (table, input schema, output schema)
ENTITIES = {
    "links": (m.SocialLink, s.LinkIn, s.LinkOut),
    "skills": (m.Skill, s.SkillIn, s.SkillOut),
    "projects": (m.Project, s.ProjectIn, s.ProjectOut),
    "education": (m.Education, s.EducationIn, s.EducationOut),
    "experience": (m.Experience, s.ExperienceIn, s.ExperienceOut),
    "research": (m.Research, s.ResearchIn, s.ResearchOut),
    "reports": (m.Report, s.ReportIn, s.ReportOut),
}


def log_change(db: Session, actor: str, entity: str, action: str, detail: str = "") -> None:
    db.add(m.ChangeLog(actor=actor, entity=entity, action=action, detail=detail[:300]))


def get_profile(db: Session) -> m.Profile:
    prof = db.scalars(select(m.Profile)).first()
    if prof is None:
        prof = m.Profile()
        db.add(prof)
        db.commit()
        db.refresh(prof)
    return prof


def _rows(db: Session, model, published_only: bool):
    q = select(model).order_by(model.sort_order, model.id)
    if published_only:
        q = q.where(model.published.is_(True))
    return list(db.scalars(q))


def portfolio_snapshot(db: Session, published_only: bool = True) -> dict:
    return {
        "profile": get_profile(db),
        "links": _rows(db, m.SocialLink, published_only),
        "skills": _rows(db, m.Skill, published_only),
        "projects": _rows(db, m.Project, published_only),
        "education": _rows(db, m.Education, published_only),
        "experience": _rows(db, m.Experience, published_only),
        "research": _rows(db, m.Research, published_only),
        "reports": _rows(db, m.Report, published_only),
    }


# ---------------------------------------------------------------------------------------------
# Placeholder content. Nothing here claims real jobs, awards or publications: every line is an
# obvious placeholder that the owner edits in /admin.
# ---------------------------------------------------------------------------------------------
def seed_placeholder_content(db: Session) -> bool:
    """Insert editable placeholder content once (only when the database has no profile yet)."""
    if db.scalars(select(m.Profile)).first() is not None:
        return False
    db.add(m.Profile(
        name="Your Name",
        headline="Aspiring software engineer",
        tagline="Placeholder text: replace this in the admin dashboard with one sentence about what you build.",
        about=("Placeholder: write two or three short paragraphs about yourself, your interests and what you "
               "are looking for (for example an internship or an entry-level engineering role). "
               "This text is stored in the database and edited from /admin, not from the source code."),
        location="Your city, country",
        email="you@example.com",
        resume_url="",
        open_to_work=True,
        interests=["Software engineering", "Machine learning", "Web development"],
    ))
    for i, (label, url) in enumerate([("GitHub", "https://github.com/"), ("LinkedIn", "https://www.linkedin.com/")]):
        db.add(m.SocialLink(label=label, url=url, sort_order=i))
    skills = {
        "Languages": ["Python", "JavaScript", "Java", "SQL"],
        "Web Development": ["HTML", "CSS", "FastAPI", "Three.js"],
        "AI/ML": ["scikit-learn", "pandas", "NumPy"],
        "Databases": ["SQLite", "PostgreSQL"],
        "Tools": ["Git", "GitHub", "VS Code"],
    }
    n = 0
    for cat, names in skills.items():
        for name in names:
            db.add(m.Skill(name=name, category=cat, sort_order=n))
            n += 1
    db.add(m.Project(
        slug="sample-project-one", title="Sample project one (placeholder)", featured=True, sort_order=0,
        summary="Placeholder card. Edit or delete it in /admin, then add your real projects.",
        problem="Describe the problem this project solves and who it is for.",
        solution="Describe your approach and why you chose it.",
        contribution="State exactly what you built yourself (for team projects especially).",
        tech=["Python", "FastAPI"], features=["Replace this with a real feature", "Add a measurable result if you have one"],
    ))
    db.add(m.Project(
        slug="sample-project-two", title="Sample project two (placeholder)", featured=False, sort_order=1,
        summary="A second placeholder so you can see how a list of projects looks.",
        tech=["HTML", "CSS", "JavaScript"],
    ))
    db.add(m.Education(institution="Your university (placeholder)", degree="Your degree", period="Year to year", sort_order=0,
                       description="Optional: relevant coursework or achievements you can verify."))
    db.add(m.Experience(organization="Add an internship or job (placeholder)", role="Your role", period="Dates", sort_order=0,
                        kind="internship", description="Delete this entry if you have no experience to list yet."))
    db.add(m.Report(doc_id="DSN-001", title="Sample report (placeholder)", file_type="pdf", sort_order=0,
                    description="Upload a PDF or DOCX for this entry in /admin > Reports, or delete it."))
    db.add(m.Research(title="No publication yet (placeholder)", status="none", sort_order=0,
                      description="Replace with a paper, thesis or research project, or unpublish this entry."))
    db.commit()
    return True
