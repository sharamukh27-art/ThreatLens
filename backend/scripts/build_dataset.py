"""Builds the synthetic demonstration dataset. Deterministic: same seed, same files.

Every name uses a reserved TLD (.test / .example) and every address a documentation range
(192.0.2.0/24, 198.51.100.0/24, 203.0.113.0/24, 2001:db8::/32), so nothing refers to a real party.
`day` values are offsets from the moment a workspace is seeded (negative = days ago).
"""
import csv
import hashlib
import json
import math
import random
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / "datasets"
rng = random.Random(20261)


def h(name): return hashlib.sha256(name.encode()).hexdigest()
def cert(name): return "cert:" + h("certificate/" + name)


SOURCES = [
    dict(key="syn-atlas", name="Atlas Passive DNS", reliability=0.86, description="Synthetic passive DNS and hosting history."),
    dict(key="syn-harbor", name="Harbor Reputation Exchange", reliability=0.78, description="Synthetic vendor reputation verdicts."),
    dict(key="syn-meridian", name="Meridian Certificate Observatory", reliability=0.90, description="Synthetic certificate transparency records."),
    dict(key="syn-quill", name="Quill Community Feed", reliability=0.45, description="Synthetic crowd-sourced feed. Noisy and often stale by design."),
]
obs, links = [], []


def o(value, type_, source, day, verdict, summary, score=None, category="", report="", tags=(), **attrs):
    obs.append(dict(value=value, type=type_, source=source, day=day, classification=verdict, score=score,
                    category=category, summary=summary, report=report, tags=list(tags), attributes=attrs))


def l(a, at, rel, b, bt, source, first, last, conf):
    links.append(dict(src=a, src_type=at, rel=rel, dst=b, dst_type=bt, source=source, first=first, last=last, confidence=conf))


def domain(name, created, registrar, ns, ips, certificate=None, cert_day=None, ttl=300, cert_kind="domain-validated", life=90):
    o(name, "domain", "syn-atlas", ips[0][1], "unknown", f"First passive DNS answer recorded for {name}.", category="dns",
      dns={"a": [i for i, *_ in ips], "ns": ns, "ttl": ttl}, whois={"registrar": registrar, "created_day": created})
    for ip, first, last in ips:
        l(name, "domain", "resolves_to", ip, "ipv6" if ":" in ip else "ipv4", "syn-atlas", first, last, 0.95)
    if certificate:
        o(name, "domain", "syn-meridian", cert_day, "unknown", f"Certificate observed on {name} ({cert_kind}, {life}-day lifetime).",
          category="certificate", certificate={"fingerprint": certificate, "kind": cert_kind, "lifetime_days": life})
        l(name, "domain", "presents_certificate", certificate, "certificate", "syn-meridian", cert_day, -0.4, 0.97)


R1, R2, R3 = "Larkspur Registrar", "Oriel Names", "Greywater Domains"
C1, C2, C3, C4 = cert("ember-1"), cert("ember-2"), cert("relay-1"), cert("benign-1")
IP_A, IP_B, IP_C = "203.0.113.41", "203.0.113.58", "203.0.113.90"
RELAY1, RELAY2, RELAY3, RELAY6 = "198.51.100.77", "198.51.100.78", "198.51.100.91", "2001:db8:51::77"
CDN, MAILIP = "192.0.2.10", "192.0.2.144"

# --- Cluster 1: credential phishing against the fictional brands EmberPay and Northbank -----------------------
domain("emberpay-verify.test", -96, R1, ["ns1.larkspur.example"], [(IP_A, -94, -22), (IP_B, -21, -3)], C1, -93, 120)
domain("account-northbank.test", -88, R1, ["ns1.larkspur.example"], [(IP_A, -86, -30)], C1, -85, 120)
domain("invoice-portal-sync.test", -70, R1, ["ns1.larkspur.example"], [(IP_B, -68, -5)], C2, -67, 120)
domain("northbank-secure-update.test", -41, R1, ["ns1.larkspur.example"], [(IP_B, -40, -2), (IP_C, -12, -1)], C2, -39, 60)
domain("payroll-emberpay.test", -27, R1, ["ns1.larkspur.example"], [(IP_C, -26, -1)], C2, -25, 60)
# The live-demo indicator. Nothing in the seeded workspace has analysed it.
domain("secure-emberpay-login.test", -9, R1, ["ns1.larkspur.example"], [(IP_C, -8, -0.5)], C1, -8, 60)

