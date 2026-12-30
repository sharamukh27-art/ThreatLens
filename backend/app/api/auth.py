from fastapi import APIRouter, Depends, Request, Response
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api.deps import admin, get_db, org_of, viewer
from app.core.config import get_settings
from app.core.errors import AppError
from app.engines.provenance.engine import audit
from app.models import Organization, User
from app.schemas import CreateUser, Login, Register
from app.security import auth
from app.security.ratelimit import check
from app.services.seed import demo_user

router = APIRouter(prefix="/auth", tags=["Authentication"])
COOKIE = "tl_refresh"
PATH = "/api/v1/auth"


def _limit(request: Request):
    check(f"auth:{request.client.host if request.client else 'x'}", get_settings().auth_rate_limit_per_minute)


def user_view(db: Session, u: User) -> dict:
    org = org_of(db, u)
    return {"id": str(u.id), "email": u.email, "name": u.name, "role": u.role, "organisation": {"id": str(org.id), "name": org.name, "is_demo": org.is_demo}}


def _session(db: Session, response: Response, u: User, refresh: str) -> dict:
    s = get_settings()
    db.commit()
    response.set_cookie(COOKIE, refresh, max_age=s.refresh_token_days * 86400, httponly=True, secure=s.cookie_secure, samesite="strict", path=PATH)
    return {"access_token": auth.access_token(u), "token_type": "bearer", "expires_in": s.access_token_minutes * 60, "user": user_view(db, u)}


@router.post("/register", status_code=201)
def register(body: Register, request: Request, response: Response, db: Session = Depends(get_db)):
    """Creates a new organisation with the caller as its admin."""
    _limit(request)
    org = Organization(name=body.organisation)
    db.add(org)
    db.flush()
    u = User(org_id=org.id, email=body.email, name=body.name, role="admin", password_hash=auth.hash_password(body.password))
    db.add(u)
    try:
        db.flush()
    except IntegrityError:
        db.rollback()
        raise AppError(409, "email_taken", "An account with this email already exists. Sign in instead.") from None
    audit(db, org.id, u.id, "auth.register", u.email)
    return _session(db, response, u, auth.issue_refresh(db, u))


@router.post("/login")
def login(body: Login, request: Request, response: Response, db: Session = Depends(get_db)):
    _limit(request)
    u = db.scalar(select(User).where(User.email == body.email))
    if not auth.verify_password(body.password, u.password_hash if u else None) or not u.is_active:
        raise AppError(401, "bad_credentials", "Email or password is incorrect.")
    audit(db, u.org_id, u.id, "auth.login", u.email)
    return _session(db, response, u, auth.issue_refresh(db, u))


@router.post("/demo")
def demo(request: Request, response: Response, db: Session = Depends(get_db)):
    """Opens the seeded synthetic workspace without a password. Only when DEMO_MODE is on."""
    _limit(request)
    u = demo_user(db) if get_settings().demo_mode else None
    if u is None:
        raise AppError(404, "demo_unavailable", "The demo workspace is not available. Run `python -m app.services.seed`, or create an account.")
    return _session(db, response, u, auth.issue_refresh(db, u))


@router.post("/refresh")
def refresh(request: Request, response: Response, db: Session = Depends(get_db)):
    raw = request.cookies.get(COOKIE)
    if not raw:
        raise AppError(401, "no_session", "Sign in to continue.")
    u, new = auth.rotate_refresh(db, raw)
    return _session(db, response, u, new)


@router.post("/logout", status_code=204)
def logout(request: Request, response: Response, db: Session = Depends(get_db)):
    if raw := request.cookies.get(COOKIE):
        auth.revoke_refresh(db, raw)
        db.commit()
    response.delete_cookie(COOKIE, path=PATH)


@router.get("/me")
def me(user: User = Depends(viewer), db: Session = Depends(get_db)):
    return user_view(db, user)


@router.get("/users")
def users(user: User = Depends(viewer), db: Session = Depends(get_db)):
    rows = db.scalars(select(User).where(User.org_id == user.org_id).order_by(User.name))
    return [{"id": str(u.id), "name": u.name, "email": u.email, "role": u.role} for u in rows]


@router.post("/users", status_code=201)
def add_user(body: CreateUser, user: User = Depends(admin), db: Session = Depends(get_db)):
    if org_of(db, user).is_demo:
        raise AppError(403, "demo_locked", "Accounts cannot be added to the shared demo workspace.")
    u = User(org_id=user.org_id, email=body.email, name=body.name, role=body.role, password_hash=auth.hash_password(body.password))
    db.add(u)
    try:
        db.flush()
    except IntegrityError:
        db.rollback()
        raise AppError(409, "email_taken", "An account with this email already exists.") from None
    audit(db, user.org_id, user.id, "user.create", u.email, {"role": u.role})
    db.commit()
    return {"id": str(u.id), "name": u.name, "email": u.email, "role": u.role}
