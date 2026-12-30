import json
import uuid

from fastapi import Depends, Query
from fastapi.encoders import jsonable_encoder
from fastapi.responses import JSONResponse
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.db import get_db
from app.core.errors import not_found
from app.models import Organization, User
from app.security.auth import current_user, require
from app.security.ratelimit import check

__all__ = ["get_db", "viewer", "analyst", "admin", "owned", "Page", "paginate", "reply", "org_of"]


def viewer(user: User = Depends(current_user)) -> User:
    from app.core.config import get_settings
    check(f"u:{user.id}", get_settings().rate_limit_per_minute)
    return user


analyst = require("analyst")
admin = require("admin")


def org_of(db: Session, user: User) -> Organization:
    return db.get(Organization, user.org_id)


def owned(db: Session, model, id_: uuid.UUID, user: User, name: str):
    """Fetch by id and tenant together, so another organisation's id looks the same as a missing one."""
    row = db.scalar(select(model).where(model.id == id_, model.org_id == user.org_id))
    if row is None:
        raise not_found(name)
    return row


class Page:
    def __init__(self, page: int = Query(1, ge=1, le=10_000), page_size: int = Query(25, ge=1, le=200)):
        self.page, self.size = page, page_size


def paginate(db: Session, stmt, page: Page, view) -> dict:
    total = db.scalar(select(func.count()).select_from(stmt.order_by(None).subquery()))
    rows = db.execute(stmt.offset((page.page - 1) * page.size).limit(page.size)).all()
    return {"items": [view(*r) for r in rows], "total": total, "page": page.page, "page_size": page.size, "pages": -(-total // page.size)}


def reply(data, status: int = 200) -> JSONResponse:
    return JSONResponse(json.loads(json.dumps(jsonable_encoder(data))), status)