for name, days in {
    "emberpay-verify.test": [(-90, "suspicious", 55), (-78, "malicious", 82), (-24, "malicious", 91), (-4, "malicious", 90)],
    "account-northbank.test": [(-80, "suspicious", 60), (-66, "malicious", 85), (-29, "malicious", 88)],
    "invoice-portal-sync.test": [(-60, "suspicious", 48), (-34, "suspicious", 62), (-7, "malicious", 79)],
    "northbank-secure-update.test": [(-33, "suspicious", 58), (-10, "malicious", 84)],
    "payroll-emberpay.test": [(-20, "suspicious", 52), (-6, "suspicious", 66)],
    "secure-emberpay-login.test": [(-3, "suspicious", 57)],
}.items():
    for d, v, s in days:
        o(name, "domain", "syn-harbor", d, v, f"Harbor classified {name} as {v} (score {s}).", s, "phishing",
          "HRB-2217" if name in ("emberpay-verify.test", "account-northbank.test") else "", ["credential-phishing"])
o("emberpay-verify.test", "domain", "syn-quill", -75, "malicious", "Community report: fake EmberPay sign-in form.", 80, "phishing", "QF-0912", ["phishing"])
o("account-northbank.test", "domain", "syn-quill", -62, "malicious", "Community report: Northbank look-alike.", 75, "phishing", "QF-0912", ["phishing"])
o("invoice-portal-sync.test", "domain", "syn-quill", -50, "benign", "Community report: looks like a real invoicing portal.", 10, "unrated", "QF-1044")
o("northbank-secure-update.test", "domain", "syn-quill", -9, "malicious", "Community report: asks for card PIN.", 88, "phishing", "QF-1190", ["phishing"])
o("payroll-emberpay.test", "domain", "syn-quill", -5, "malicious", "Community report: payroll-themed lure.", 70, "phishing", "QF-1190", ["phishing"])
o("secure-emberpay-login.test", "domain", "syn-quill", -7, "benign", "Community report: page returned a holding notice.", 8, "unrated", "QF-1201")

for ip, seq in {IP_A: [(-84, "unknown", None), (-64, "suspicious", 55), (-28, "suspicious", 58)],
                IP_B: [(-55, "unknown", None), (-31, "suspicious", 50), (-8, "malicious", 76)],
                IP_C: [(-11, "suspicious", 49), (-2, "suspicious", 64)]}.items():
    for d, v, s in seq:
        o(ip, "ipv4", "syn-harbor", d, v, f"Harbor returned {v} for {ip}.", s, "hosting")
    o(ip, "ipv4", "syn-atlas", seq[0][0], "unknown", f"Hosting record for {ip}.", category="hosting",
      network={"asn": 64501, "operator": "Tern Hosting (synthetic)", "country": "ZZ"})
o(C1, "certificate", "syn-meridian", -93, "unknown", "Certificate first logged. Reused across unrelated host names.", category="certificate",
  certificate={"kind": "domain-validated", "lifetime_days": 90, "key_reuse": True})
o(C2, "certificate", "syn-meridian", -67, "unknown", "Certificate first logged.", category="certificate",
  certificate={"kind": "domain-validated", "lifetime_days": 90, "key_reuse": True})

URL1 = "http://emberpay-verify.test/session/renew"
URL2 = "http://northbank-secure-update.test/files/statement.zip"
H1, H2, H3 = h("sample/statement-loader"), h("sample/relay-agent"), h("sample/relay-agent-v2")
o(URL1, "url", "syn-harbor", -77, "malicious", "URL hosts a credential form that imitates EmberPay.", 88, "phishing", "HRB-2217", ["credential-phishing"])
o(URL2, "url", "syn-harbor", -10, "malicious", "URL serves an archive flagged as a loader.", 90, "malware-delivery", "HRB-2460", ["loader"])
l(URL1, "url", "hosted_on", "emberpay-verify.test", "domain", "syn-harbor", -77, -4, 0.99)
l(URL2, "url", "hosted_on", "northbank-secure-update.test", "domain", "syn-harbor", -10, -2, 0.99)
l(URL2, "url", "delivers", H1, "hash", "syn-harbor", -10, -2, 0.92)
o(H1, "hash", "syn-harbor", -10, "malicious", "Loader archive. Static analysis record supplied by Harbor.", 90, "loader", "HRB-2460", ["loader"], file={"kind": "zip", "size_kb": 412})
o(H1, "hash", "syn-quill", -8, "suspicious", "Community report: unknown archive.", 50, "unrated", "QF-1190")

