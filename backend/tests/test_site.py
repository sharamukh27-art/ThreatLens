import importlib

from fastapi.testclient import TestClient

import app.main as main
from app.core.config import Settings


def test_one_address_serves_site_and_api(tmp_path, monkeypatch):
    (tmp_path / "assets").mkdir()
    (tmp_path / "index.html").write_text("<title>site</title>")
    (tmp_path / "assets" / "a.js").write_text("1")
    (tmp_path.parent / "secret.txt").write_text("no")
    monkeypatch.setattr(main.get_settings(), "static_dir", str(tmp_path))
    from prometheus_client import REGISTRY
    for c in (main.REQUESTS, main.LATENCY):
        REGISTRY.unregister(c)
    c = TestClient(importlib.reload(main).app)
    assert "site" in c.get("/graph?i=1").text and "default-src" in c.get("/").headers["content-security-policy"]
    assert "immutable" in c.get("/assets/a.js").headers["cache-control"]
    assert c.get("/assets/missing.js").status_code == 404 and c.get("/api/v1/nope").status_code == 404
    assert "no" != c.get("/..%2fsecret.txt").text
    assert c.get("/api/v1/system/health").json()["status"] == "ok"


def test_host_database_urls_get_a_driver():
    assert Settings(database_url="postgres://u:p@h/d").database_url == "postgresql+psycopg://u:p@h/d"
