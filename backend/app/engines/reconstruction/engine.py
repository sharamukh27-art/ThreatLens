"""Builds an evidence-linked timeline. It orders and connects what was recorded; it never adds events."""
from collections import Counter
from datetime import timedelta

from app.engines.disagreement.engine import LEVEL
from app.repositories.context import IntelContext

# Event type -> MITRE ATT&CK technique. The mapping is an interpretation, so it is always labelled as inferred.
ATTACK = {
    "phishing_email": ("T1566.002", "Phishing: Spearphishing Link", "Initial Access", 0.75),
    "link_click": ("T1204.001", "User Execution: Malicious Link", "Execution", 0.8),
    "credential_submit": ("T1598.003", "Phishing for Information: Spearphishing Link", "Reconnaissance", 0.65),
    "unusual_login": ("T1078", "Valid Accounts", "Initial Access", 0.6),
    "mfa_change": ("T1098.005", "Account Manipulation: Device Registration", "Persistence", 0.7),
    "mail_rule": ("T1114.003", "Email Collection: Email Forwarding Rule", "Collection", 0.65),
    "file_download": ("T1105", "Ingress Tool Transfer", "Command and Control", 0.55),
    "malware_detected": ("T1204.002", "User Execution: Malicious File", "Execution", 0.6),
    "c2_beacon": ("T1071.001", "Application Layer Protocol: Web Protocols", "Command and Control", 0.75),
    "data_transfer": ("T1041", "Exfiltration Over C2 Channel", "Exfiltration", 0.5),
    "failed_logins": ("T1110", "Brute Force", "Credential Access", 0.6),
}
TACTIC_ORDER = ["Reconnaissance", "Initial Access", "Execution", "Persistence", "Credential Access", "Collection", "Command and Control", "Exfiltration"]
EVENT_TYPES = sorted([*ATTACK, "containment", "note"])


def _entry(kind, id_, at, type_, title, status, confidence, severity=1, indicator=None, asset=None, evidence=(), technique=None, attributes=None):
    return {"kind": kind, "id": str(id_), "at": at, "type": type_, "title": title, "label": status.upper(), "confidence": round(confidence, 2), "severity": severity,
            "indicator": indicator, "asset": asset, "evidence": list(evidence), "technique": technique, "attributes": attributes or {}}


def reconstruct(ctx: IntelContext, indicator_ids: set, incident_id=None) -> dict:
    def ref(i):
        return {"id": str(i), "type": ctx.indicators[i].type, "value": ctx.indicators[i].value} if i in ctx.indicators else None

    events = [e for e in ctx.events if (incident_id and e.incident_id == incident_id) or (e.indicator_id in indicator_ids and (not incident_id or e.incident_id is None))]
    timeline = []
    for e in events:
        t = ATTACK.get(e.type)
        timeline.append(_entry("event", e.id, e.occurred_at, e.type, e.title, e.status, 0.95 if e.status == "observed" else 0.45, e.severity, ref(e.indicator_id),
                               ctx.assets[e.asset_id].name if e.asset_id in ctx.assets else None, ctx.codes([e.evidence_id] if e.evidence_id else []),
                               {"id": t[0], "name": t[1], "tactic": t[2], "confidence": t[3], "label": "INFERRED"} if t else None, e.attributes))
    for i in indicator_ids:
        last = {}
        for o in ctx.observations.get(i, []):
            if o.classification in LEVEL and last.get(o.source_id) != o.classification:  # verdict changes only
                last[o.source_id] = o.classification
                s = ctx.sources[o.source_id]
                timeline.append(_entry("intelligence", o.id, o.observed_at, "verdict", f"{s.name} rated {ctx.indicators[i].value[:60]} {o.classification}", "observed",
                                       s.reliability, {"benign": 1, "suspicious": 2, "malicious": 3}[o.classification], ref(i), None, ctx.codes([o.evidence_id])))
    timeline.sort(key=lambda x: (x["at"], x["id"]))

    direct = {frozenset((r.source_indicator_id, r.target_indicator_id)): r for r in ctx.relationships}
    links = []
    for n, a in enumerate(events):
        for b in events[n + 1:]:
            gap = b.occurred_at - a.occurred_at
            hours = gap.total_seconds() / 3600
            if gap > timedelta(days=4):
                break
            if a.indicator_id and a.indicator_id == b.indicator_id:
                links.append((a, b, "CORRELATED", 0.85, f"Both involve {ctx.indicators[a.indicator_id].value}."))
            elif a.asset_id and a.asset_id == b.asset_id and hours <= 24:
                links.append((a, b, "CORRELATED", 0.7, f"Same asset, {hours:.1f} hours apart."))
            elif a.indicator_id and b.indicator_id and (r := direct.get(frozenset((a.indicator_id, b.indicator_id)))):
                links.append((a, b, "CORRELATED" if r.status == "observed" else "INFERRED", 0.75 * r.confidence, f"Their indicators are linked: {r.type.replace('_', ' ')}."))
            elif a.incident_id and a.incident_id == b.incident_id and hours <= 12 and not any(x[1] is b for x in links):
                links.append((a, b, "INFERRED", 0.4, f"Close in time ({hours:.1f} hours) within the same incident."))
    tactics = Counter(t["technique"]["tactic"] for t in timeline if t["technique"])
    seen = [t for t in TACTIC_ORDER if tactics[t]]
    span = TACTIC_ORDER[TACTIC_ORDER.index(seen[0]):TACTIC_ORDER.index(seen[-1]) + 1] if seen else []
    narrative = [{"text": f"{e['at']:%d %b %Y, %H:%M} UTC. {e['title']}" + (f" on {e['asset']}" if e["asset"] else "") + ".", "label": e["label"], "evidence": e["evidence"]}
                 for e in timeline if e["kind"] == "event"]
    return {"as_of": ctx.as_of, "timeline": timeline,
            "links": [{"source": str(a.id), "target": str(b.id), "label": lab, "confidence": round(c, 2), "reason": why} for a, b, lab, c, why in links],
            "tactics": [{"tactic": t, "events": tactics[t]} for t in seen], "gaps": [t for t in span if not tactics[t]], "narrative": narrative,
            "note": "Techniques and links marked INFERRED are interpretations. Gaps list tactics with no recorded event; they are not evidence that a step took place."}