# --- Cluster 2: command-and-control relays --------------------------------------------------------------------
domain("cdn-telemetry-edge.test", -150, R2, ["ns4.oriel.example"], [(RELAY1, -148, -1), (RELAY2, -60, -1)], C3, -147, 60, "self-signed", 3650)
domain("relay-node-03.test", -112, R2, ["ns4.oriel.example"], [(RELAY2, -110, -4), (RELAY6, -45, -4)], C3, -109, 60, "self-signed", 3650)
domain("sync-metrics-api.test", -58, R2, ["ns4.oriel.example"], [(RELAY3, -57, -2)], C3, -56, 60, "self-signed", 3650)
for name, days in {"cdn-telemetry-edge.test": [(-120, "suspicious", 60), (-72, "malicious", 88), (-15, "malicious", 94)],
                   "relay-node-03.test": [(-90, "suspicious", 57), (-40, "malicious", 86)],
                   "sync-metrics-api.test": [(-35, "suspicious", 55), (-12, "malicious", 81)]}.items():
    for d, v, s in days:
        o(name, "domain", "syn-harbor", d, v, f"Harbor classified {name} as {v} (score {s}).", s, "c2", "HRB-1980", ["command-and-control"])
o("cdn-telemetry-edge.test", "domain", "syn-quill", -70, "malicious", "Community report: periodic beacon destination.", 90, "c2", "QF-0850", ["c2"])
o("relay-node-03.test", "domain", "syn-quill", -38, "malicious", "Community report: beacon destination.", 78, "c2", "QF-0850", ["c2"])
for ip, seq in {RELAY1: [(-118, "suspicious", 58), (-71, "malicious", 90), (-14, "malicious", 92)], RELAY2: [(-58, "suspicious", 61), (-16, "malicious", 84)],
                RELAY3: [(-34, "suspicious", 54)], RELAY6: [(-44, "suspicious", 50)]}.items():
    t = "ipv6" if ":" in ip else "ipv4"
    for d, v, s in seq:
        o(ip, t, "syn-harbor", d, v, f"Harbor returned {v} for {ip}.", s, "c2")
    o(ip, t, "syn-atlas", seq[0][0], "unknown", f"Hosting record for {ip}.", category="hosting", network={"asn": 64510, "operator": "Fathom Transit (synthetic)", "country": "ZZ"})
o(RELAY1, "ipv4", "syn-quill", -40, "benign", "Community report: shared hosting, no abuse seen.", 12, "unrated", "QF-1002")
o(C3, "certificate", "syn-meridian", -147, "suspicious", "Self-signed, 10-year certificate reused by several hosts.", 60, "certificate", certificate={"kind": "self-signed", "lifetime_days": 3650, "key_reuse": True})
for hs, d in ((H2, -72), (H3, -12)):
    o(hs, "hash", "syn-harbor", d, "malicious", "Relay agent sample.", 93, "backdoor", "HRB-1980", ["backdoor"], file={"kind": "elf", "size_kb": 1180})
l(H2, "hash", "communicates_with", "cdn-telemetry-edge.test", "domain", "syn-harbor", -72, -15, 0.93)
l(H3, "hash", "communicates_with", "sync-metrics-api.test", "domain", "syn-harbor", -12, -2, 0.9)
# The bridge: the loader delivered by the phishing cluster talks to the relay cluster.
l(H1, "hash", "communicates_with", "cdn-telemetry-edge.test", "domain", "syn-harbor", -9, -2, 0.84)

# --- Cluster 3: bulk mail ------------------------------------------------------------------------------------
domain("promo-blast-mail.test", -210, R3, ["ns1.greywater.example"], [(MAILIP, -205, -1)], None, None, 3600)
domain("deal-courier-news.test", -160, R3, ["ns1.greywater.example"], [(MAILIP, -158, -2)], None, None, 3600)
for name, d, v, s in (("promo-blast-mail.test", -100, "suspicious", 38), ("promo-blast-mail.test", -18, "suspicious", 41), ("deal-courier-news.test", -50, "suspicious", 35)):
    o(name, "domain", "syn-harbor", d, v, "Bulk unsolicited mail source.", s, "spam", "", ["bulk-mail"])
