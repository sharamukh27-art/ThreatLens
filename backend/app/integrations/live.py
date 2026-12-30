"""Adapters for public intelligence services. Off unless LIVE_PROVIDERS=true.

None of these contacts the submitted indicator: DNS goes to a public resolver, registration data to the
registry, and reputation to the vendors. Every call passes through the outbound guard.
"""
from datetime import datetime, timezone

import httpx

from app.core.config import get_settings
from app.core.db import utcnow
from app.integrations.base import Finding, Link, Provider, ProviderError, ProviderResult
from app.security.netguard import guarded_request


class HttpProvider(Provider):
    def __init__(self, transport: httpx.BaseTransport | None = None):
        self.transport = transport

    def get(self, url: str, **kw) -> httpx.Response:
        try:
            r = guarded_request("GET", url, timeout=get_settings().provider_timeout_seconds, transport=self.transport, **kw)
        except httpx.TimeoutException:
            raise
        except httpx.HTTPError as e:
            raise ProviderError(f"{type(e).__name__}") from e
        if r.status_code == 429 or r.status_code >= 500:
            raise ProviderError(f"HTTP {r.status_code}")
        return r


class PublicDNS(HttpProvider):
    key, name, reliability = "live-dns", "Public DNS (DoH)", 0.9
    description = "Current A, AAAA, NS and MX answers from a public DNS-over-HTTPS resolver."
    supports = frozenset({"domain"})

    def lookup(self, type_, value):
        now, records, links = utcnow(), {}, []
        for rtype, code in (("A", 1), ("AAAA", 28), ("NS", 2), ("MX", 15)):
            r = self.get("https://cloudflare-dns.com/dns-query", params={"name": value, "type": rtype}, headers={"accept": "application/dns-json"})
            if r.status_code != 200:
                raise ProviderError(f"HTTP {r.status_code}")
            answers = [a for a in r.json().get("Answer", []) if a.get("type") == code]
            if answers:
                records[rtype.lower()] = [a["data"].rstrip(".") for a in answers]
                records["ttl"] = min(records.get("ttl", 1 << 30), *(a.get("TTL", 0) for a in answers))
        for ip in records.get("a", []):
            links.append(Link("domain", value, "resolves_to", "ipv4", ip, now, now, 0.95))
        for ip in records.get("aaaa", []):
            links.append(Link("domain", value, "resolves_to", "ipv6", ip, now, now, 0.95))
        if not records:
            return ProviderResult(self.key, "no_record")
        return ProviderResult(self.key, "ok", [Finding(now, "unknown", f"Current DNS answers for {value}.", category="dns", attributes={"dns": records})], links)


class RegistryRDAP(HttpProvider):
    key, name, reliability = "live-rdap", "Registry RDAP", 0.95
    description = "Registration dates and registrar for .com and .net names."
    supports = frozenset({"domain"})

    def lookup(self, type_, value):
        from app.engines.intelligence.normalize import registered_domain
        reg = registered_domain(value)
        tld = reg.rsplit(".", 1)[-1]
        if tld not in ("com", "net"):
            return ProviderResult(self.key, "unsupported", message=f"RDAP lookups cover .com and .net, not .{tld}.")
        r = self.get(f"https://rdap.verisign.com/{tld}/v1/domain/{reg}")
        if r.status_code == 404:
            return ProviderResult(self.key, "no_record")
        if r.status_code != 200:
            raise ProviderError(f"HTTP {r.status_code}")
        d = r.json()
        events = {e["eventAction"]: e["eventDate"] for e in d.get("events", []) if "eventAction" in e and "eventDate" in e}
        registrar = next((v[3] for ent in d.get("entities", []) if "registrar" in ent.get("roles", [])
                          for v in (ent.get("vcardArray") or [None, []])[1] if v[0] == "fn"), None)
        return ProviderResult(self.key, "ok", [Finding(utcnow(), "unknown", f"Registration record for {reg}.", category="whois",
                              attributes={"whois": {"registrar": registrar, "created_at": events.get("registration")}})])


class VirusTotal(HttpProvider):
    key, name, reliability = "live-virustotal", "VirusTotal", 0.85
    description = "Aggregated engine verdicts. Needs VIRUSTOTAL_API_KEY."
    supports = frozenset({"domain", "ipv4", "ipv6", "hash"})
    PATHS = {"domain": "domains", "ipv4": "ip_addresses", "ipv6": "ip_addresses", "hash": "files"}

    def lookup(self, type_, value):
        r = self.get(f"https://www.virustotal.com/api/v3/{self.PATHS[type_]}/{value}", headers={"x-apikey": get_settings().virustotal_api_key})
        if r.status_code == 404:
            return ProviderResult(self.key, "no_record")
        if r.status_code != 200:
            return ProviderResult(self.key, "error", message=f"VirusTotal answered HTTP {r.status_code}. Check the API key.")
        a = r.json()["data"]["attributes"]
        s = a.get("last_analysis_stats", {})
        total = sum(s.values()) or 1
        bad, sus = s.get("malicious", 0), s.get("suspicious", 0)
        verdict = "malicious" if bad >= 3 else "suspicious" if bad + sus else "benign" if s.get("harmless", 0) else "unknown"
        at = datetime.fromtimestamp(a["last_analysis_date"], timezone.utc) if a.get("last_analysis_date") else utcnow()
        return ProviderResult(self.key, "ok", [Finding(at, verdict, f"{bad} of {total} engines flagged this as malicious.",
                              round(min(100, (bad + sus / 2) / total * 250), 1), "reputation", {"engine_stats": s}, a.get("tags", [])[:10])])


class AbuseIPDB(HttpProvider):
    key, name, reliability = "live-abuseipdb", "AbuseIPDB", 0.75
    description = "Community abuse reports for IP addresses. Needs ABUSEIPDB_API_KEY."
    supports = frozenset({"ipv4", "ipv6"})

    def lookup(self, type_, value):
        r = self.get("https://api.abuseipdb.com/api/v2/check", params={"ipAddress": value, "maxAgeInDays": 90},
                     headers={"Key": get_settings().abuseipdb_api_key, "Accept": "application/json"})
        if r.status_code != 200:
            return ProviderResult(self.key, "error", message=f"AbuseIPDB answered HTTP {r.status_code}. Check the API key.")
        d = r.json()["data"]
        if not d.get("totalReports"):
            return ProviderResult(self.key, "no_record")
        score = d["abuseConfidenceScore"]
        at = datetime.fromisoformat(d["lastReportedAt"]) if d.get("lastReportedAt") else utcnow()
        verdict = "malicious" if score >= 75 else "suspicious" if score >= 20 else "unknown"
        return ProviderResult(self.key, "ok", [Finding(at, verdict, f"{d['totalReports']} abuse reports, confidence {score}%.", score, "reputation",
                              {"network": {"operator": d.get("isp"), "country": d.get("countryCode")}})])


def live_providers() -> list[Provider]:
    s = get_settings()
    out: list[Provider] = [PublicDNS(), RegistryRDAP()]
    if s.virustotal_api_key:
        out.append(VirusTotal())
    if s.abuseipdb_api_key:
        out.append(AbuseIPDB())
    return out
