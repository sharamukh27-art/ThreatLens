from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient

from app.main import app
from app.services import copilot
from tests.conftest import API, TARGET


def ago(days):
    return (datetime.now(timezone.utc) - timedelta(days=days)).isoformat()


def test_signature_workflow(demo, target):
    assert target["status"] == "completed"
    assert [s["status"] for s in target["stages"]] == ["completed"] * 6 and all(s["duration_ms"] is not None for s in target["stages"])
    r = target["result"]
    found = {c["other"]["value"]: c for c in r["invisible_connections"]}
    assert {"emberpay-verify.test", "account-northbank.test"} <= set(found)
    assert all(c["status"] == "correlated" and c["evidence"] and c["factors"] for c in found.values())
    assert any(p["target"]["value"] == "cdn-telemetry-edge.test" for p in r["paths_to_malicious"])
    assert r["disagreement"]["status"] == "conflict"
    dims = r["risk"]["dimensions"]
    assert abs(sum(d["contribution"] for d in dims.values()) - r["risk"]["score"]) < 0.3
    assert abs(sum(d["effective_weight"] for d in dims.values()) - 1) < 0.01


def test_unknown_indicator_is_not_invented(demo):
    inv = demo.investigate("nothing-known-here.test")
    r = inv["result"]
    assert r["risk"]["category"] == "undetermined" and inv["indicator"]["risk_score"] is None
    assert r["disagreement"]["status"] == "no_verdicts" and r["risk"]["dimensions"]["reputation"]["score"] is None
    assert not r["invisible_connections"] and r["risk"]["confidence"] < 0.2 and "not that it is safe" in r["summary"]


def test_risk_is_reproducible(demo, target):
    i = target["indicator"]["id"]
    moment = ago(2)
    a, b = (demo.get(f"/intelligence/{i}/snapshot", at=moment)["risk"] for _ in range(2))
    assert a == b


def test_time_machine(demo, target):
    i = target["indicator"]["id"]
    then, now = demo.get(f"/intelligence/{i}/snapshot", at=ago(6)), demo.get(f"/intelligence/{i}/snapshot", at=ago(0))
    assert then["observation_count"] < now["observation_count"]
    assert demo.get(f"/intelligence/{i}/snapshot", 404, at=ago(300))["error"]["code"] == "no_snapshot"
    h = demo.get(f"/intelligence/history/{i}")
    assert h["available"] and h["risk"] and h["changes"] == sorted(h["changes"], key=lambda c: c["at"])


def test_graph_edges_have_provenance(demo, target):
    g = demo.get("/graph")
    ids = {n["id"] for n in g["nodes"]}
    for e in g["edges"]:
        assert e["source"] in ids and e["target"] in ids and e["origin"] and e["explanation"]
        assert e["evidence"] or e["type"] == "part_of_incident"
    assert demo.get("/graph/clusters")
    assert len(demo.get(f"/graph/neighborhood/{target['indicator']['id']}")["nodes"]) > 3
    assert demo.get(f"/graph/relationships/{target['indicator']['id']}", status="observed")


def test_dna_compare(demo):
    a, b = (next(x for x in demo.get("/intelligence/search", q=q)["items"] if x["type"] == "domain")["id"] for q in ("emberpay-verify", "account-northbank"))
    c = demo.get("/intelligence/dna/compare", a=a, b=b)
    assert 0.3 < c["similarity"] < 1 and "not evidence of common ownership" in c["caution"]
    demo.get("/intelligence/dna/compare", 422, a=a, b=a)


def test_reconstruction_labels(demo):
    inc = next(i for i in demo.get("/incidents")["items"] if i["number"] == 2)
    t = demo.get("/reconstruction", incident_id=inc["id"])
    assert [x["at"] for x in t["timeline"]] == sorted(x["at"] for x in t["timeline"])
    assert {x["label"] for x in t["timeline"]} <= {"OBSERVED", "UNCONFIRMED"} and {x["label"] for x in t["links"]} <= {"CORRELATED", "INFERRED"}
    assert all(x["technique"]["label"] == "INFERRED" for x in t["timeline"] if x["technique"])
    demo.get("/reconstruction", 422)