o("promo-blast-mail.test", "domain", "syn-quill", -16, "benign", "Community report: a newsletter I signed up for.", 15, "unrated", "QF-1150")
o("offers@promo-blast-mail.test", "email", "syn-harbor", -18, "suspicious", "Sender address used in bulk mail.", 40, "spam", "", ["bulk-mail"])
l("offers@promo-blast-mail.test", "email", "sent_from", "promo-blast-mail.test", "domain", "syn-harbor", -100, -16, 0.95)
o(MAILIP, "ipv4", "syn-harbor", -17, "suspicious", "Shared bulk-mail relay.", 36, "spam")

# --- Benign controls -----------------------------------------------------------------------------------------
domain("status.example", -2400, R2, ["ns1.oriel.example"], [(CDN, -900, -0.2)], C4, -60, 3600, "organisation-validated", 365)
domain("docs.example", -2100, R2, ["ns1.oriel.example"], [(CDN, -880, -0.2)], C4, -60, 3600, "organisation-validated", 365)
for name in ("status.example", "docs.example"):
    for d in (-140, -45, -3):
        o(name, "domain", "syn-harbor", d, "benign", f"Harbor returned a clean verdict for {name}.", 3, "clean")
    o(name, "domain", "syn-quill", -20, "benign", "Community report: legitimate.", 2, "clean")
o(CDN, "ipv4", "syn-harbor", -5, "benign", "Shared content network edge.", 4, "clean")
o(CDN, "ipv4", "syn-atlas", -900, "unknown", "Hosting record.", category="hosting", network={"asn": 64496, "operator": "Halyard CDN (synthetic)", "country": "ZZ"})

ASSETS = [("Finance workstation FIN-07", "workstation", 4), ("Payroll server PAY-01", "server", 5), ("Mail gateway MX-02", "gateway", 4),
          ("Identity provider IDP-01", "identity", 5), ("Build runner CI-11", "server", 3), ("Analyst laptop SEC-03", "workstation", 2),
          ("Customer portal WEB-04", "server", 5), ("Reception kiosk LOB-01", "workstation", 1)]


def e(day, type_, title, sev, ind, asset, incident, status="observed", **attrs):
    return dict(day=day, type=type_, title=title, severity=sev, indicator=ind, asset=asset, incident=incident, status=status, attributes=attrs)


EVENTS = [
    e(-79.40, "phishing_email", "Lure mail delivered to finance mailbox", 3, "emberpay-verify.test", 2, 1, recipients=6),
    e(-79.32, "link_click", "User opened the EmberPay link", 3, URL1, 0, 1),
    e(-79.31, "credential_submit", "Form post to the look-alike page", 4, "emberpay-verify.test", 0, 1),
    e(-79.05, "unusual_login", "Sign-in from an address never seen before", 4, IP_A, 3, 1),
    e(-78.90, "mfa_change", "New MFA device enrolled minutes after sign-in", 4, None, 3, 1),
    e(-78.10, "mail_rule", "Mailbox forwarding rule created", 3, None, 2, 1, status="unconfirmed"),
    e(-77.60, "containment", "Session revoked and credentials reset", 1, None, 3, 1),
    e(-9.60, "phishing_email", "Statement-themed mail delivered to payroll", 3, "northbank-secure-update.test", 2, 2, recipients=2),
    e(-9.52, "file_download", "Archive downloaded from the linked page", 4, URL2, 1, 2),
    e(-9.50, "malware_detected", "Endpoint agent flagged the archive as a loader", 4, H1, 1, 2),
    e(-9.20, "c2_beacon", "Periodic outbound connection every 300 s", 5, "cdn-telemetry-edge.test", 1, 2, interval_s=300),
    e(-8.70, "c2_beacon", "Same destination contacted from the build runner", 5, RELAY1, 4, 2, interval_s=300),
    e(-8.10, "data_transfer", "Outbound transfer above baseline", 4, RELAY2, 1, 2, status="unconfirmed", megabytes=184),
    e(-17.50, "phishing_email", "Bulk mail wave to shared inboxes", 1, "promo-blast-mail.test", 2, 3, recipients=310),
    e(-16.20, "phishing_email", "Second bulk mail wave", 1, "offers@promo-blast-mail.test", 2, 3, recipients=280),
    e(-6.30, "link_click", "Payroll link opened from finance workstation", 2, "payroll-emberpay.test", 0, None),
    e(-1.40, "link_click", "Sign-in link opened from the customer portal team", 2, "secure-emberpay-login.test", 6, None),
]
INCIDENTS = [
    dict(ref=1, title="EmberPay credential phishing", severity="high", status="closed", opened=-79.0, closed=-74.0,
         description="Finance user submitted credentials to a look-alike EmberPay page.", indicators=["emberpay-verify.test", "account-northbank.test", URL1, IP_A]),
    dict(ref=2, title="Loader on payroll server with outbound relay traffic", severity="critical", status="investigating", opened=-9.4, closed=None,
         description="Statement-themed lure delivered a loader. Two assets contacted known relay infrastructure.", indicators=["northbank-secure-update.test", URL2, H1, "cdn-telemetry-edge.test", RELAY1]),
    dict(ref=3, title="Bulk mail waves to shared inboxes", severity="low", status="open", opened=-17.0, closed=None,
         description="Unsolicited bulk mail. No credential or malware component seen.", indicators=["promo-blast-mail.test", "offers@promo-blast-mail.test"]),
]
ANALYSED = ["emberpay-verify.test", "account-northbank.test", "invoice-portal-sync.test", "northbank-secure-update.test", "payroll-emberpay.test",
            "cdn-telemetry-edge.test", "relay-node-03.test", "sync-metrics-api.test", "promo-blast-mail.test", "status.example", "docs.example", RELAY1, H1, URL1]

