"""Finds conflicting verdicts between sources and explains them. Original verdicts are never overwritten."""
from app.repositories.context import IntelContext

LEVEL = {"benign": 0.0, "suspicious": 0.6, "malicious": 1.0}
HALF_LIFE_DAYS = 60.0


def freshness(ctx: IntelContext, at) -> float:
    return 0.5 ** (max(0.0, (ctx.as_of - at).total_seconds() / 86400) / HALF_LIFE_DAYS)


def latest_verdicts(ctx: IntelContext, indicator_id) -> list[dict]:
    latest = {}
    for o in ctx.observations.get(indicator_id, []):
        if o.classification in LEVEL:
            latest[o.source_id] = o
    out = []
    for sid, o in latest.items():
        s, fresh = ctx.sources[sid], freshness(ctx, o.observed_at)
        out.append({"source": s.name, "source_key": s.key, "classification": o.classification, "score": o.score, "observed_at": o.observed_at,
                    "reliability": s.reliability, "freshness": round(fresh, 3), "weight": round(s.reliability * fresh, 3),
                    "summary": o.summary, "evidence": ctx.codes([o.evidence_id])})
    return sorted(out, key=lambda v: -v["weight"])


def analyse(ctx: IntelContext, indicator_id) -> dict:
    assumed = getattr(ctx, "assumed_verdicts", {}).get(indicator_id)
    if assumed:  # Only the simulator sets this, on a throwaway copy of the context.
        return {"status": "assumed", "conflict": 0.0, "assessment": assumed, "assessment_confidence": 1.0, "sources_without_verdict": [],
                "explanation": "Verdict assumed for this simulation.",
                "verdicts": [{"source": "Simulation assumption", "source_key": "simulation", "classification": assumed, "score": None, "observed_at": ctx.as_of,
                              "reliability": 1.0, "freshness": 1.0, "weight": 1.0, "summary": "", "evidence": []}]}
    v = latest_verdicts(ctx, indicator_id)
    silent = [s.name for s in ctx.sources.values() if s.kind != "internal" and s.name not in {x["source"] for x in v}]
    if not v:
        return {"status": "no_verdicts", "verdicts": [], "conflict": 0.0, "assessment": "unknown", "assessment_confidence": 0.0,
                "sources_without_verdict": silent, "explanation": "No source has published a verdict for this indicator."}
    total = sum(x["weight"] for x in v) or 1e-9
    mean = sum(LEVEL[x["classification"]] * x["weight"] for x in v) / total
    # Weighted spread of opinions, scaled so an even benign/malicious split is 1.
    conflict = min(1.0, 2 * (sum(x["weight"] * (LEVEL[x["classification"]] - mean) ** 2 for x in v) / total) ** 0.5)
    classes = {x["classification"] for x in v}
    status = "single_source" if len(v) == 1 else "conflict" if "benign" in classes and len(classes) > 1 else "partial" if len(classes) > 1 else "agreement"
    assessment = "malicious" if mean >= 0.8 else "suspicious" if mean >= 0.35 else "benign"
    confidence = min(1.0, total / 1.4) * (1 - 0.6 * conflict)
    top = v[0]
    if status == "conflict":
        clean = next(x for x in v if x["classification"] == "benign")
        bad = next(x for x in v if x["classification"] != "benign")
        why = (f"{bad['source']} says {bad['classification']} while {clean['source']} says benign. {top['source']} carries the most weight "
               f"({top['weight']:.2f}) after reliability and age are applied, so the overall reading is {assessment}, held with reduced confidence.")
    elif status == "partial":
        why = f"Sources agree there is cause for concern but not on severity. {top['source']} carries the most weight ({top['weight']:.2f})."
    elif status == "single_source":
        why = f"Only {top['source']} has a verdict. Treat it as uncorroborated."
    else:
        why = f"All {len(v)} sources with a verdict say {assessment}."
    return {"status": status, "verdicts": v, "conflict": round(conflict, 3), "assessment": assessment, "assessment_confidence": round(confidence, 3),
            "sources_without_verdict": silent, "explanation": why}