def test_prediction_is_labelled(demo, target):
    p = demo.get(f"/intelligence/{target['indicator']['id']}/prediction")
    assert p["label"] == "PREDICTION" and p["scenarios"] and all(0 < s["probability"] < 1 and s["supporting"] and s["assumptions"] for s in p["scenarios"])


def test_simulation_changes_nothing_real(demo):
    dom = next(x for x in demo.get("/intelligence/search", q="northbank-secure")["items"] if x["type"] == "domain")
    before = demo.get("/graph")
    s = demo.post("/simulation/create", {"name": "Block early", "focus_indicator_id": dom["id"], "actions": [{"type": "block_indicator", "target_id": dom["id"], "at": ago(12)}]}, 201)
    r = demo.post(f"/simulation/{s['id']}/run")["result"]
    assert r["label"] == "SIMULATED" and r["delta"]["modelled_exposure"] < 0 and r["delta"]["edges"] < 0 and len(r["counterfactual"]["events"]) == 2
    after = demo.get("/graph")
    assert (len(before["nodes"]), len(before["edges"])) == (len(after["nodes"]), len(after["edges"]))
    edge = next(e for e in after["edges"] if e["source"] == dom["id"])
    asset = demo.get("/assets")[0]
    s = demo.post("/simulation/create", {"name": "Mixed", "focus_indicator_id": dom["id"], "actions": [{"type": "remove_relationship", "target_id": edge["id"]}, {"type": "isolate_asset", "target_id": asset["id"]},
                                         {"type": "set_condition", "target_id": dom["id"], "value": "benign"}]}, 201)
    assert demo.post(f"/simulation/{s['id']}/run")["result"]["focus_risk"]["after"] < 80


def test_incident_lifecycle(demo, target):
    i = demo.post("/incidents", {"title": "Look-alike login", "severity": "high", "indicator_ids": [target["indicator"]["id"]]}, 201)
    d = demo.patch(f"/incidents/{i['id']}", {"status": "closed", "assignee_id": demo.user["id"]})
    assert d["closed_at"] and d["assignee"] == demo.user["name"]
    assert demo.patch(f"/incidents/{i['id']}", {"status": "investigating"})["closed_at"] is None
    assert demo.post(f"/incidents/{i['id']}/notes", {"body": "Checked mail logs."}, 201)["notes"]
    demo.post(f"/incidents/{i['id']}/events", {"occurred_at": ago(1), "type": "link_click", "title": "Second click", "indicator_id": target["indicator"]["id"]}, 201)
    demo.post(f"/incidents/{i['id']}/events", {"occurred_at": ago(-1), "type": "link_click", "title": "Future"}, 422)
    demo.patch(f"/incidents/{i['id']}", {"status": None}, 422)
    assert demo.get(f"/incidents/{i['id']}/evidence")["total"] == 1
    assert len(demo.get(f"/incidents/{i['id']}")["history"]) >= 3


def test_concurrent_writes_keep_numbers_and_audit_chain(demo):
    with ThreadPoolExecutor(6) as pool:
        nums = list(pool.map(lambda n: demo.post("/incidents", {"title": f"Parallel {n}"}, 201)["number"], range(12)))
    assert len(set(nums)) == 12
    assert demo.get("/evidence/audit")["chain"]["valid"]


def test_copilot_cites_only_real_evidence(demo, target, monkeypatch):
    for q in copilot.SUGGESTED + ["zzz unrelated"]:
        a = demo.post(f"/investigations/{target['id']}/ask", {"question": q})
        assert a["mode"] == "rules" and a["claims"]
        for ref in {r for c in a["claims"] for r in c["refs"]}:
            demo.get(f"/evidence/{ref}")

    class Fake:
        def raise_for_status(self): ...
        def json(self):
            return {"content": [{"type": "text", "text": '{"claims":[{"text":"x","basis":"verified","refs":["EV-FAKE0000"]}],"uncertainty":"u"}'}]}
    monkeypatch.setattr(copilot.get_settings(), "anthropic_api_key", "test")
    monkeypatch.setattr(copilot, "guarded_request", lambda *a, **k: Fake())
    a = demo.post(f"/investigations/{target['id']}/ask", {"question": "why?"})
    assert a["mode"] == "llm" and a["claims"][0]["refs"] == [] and a["claims"][0]["basis"] == "inference"
    monkeypatch.setattr(copilot, "guarded_request", lambda *a, **k: 1 / 0)
    a = demo.post(f"/investigations/{target['id']}/ask", {"question": "why?"})
    assert a["mode"] == "rules" and a["notice"]


