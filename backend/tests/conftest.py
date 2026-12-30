import os
import tempfile

# Defaults to a throwaway SQLite file. Point TEST_DATABASE_URL at an empty Postgres database to run the same suite there.
os.environ["DATABASE_URL"] = os.environ.get("TEST_DATABASE_URL") or f"sqlite:///{tempfile.mkdtemp()}/test.db"
os.environ.update(AUTH_RATE_LIMIT_PER_MINUTE="100000", RATE_LIMIT_PER_MINUTE="100000", TASK_MODE="inline", ANTHROPIC_API_KEY="", REDIS_URL="", LIVE_PROVIDERS="false", PROVIDER_RETRIES="1")

import time  # noqa: E402

import pytest  # noqa: E402
from alembic import command  # noqa: E402
from alembic.config import Config  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.main import app  # noqa: E402
from app.services.seed import seed_demo  # noqa: E402

API = "/api/v1"
TARGET = "secure-emberpay-login.test"


class Api:
    def __init__(self, session: dict):
        self.http, self.user = TestClient(app), session["user"]
        self.http.headers["Authorization"] = f"Bearer {session['access_token']}"

    def get(self, path, expect=200, **params):
        r = self.http.get(API + path, params=params)
        assert r.status_code == expect, r.text
        return r.json() if "json" in r.headers["content-type"] else r.content

    def post(self, path, body=None, expect=200):
        r = self.http.post(API + path, json=body)
        assert r.status_code == expect, r.text
        return r.json()

    def patch(self, path, body, expect=200):
        r = self.http.patch(API + path, json=body)
        assert r.status_code == expect, r.text
        return r.json()

    def investigate(self, value):
        inv = self.post("/intelligence/analyze", {"indicator": value}, 202)
        for _ in range(300):
            inv = self.get(f"/investigations/{inv['id']}")
            if inv["status"] in ("completed", "failed"):
                return inv
            time.sleep(0.05)
        raise AssertionError("investigation did not finish")


@pytest.fixture(scope="session", autouse=True)
def database():
    command.upgrade(Config("alembic.ini"), "head")
    seed_demo()


@pytest.fixture(scope="session")
def demo(database) -> Api:
    return Api(TestClient(app).post(API + "/auth/demo").json())


@pytest.fixture(scope="session")
def outsider(database) -> Api:
    r = TestClient(app).post(API + "/auth/register", json={"email": "other@corp.example", "password": "a-long-password-1", "name": "Other", "organisation": "Other Corp"})
    assert r.status_code == 201, r.text
    return Api(r.json())


@pytest.fixture(scope="session")
def target(demo) -> dict:
    before = demo.get("/intelligence/search", q=TARGET)["items"]
    inv = demo.investigate("hxxps://" + TARGET.replace(".", "[.]")) and demo.investigate(TARGET)
    inv["previously"] = before
    return inv
