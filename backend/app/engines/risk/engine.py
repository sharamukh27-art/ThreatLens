"""Explainable, versioned, reproducible risk model.

The score is a weighted index from 0 to 100. It is not a probability and has not been calibrated as one.
Same evidence + same `as_of` + same version = same score.
"""
from app.engines.disagreement.engine import LEVEL, analyse, freshness
from app.engines.intelligence.normalize import lexical_profile
from app.integrations.synthetic import world
from app.repositories.context import IntelContext
from datetime import datetime
from urllib.parse import urlsplit

VERSION = "risk-1.2.0"
WEIGHTS = {"reputation": 0.35, "relationship": 0.20, "infrastructure": 0.20, "behavioural": 0.15, "historical": 0.10}
CATEGORIES = [(80, "critical"), (60, "high"), (40, "elevated"), (20, "low"), (0, "minimal")]


def category(score: float) -> str:
    return next(n for t, n in CATEGORIES if score >= t)


def host_of(ind) -> str | None:
    if ind.type == "domain":
        return ind.value
    if ind.type == "email":
        return ind.value.split("@")[1]
    if ind.type == "url":
        return urlsplit(ind.value).hostname
    return None


def _factor(text, points, evidence=()):
    return {"text": text, "points": round(points, 1), "evidence": list(evidence)}


def _reputation(ctx, i):
    a = analyse(ctx, i)
    if not a["verdicts"]:
        return None, [], "No source has published a verdict."
    tw = sum(v["weight"] for v in a["verdicts"]) or 1e-9
    fs = [_factor(f"{v['source']}: {v['classification']}" + (f" ({v['score']:g})" if v["score"] is not None else ""),
                  100 * LEVEL[v["classification"]] * v["weight"] / tw, v["evidence"]) for v in a["verdicts"]]
    return sum(f["points"] for f in fs), fs, None


def _infrastructure(ctx, i, brands):
    ind, attrs, fs = ctx.indicators[i], ctx.attributes(i), []
    seen = bool(attrs)
    code = {}
    for o in ctx.observations.get(i, []):
        for k in o.attributes or {}:
            code[k] = ctx.codes([o.evidence_id])
    host = host_of(ind)
    if host and "." in host and not host.replace(".", "").isdigit():
        seen, lx = True, lexical_profile(host, brands)
        if lx["impersonation"]:
            m = lx["impersonation"]
            fs.append(_factor(f"Imitates the protected brand “{m['brand']}” ({m['method']})", 40 * m["strength"]))
        if lx["lure_words"]:
            fs.append(_factor(f"Lure wording in the name: {', '.join(lx['lure_words'])}", min(16, 8 * len(lx["lure_words"]))))
        if lx["punycode"]:
            fs.append(_factor("Internationalised name that can hide look-alike characters", 12))
        if lx["entropy"] > 3.9 and lx["length"] > 14 and not lx["hyphens"]:
            fs.append(_factor(f"Name looks machine-generated (entropy {lx['entropy']})", 14))
    created = (attrs.get("whois") or {}).get("created_at")
    if created:
        age = (ctx.as_of - datetime.fromisoformat(created.replace("Z", "+00:00"))).days
        if age < 30:
            fs.append(_factor(f"Registered {age} days ago", 24, code.get("whois", [])))
        elif age < 120:
            fs.append(_factor(f"Registered {age} days ago", 12, code.get("whois", [])))
    c = attrs.get("certificate") or {}
    if c.get("kind") == "self-signed":
        fs.append(_factor(f"Self-signed certificate valid for {c.get('lifetime_days')} days", 22, code.get("certificate", [])))
    if c.get("key_reuse"):
        fs.append(_factor("Certificate reused across unrelated hosts", 16, code.get("certificate", [])))
    ips = [r for r in ctx.adjacent.get(i, []) if r.type == "resolves_to" and r.source_indicator_id == i]
    if len(ips) >= 2:
        fs.append(_factor(f"Moved across {len(ips)} hosting addresses", min(18, 6 * len(ips)), [e for r in ips for e in ctx.codes(r.evidence_ids)][:4]))
    tenants = [r for r in ctx.adjacent.get(i, []) if r.type == "resolves_to" and r.target_indicator_id == i]
    risky = [r for r in tenants if (a := analyse(ctx, r.source_indicator_id))["assessment"] in ("malicious", "suspicious") and a["verdicts"]]
    if tenants:
        seen = True
        if risky:
            fs.append(_factor(f"Hosts {len(risky)} of {len(tenants)} known names rated suspicious or worse", 60 * len(risky) / len(tenants), [e for r in risky for e in ctx.codes(r.evidence_ids)][:4]))
    return (min(100, sum(f["points"] for f in fs)) if seen else None), fs, None if seen else "No infrastructure records collected."


