"""Records real API responses for the static preview build.

Seed a fresh workspace, start the API, then: python scripts/record.py http://localhost:8000 ../frontend/public-recorded
"""
import json
import sys
import time
from datetime import datetime, timedelta
from pathlib import Path

import httpx

base, out = sys.argv[1] + "/api/v1", Path(sys.argv[2])
out.mkdir(parents=True, exist_ok=True)
http = httpx.Client(timeout=60, trust_env=False)
session = http.post(base + "/auth/demo").json()
http.headers["Authorization"] = "Bearer " + session["access_token"]


def call(method, url, **kw):
    """Waits out the API's rate limit instead of failing."""
    while (r := http.request(method, url, **kw)).status_code == 429:
        time.sleep(5)
    r.raise_for_status()
    return r.json()


def get(path):
    return call("GET", base + path)


def post(path, body=None):
    return call("POST", base + path, content=None if body is None else json.dumps(body), headers={"Content-Type": "application/json"})


def key(path, body):
    return path + "|" + json.dumps(body, separators=(",", ":"), ensure_ascii=False)


def write(name, data):
    (out / name).write_text(json.dumps(data, separators=(",", ":"), ensure_ascii=False))


def workspace():
    paths = ["/analytics/overview", "/graph", "/graph/clusters", "/analytics/threat-trends?days=120", "/analytics/threat-trends?days=210", "/activity?limit=30", "/investigations?page=1&page_size=6",
             "/investigations?page=1&page_size=12", "/analytics/risk-distribution", "/analytics/source-reliability", "/analytics/graph-statistics", "/anomalies?page=1&page_size=8", "/anomalies/model",
             "/evidence/audit?page=1&page_size=30", "/evidence/audit?page=2&page_size=30", "/incidents?page_size=50", "/incidents?page_size=100", "/assets", "/auth/users", "/system/health", "/reconstruction/event-types",
             *[f"/incidents?status={s}&page_size=100" for s in ("open", "investigating", "contained", "closed")]]
    tape = {p: get(p) for p in paths}
    tape["/intelligence/search"] = get("/intelligence/search?page_size=200&sort=-risk_score")
    tape["/evidence"] = get("/evidence?page_size=200")
    return tape


before = workspace()
lead = before["/analytics/overview"]["workspace"]["suggested"][0]
queued = post("/intelligence/analyze", {"indicator": lead})
while get(f"/investigations/{queued['id']}")["status"] in ("queued", "running"):
    time.sleep(0.1)
after = workspace()
posts = {"/intelligence/analyze": queued, "/auth/demo": session | {"access_token": "recorded-preview"}}
shared = {f"/investigations/{i['id']}": get(f"/investigations/{i['id']}") for i in after["/investigations?page=1&page_size=12"]["items"]}
for i in after["/incidents?page_size=100"]["items"]:
    shared[f"/incidents/{i['id']}"] = get(f"/incidents/{i['id']}")
    shared[f"/reconstruction?incident_id={i['id']}"] = get(f"/reconstruction?incident_id={i['id']}")
for e in after["/evidence"]["items"]:
    shared[f"/evidence/{e['code']}"] = get(f"/evidence/{e['code']}")
write("recorded.json", {"recorded_at": after["/analytics/overview"]["generated_at"], "submitted": lead, "before": before, "after": after, "shared": shared, "post": posts})

questions = ["Why was this indicator classified this way?", "Which related indicators deserve further investigation?", "What evidence supports this risk score?", "Are there conflicting intelligence sources?",
             "What patterns appear in the historical observations?", "What defensive checks should be performed?"]
indicators = after["/intelligence/search"]["items"]
domains = [i for i in indicators if i["type"] == "domain"]
for k, i in enumerate(indicators):  # file r<k>.json holds the k-th indicator of the recorded search
    n, tape, writes, shots = i["id"], {}, {}, []
    d = get(f"/intelligence/{n}")
    for p in (f"/intelligence/history/{n}", f"/intelligence/{n}/dna", f"/intelligence/{n}/prediction", f"/graph/indicator/{n}?hops=2", f"/graph/indicator/{n}?hops=4"):
        tape[p] = get(p)
    tape[f"/intelligence/{n}"] = d
    if d["latest_investigation_id"]:
        v = d["latest_investigation_id"]
        tape[f"/investigations/{v}"] = get(f"/investigations/{v}")
        for q in questions:
            writes[key(f"/investigations/{v}/ask", {"question": q})] = post(f"/investigations/{v}/ask", {"question": q})
        writes[f"/investigations/{v}/report"] = post(f"/investigations/{v}/report")
    if i["type"] == "domain":
        for o in domains:
            if o["id"] != n:
                p = f"/intelligence/dna/compare?a={n}&b={o['id']}"
                tape[p] = get(p)
        body = {"name": f"Block {i['value']}", "focus_indicator_id": n, "actions": [{"type": "block_indicator", "target_id": n}]}
        made = post("/simulation/create", body)
        writes[key("/simulation/create", body)] = made
        writes[f"/simulation/{made['id']}/run"] = post(f"/simulation/{made['id']}/run")
    h = tape[f"/intelligence/history/{n}"]
    if h["available"]:
        a, b = datetime.fromisoformat(h["first"]), datetime.fromisoformat(h["last"])
        moments = [a + (b - a) * j / 12 for j in range(13)]
        shots = [{"at": m.isoformat(), "body": call("GET", f"{base}/intelligence/{n}/snapshot", params={"at": (m + timedelta(milliseconds=1)).isoformat()})} for m in moments]
    write(f"r{k}.json", {"get": tape, "post": writes, "shots": shots})
print(f"Recorded {len(indicators)} indicators, {sum(f.stat().st_size for f in out.iterdir()) / 1e6:.1f} MB")