# --- Telemetry for the anomaly engine: daily behaviour per account --------------------------------------------
SUBJECTS = [f"user-{n:02d}@org.example" for n in range(1, 15)]
FIELDS = ["subject", "day", "logins", "failed_logins", "distinct_ips", "requests", "bytes_out_mb", "off_hours_ratio", "new_device", "label"]


def telemetry():
    rows, attacks = [], {}
    kinds = ["credential_stuffing", "exfiltration", "odd_access", "subtle"]
    while len(attacks) < 26:
        attacks[(rng.choice(SUBJECTS), rng.randint(-44, 0))] = kinds[len(attacks) % 4]
    for s in SUBJECTS:
        base = dict(l=rng.uniform(3, 9), r=rng.uniform(120, 620), b=rng.uniform(8, 60), off=rng.uniform(0.02, 0.16))
        for d in range(-59, 1):
            weekend = 0.35 if d % 7 in (5, 6) else 1
            logins = max(0, round(rng.gauss(base["l"] * weekend, 1.4)))
            failed = sum(rng.random() < 0.08 for _ in range(logins + 1))
            ips = 1 + (rng.random() < 0.22) + (rng.random() < 0.05)
            req = max(0, round(rng.lognormvariate(math.log(base["r"] * weekend + 1), 0.28)))
            out = round(rng.lognormvariate(math.log(base["b"] * weekend + 1), 0.32), 1)
            off = round(min(1, max(0, rng.gauss(base["off"], 0.05))), 3)
            new = int(rng.random() < 0.02)
            kind = attacks.get((s, d), "")
            if kind == "credential_stuffing": failed += rng.randint(14, 45); ips += rng.randint(3, 9); logins += rng.randint(2, 8)
            if kind == "exfiltration": out = round(out * rng.uniform(6, 14) + 120, 1); req = round(req * rng.uniform(2, 3.5)); off = round(rng.uniform(.5, .95), 3)
            if kind == "odd_access": off = round(rng.uniform(.6, 1), 3); new = 1; ips += rng.randint(1, 3)
            if kind == "subtle": out = round(out * rng.uniform(1.5, 2.2), 1); off = round(off + .12, 3)
            rows.append([s, d, logins, failed, ips, req, out, off, new, kind])
    return rows


if __name__ == "__main__":
    OUT.mkdir(exist_ok=True)
    # Published after seeding: see app/integrations/synthetic.py
    for rec in [*obs, *links]:
        if "secure-emberpay-login.test" in (rec.get("value"), rec.get("src"), rec.get("dst")):
            rec["new"] = True
    world = dict(notice="SYNTHETIC DEMONSTRATION DATA. Reserved names and documentation address ranges only.", version="1.0",
                 sources=SOURCES, observations=obs, links=links,
                 assets=[dict(name=n, kind=k, criticality=c) for n, k, c in ASSETS], events=EVENTS, incidents=INCIDENTS, analysed=ANALYSED,
                 suggested=["secure-emberpay-login.test"], protected_brands=["emberpay", "northbank"])
    (OUT / "world.json").write_text(json.dumps(world, indent=1))
    with open(OUT / "telemetry.csv", "w", newline="") as f:
        w = csv.writer(f); w.writerow(FIELDS); w.writerows(telemetry())
    print(f"{len(obs)} observations, {len(links)} links, {len(EVENTS)} events")