def test_report(demo, target):
    r = demo.post(f"/investigations/{target['id']}/report", expect=201)
    assert len(r["content"]["sections"]) == 12
    assert demo.get(f"/investigations/reports/{r['id']}.pdf")[:5] == b"%PDF-"


def test_analytics(demo):
    o = demo.get("/analytics/overview")
    assert o["indicators"]["total"] == sum(o["indicators"]["by_classification"].values()) and o["sources"]["healthy"] == 4
    assert sum(b["events"] for b in demo.get("/analytics/threat-trends")["buckets"]) >= 17
    assert demo.get("/analytics/risk-distribution")["histogram"] and demo.get("/analytics/source-reliability") and demo.get("/analytics/graph-statistics")["by_type"]


def test_tenant_isolation(demo, outsider, target):
    i, v = target["indicator"]["id"], target["id"]
    for p in (f"/intelligence/{i}", f"/intelligence/{i}/dna", f"/intelligence/{i}/snapshot?at=2026-01-01T00:00:00Z", f"/graph/indicator/{i}", f"/risk/{i}", f"/investigations/{v}", f"/reconstruction?indicator_id={i}"):
        assert outsider.http.get(API + p).status_code == 404, p
    ev = demo.get("/evidence")["items"][0]
    outsider.get(f"/evidence/{ev['id']}", 404)
    outsider.get(f"/evidence/{ev['code']}", 404)
    outsider.post("/incidents", {"title": "steal", "indicator_ids": [i]}, 422)
    outsider.post("/simulation/create", {"focus_indicator_id": i, "actions": [{"type": "block_indicator", "target_id": i}]}, 404)
    assert outsider.get("/graph")["nodes"] == [] and outsider.get("/analytics/overview")["indicators"]["total"] == 0


def test_new_workspace_never_sees_synthetic_records(outsider):
    r = outsider.investigate(TARGET)["result"]
    assert r["providers"] == [] and r["disagreement"]["status"] == "no_verdicts"


def test_roles_and_tokens(outsider):
    outsider.post("/auth/users", {"email": "v@corp.example", "password": "a-long-password-2", "name": "V", "role": "viewer"}, 201)
    c = TestClient(app)
    s = c.post(API + "/auth/login", json={"email": "v@corp.example", "password": "a-long-password-2"}).json()
    h = {"Authorization": f"Bearer {s['access_token']}"}
    assert c.get(API + "/incidents", headers=h).status_code == 200
    assert c.post(API + "/incidents", headers=h, json={"title": "nope"}).status_code == 403
    assert c.get(API + "/incidents").status_code == 401
    assert c.get(API + "/incidents", headers={"Authorization": "Bearer x.y.z"}).status_code == 401
    assert c.post(API + "/auth/login", json={"email": "v@corp.example", "password": "wrong"}).status_code == 401
    old = c.cookies["tl_refresh"]
    assert c.post(API + "/auth/refresh").status_code == 200 and c.cookies["tl_refresh"] != old
    c.post(API + "/auth/logout")
    assert c.post(API + "/auth/refresh").status_code == 401


def test_validation_shape(demo):
    e = demo.post("/intelligence/analyze", {"indicator": "not valid!"}, 422)["error"]
    assert e["code"] == "invalid_indicator" and e["message"]
    assert demo.post("/intelligence/analyze", {}, 422)["error"]["code"] == "validation_error"
    b = demo.post("/intelligence/analyze/bulk", {"indicators": ["docs.example", "bad one"]}, 202)
    assert [x["accepted"] for x in b] == [True, False]