def _relationship(ctx, i):
    rels, best = ctx.adjacent.get(i, []), {}
    for r in rels:
        n = ctx.other(r, i)
        a = analyse(ctx, n)
        if not a["verdicts"]:
            continue
        pull = LEVEL[a["assessment"]] * a["assessment_confidence"] * r.confidence * (0.85 if r.status != "observed" else 1) * 0.75
        if pull > best.get(n, (0,))[0]:
            best[n] = (pull, r, a["assessment"])
    if not rels:
        return None, [], "No relationships known."
    miss, fs = 1.0, []
    for n, (pull, r, verdict) in sorted(best.items(), key=lambda kv: -kv[1][0]):
        before, miss = miss, miss * (1 - pull)
        fs.append(_factor(f"{r.type.replace('_', ' ')} → {ctx.indicators[n].value[:60]} ({verdict}, {r.status})", 100 * (before - miss), ctx.codes(r.evidence_ids)[:3]))
    return 100 * (1 - miss), fs[:8], None


SEVERITY_POINTS = {1: 4, 2: 14, 3: 26, 4: 42, 5: 62}


def _behavioural(ctx, i):
    evs = [e for e in ctx.events if e.indicator_id == i]
    if not evs:
        return None, [], "Not seen in this organisation's telemetry."
    miss, fs = 1.0, []
    for e in sorted(evs, key=lambda e: -e.severity):
        p = SEVERITY_POINTS[e.severity] / 100 * (0.6 if e.status == "unconfirmed" else 1) * (0.5 + 0.5 * freshness(ctx, e.occurred_at))
        before, miss = miss, miss * (1 - p)
        fs.append(_factor(f"{e.title} ({e.occurred_at:%d %b %Y})", 100 * (before - miss), ctx.codes([e.evidence_id] if e.evidence_id else [])))
    return 100 * (1 - miss), fs[:6], None


def score_trends(obs) -> list[tuple]:
    """(first, last) observation per source, largest change first. Scales differ between sources, so never compare across them."""
    by_source: dict = {}
    for o in obs:
        if o.score is not None:
            by_source.setdefault(o.source_id, []).append(o)
    return sorted(((v[0], v[-1]) for v in by_source.values() if len(v) > 1), key=lambda p: -abs(p[1].score - p[0].score))


def _historical(ctx, i):
    obs = [o for o in ctx.observations.get(i, []) if o.classification in LEVEL]
    if not obs:
        return None, [], "No dated verdict history."
    fs, bad = [], [o for o in obs if o.classification == "malicious"]
    if bad:
        fs.append(_factor(f"Rated malicious {len(bad)} time{'s' if len(bad) > 1 else ''}, first on {bad[0].observed_at:%d %b %Y}", min(55, 25 + 10 * len(bad)), ctx.codes([bad[0].evidence_id])))
    for a, b in score_trends(obs)[:1]:
        if b.score - a.score >= 10:
            fs.append(_factor(f"{ctx.sources[a.source_id].name} raised its score from {a.score:g} to {b.score:g}", 20, ctx.codes([a.evidence_id, b.evidence_id])))
    cases = [ctx.incidents[c] for c in ctx.indicator_incidents.get(i, [])]
    if cases:
        fs.append(_factor(f"Part of {len(cases)} incident{'s' if len(cases) > 1 else ''}: {', '.join(f'INC-{c.number:03d}' for c in cases)}", min(40, 25 * len(cases))))
    return min(100, sum(f["points"] for f in fs)), fs, None


def assess(ctx: IntelContext, i) -> dict:
    brands = world()["protected_brands"]
    raw = {"reputation": _reputation(ctx, i), "relationship": _relationship(ctx, i), "infrastructure": _infrastructure(ctx, i, brands),
           "behavioural": _behavioural(ctx, i), "historical": _historical(ctx, i)}
    available = sum(WEIGHTS[k] for k, (s, _, _) in raw.items() if s is not None)
    dims, score = {}, 0.0
    for k, (s, factors, missing) in raw.items():
        w = WEIGHTS[k] / available if s is not None and available else 0
        contribution = (s or 0) * w
        score += contribution
        dims[k] = {"score": None if s is None else round(s, 1), "base_weight": WEIGHTS[k], "effective_weight": round(w, 3), "contribution": round(contribution, 1),
                   "factors": factors, "missing": missing}
    d = analyse(ctx, i)
    n = len(d["verdicts"])
    fresh = max((v["freshness"] for v in d["verdicts"]), default=0.0)
    parts = {"coverage": round(available, 3), "source_count": round(min(1, n / 3), 3), "freshness": round(fresh, 3), "agreement": round(1 - d["conflict"], 3) if n else 0.0}
    confidence = 0.35 * parts["coverage"] + 0.25 * parts["source_count"] + 0.2 * parts["freshness"] + 0.2 * parts["agreement"]
    score = round(score, 1)
    # Without a verdict and with little else to go on, a low number would read as "safe". Say undetermined instead.
    label = "undetermined" if not n and available < 0.3 else category(score)
    return {"model_version": VERSION, "as_of": ctx.as_of, "score": score, "category": label, "confidence": round(confidence, 3), "confidence_parts": parts,
            "dimensions": dims, "missing_information": [f"{k.capitalize()}: {v['missing']}" for k, v in dims.items() if v["missing"]],
            "classification": d["assessment"], "critical_confirmed": ctx.confirmed_critical(i),
            "note": "A weighted index from 0 to 100, not a probability. Dimensions without data are left out and their weight is shared by the rest."}
