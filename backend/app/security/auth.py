import hashlib
import secrets
import uuid
from datetime import timedelta

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import Argon2Error, InvalidHashError
from fastapi import Depends, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.db import get_db, utcnow
from app.core.errors import AppError
from app.models import RefreshSession, User

_ph = PasswordHasher()
# Verified against when the account does not exist, so timing does not reveal which emails do.
_DUMMY = _ph.hash(secrets.token_hex(16))
ROLES = {"viewer": 0, "analyst": 1, "admin": 2}


def hash_password(raw: str) -> str:
    return _ph.hash(raw)


def verify_password(raw: str, hashed: str | None) -> bool:
    try:
        return _ph.verify(hashed or _DUMMY, raw) and hashed is not None
    except (Argon2Error, InvalidHashError):
        return False


def access_token(user: User) -> str:
    s = get_settings()
    now = utcnow()
    return jwt.encode(
        {"sub": str(user.id), "typ": "access", "iat": now, "exp": now + timedelta(minutes=s.access_token_minutes)},
        s.jwt_secret, algorithm="HS256")


def _sha(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def issue_refresh(db: Session, user: User) -> str:
    raw = secrets.token_urlsafe(48)
    db.add(RefreshSession(user_id=user.id, token_hash=_sha(raw),
                          expires_at=utcnow() + timedelta(days=get_settings().refresh_token_days)))
    return raw


def rotate_refresh(db: Session, raw: str) -> tuple[User, str]:
    row = db.scalar(select(RefreshSession).where(RefreshSession.token_hash == _sha(raw)))
    if row is None or row.expires_at < utcnow():
        raise AppError(401, "session_expired", "Your session has expired. Sign in again.")
    user = db.get(User, row.user_id)
    if row.revoked_at is not None:
        # A rotated token came back. Allow a short grace for parallel tabs, otherwise treat it as theft.
        if utcnow() - row.revoked_at > timedelta(seconds=20):
            for other in db.scalars(select(RefreshSession).where(
                    RefreshSession.user_id == row.user_id, RefreshSession.revoked_at.is_(None))):
                other.revoked_at = utcnow()
            db.commit()
            raise AppError(401, "session_revoked", "This session was ended for safety. Sign in again.")
    else:
        row.revoked_at = utcnow()
    if user is None or not user.is_active:
        raise AppError(401, "session_expired", "Your session has expired. Sign in again.")
    return user, issue_refresh(db, user)


def revoke_refresh(db: Session, raw: str) -> None:
    row = db.scalar(select(RefreshSession).where(RefreshSession.token_hash == _sha(raw)))
    if row and row.revoked_at is None:
        row.revoked_at = utcnow() - timedelta(minutes=1)  # logout gets no grace period


def current_user(request: Request, db: Session = Depends(get_db)) -> User:
    header = request.headers.get("authorization", "")
    if not header.lower().startswith("bearer "):
        raise AppError(401, "unauthenticated", "Sign in to continue.")
    try:
        claims = jwt.decode(header[7:], get_settings().jwt_secret, algorithms=["HS256"])
        if claims.get("typ") != "access":
            raise jwt.InvalidTokenError
        user = db.get(User, uuid.UUID(claims["sub"]))
    except (jwt.PyJWTError, KeyError, ValueError):
        raise AppError(401, "invalid_token", "Your access token is invalid or expired.") from None
    if user is None or not user.is_active:
        raise AppError(401, "invalid_token", "This account is no longer active.")
    return user


def require(role: str):
    def dep(user: User = Depends(current_user)) -> User:
        if ROLES[user.role] < ROLES[role]:
            raise AppError(403, "forbidden", f"This action needs the {role} role. You are signed in as {user.role}.")
        return user
    return dep
