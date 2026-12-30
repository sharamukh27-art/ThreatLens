import time
from datetime import timedelta

import httpx
import pytest

from app.core.db import SessionLocal, utcnow
from app.engines.intelligence.collector import collect
from app.engines.intelligence.normalize import InvalidIndicator, lexical_profile, parse
from app.engines.prediction.engine import forecast
from app.integrations.base import Finding, Provider, ProviderError, ProviderResult
from app.integrations.live import AbuseIPDB, PublicDNS, RegistryRDAP, VirusTotal
from app.models import EvidenceRecord, Indicator
from app.repositories.context import IntelContext
from app.security import netguard


@pytest.mark.parametrize("raw,type_,value", [
    ("Example.TEST.", "domain", "example.test"), ("evil[.]example", "domain", "evil.example"), ("hxxps://A.test:443/x?q=1#frag", "url", "https://a.test/x?q=1"),
    ("http://user:pw@a.test/", "url", "http://a.test/"), ("203.0.113.9", "ipv4", "203.0.113.9"), ("2001:DB8::1", "ipv6", "2001:db8::1"), ("A@B.test", "email", "a@b.test"),
    ("D41D8CD98F00B204E9800998ECF8427E", "hash", "d41d8cd98f00b204e9800998ecf8427e"), ("cert:" + "a" * 64, "certificate", "cert:" + "a" * 64), ("bücher.example", "domain", "xn--bcher-kva.example")])
def test_parse(raw, type_, value):
    p = parse(raw)
    assert (p.type, p.value) == (type_, value)


@pytest.mark.parametrize("raw", ["", "   ", "localhost", "127.0.0.1", "0.0.0.0", "javascript:alert(1)", "file:///etc/passwd", "two words.test", "a" * 3000, "999.1.1.1", "-bad.test", "http://", "http://x.test:99999/"])
def test_parse_rejects(raw):
    with pytest.raises(InvalidIndicator):
        parse(raw)


def test_impersonation():
    assert lexical_profile("secure-emberpay-login.test", ["emberpay"])["impersonation"]
    assert lexical_profile("ember9ay.test", ["emberpay"])["impersonation"]["method"] == "one character away"
    assert lexical_profile("3mberpay.test", ["emberpay"])["impersonation"]["method"] == "look-alike characters"
    assert lexical_profile("emberpay.test", ["emberpay"])["impersonation"] is None


class Flaky(Provider):
    key, name, supports = "flaky", "Flaky", frozenset({"domain"})

    def __init__(self, failures, error=ProviderError):
        self.failures, self.error, self.calls, self.cache_tag = failures, error, 0, id(self)

    def lookup(self, t, v):
        self.calls += 1
        if self.calls <= self.failures:
            raise self.error("down")
        return ProviderResult(self.key, "ok", [Finding(utcnow(), "benign", "fine")])


def test_provider_retry_then_success():
    r = collect([p := Flaky(1)], "domain", "a.test")[0]
    assert r.status == "ok" and r.attempts == 2
    collect([p], "domain", "a.test")
    assert p.calls == 2, "second lookup must come from the cache"


def test_provider_failures_are_isolated():
    down, slow, broken, good = Flaky(99), Flaky(99, httpx.ReadTimeout), Flaky(99, KeyError), Flaky(0)
    assert [r.status for r in collect([down, slow, broken, good], "domain", "b.test")] == ["error", "timeout", "error", "ok"]
    assert collect([good], "hash", "x")[0].status == "unsupported"


def _mock(status, body):
    return httpx.MockTransport(lambda req: httpx.Response(status, json=body))


def test_live_adapters_parse_recorded_shapes():
    dns = PublicDNS(httpx.MockTransport(lambda q: httpx.Response(200, json={"Answer": [{"type": 1, "TTL": 60, "data": "93.184.216.34"}]} if q.url.params["type"] == "A" else {}))).lookup("domain", "example.com")
    assert dns.links[0].dst == "93.184.216.34" and dns.findings[0].attributes["dns"]["ttl"] == 60
    vt = VirusTotal(_mock(200, {"data": {"attributes": {"last_analysis_stats": {"malicious": 9, "harmless": 60}, "last_analysis_date": 1760000000}}})).lookup("domain", "x.com")
    assert vt.findings[0].classification == "malicious"
    ab = AbuseIPDB(_mock(200, {"data": {"totalReports": 3, "abuseConfidenceScore": 40, "lastReportedAt": "2026-01-01T00:00:00+00:00", "isp": "x", "countryCode": "ZZ"}})).lookup("ipv4", "1.1.1.1")
    assert ab.findings[0].classification == "suspicious"
    rd = RegistryRDAP(_mock(200, {"events": [{"eventAction": "registration", "eventDate": "2020-01-01T00:00:00Z"}], "entities": [{"roles": ["registrar"], "vcardArray": ["vcard", [["fn", {}, "text", "Reg Inc"]]]}]})).lookup("domain", "x.com")
    assert rd.findings[0].attributes["whois"]["registrar"] == "Reg Inc"
    assert RegistryRDAP().lookup("domain", "x.test").status == "unsupported"
    with pytest.raises(ProviderError):
        VirusTotal(_mock(429, {})).lookup("domain", "x.com")
    assert VirusTotal(_mock(404, {})).lookup("domain", "x.com").status == "no_record"


@pytest.mark.parametrize("url", ["http://www.virustotal.com/", "https://evil.test/", "https://169.254.169.254/latest", "https://www.virustotal.com:8443/"])
def test_ssrf_guard_blocks(url):
    with pytest.raises(netguard.BlockedRequest):
        netguard.guarded_request("GET", url, timeout=1)


def test_dns_rebinding_blocked(monkeypatch):
    monkeypatch.setattr(netguard.socket, "getaddrinfo", lambda *a, **k: [(2, 1, 6, "", ("8.8.8.8", 443)), (2, 1, 6, "", ("10.0.0.5", 443))])
    with pytest.raises(netguard.BlockedRequest):
        netguard.guarded_request("GET", "https://www.virustotal.com/", timeout=1)


def test_forecast_bounds():
    now = utcnow()
    f = forecast([{"at": now - timedelta(days=70 - 10 * n), "score": s} for n, s in enumerate((50, 60, 72, 85, 95, 99))])
    assert all(0 <= p["low"] <= p["score"] <= p["high"] <= 100 for p in f["points"])
    assert not forecast([])["available"]


def test_anomaly_metrics_are_out_of_sample(demo):
    m = demo.get("/anomalies/model")["metrics"]
    assert m["labelled"] and m["evaluated_rows"] > 200 and m["f1"] > 0.6 and m["false_positive_rate"] < 0.05
    assert demo.get("/anomalies")["items"][0]["explanation"]


def test_evidence_tampering_is_detected(demo, target):
    e = demo.get("/evidence", indicator_id=target["indicator"]["id"])["items"][0]
    assert demo.get(f"/evidence/{e['code']}")["integrity"]["valid"]
    with SessionLocal() as db:
        row = db.query(EvidenceRecord).filter_by(code=e["code"]).one()
        keep, row.payload = row.payload, {**row.payload, "reference": "edited"}
        db.commit()
        assert not demo.get(f"/evidence/{e['code']}")["integrity"]["valid"]
        row.payload = keep
        db.commit()


def test_context_speed():
    with SessionLocal() as db:
        org = db.query(Indicator).filter(Indicator.value == "emberpay-verify.test").first().org_id
        t = time.perf_counter()
        IntelContext(db, org)
        assert time.perf_counter() - t < 1
