"""Threat DNA: a structured fingerprint per indicator, and an explained similarity between two of them."""
import hashlib

from app.engines.disagreement.engine import LEVEL
from app.engines.intelligence.normalize import lexical_profile
from app.engines.risk.engine import host_of
from app.integrations.synthetic import world
from app.repositories.context import IntelContext

GROUPS = {"infrastructure": 0.30, "certificate": 0.20, "naming": 0.10, "classification": 0.15, "associations": 0.15, "behaviour": 0.10}


def _bucket(n, steps):
    return next((f"<{s}" for s in steps if n < s), f">={steps[-1]}")


def profile(ctx: IntelContext, i) -> dict:
    ind, a, obs = ctx.indicators[i], ctx.attributes(i), ctx.observations.get(i, [])
    neighbours = {ctx.other(r, i): r for r in ctx.adjacent.get(i, [])}
    genes = {g: set() for g in GROUPS}
    dns, whois, cert, net = (a.get(k) or {} for k in ("dns", "whois", "certificate", "network"))
    genes["infrastructure"] |= {f"ip:{ctx.indicators[n].value}" for n in neighbours if ctx.indicators[n].type in ("ipv4", "ipv6")}
    genes["infrastructure"] |= {f"ns:{x}" for x in dns.get("ns", [])}
    if whois.get("registrar"): genes["infrastructure"].add(f"registrar:{whois['registrar']}")
    if net.get("operator"): genes["infrastructure"].add(f"operator:{net['operator']}")
    if dns.get("ttl"): genes["infrastructure"].add(f"ttl:{_bucket(dns['ttl'], (120, 600, 3600))}")
    genes["certificate"] |= {f"cert:{ctx.indicators[n].value[5:21]}" for n in neighbours if ctx.indicators[n].type == "certificate"}
    if cert.get("kind"): genes["certificate"] |= {f"kind:{cert['kind']}", f"life:{_bucket(cert.get('lifetime_days', 0), (100, 400, 1000))}"}
    if cert.get("key_reuse"): genes["certificate"].add("key-reuse")
    host = host_of(ind)
    if host and "." in host and not host.replace(".", "").isdigit():
        lx = lexical_profile(host, world()["protected_brands"])
        genes["naming"] |= {f"word:{w}" for w in lx["lure_words"]} | {f"hyphens:{min(3, lx['hyphens'])}"}
        if lx["impersonation"]: genes["naming"].add(f"imitates:{lx['impersonation']['brand']}")
    for o in obs:
        if o.classification in ("malicious", "suspicious"):
            genes["classification"] |= {f"class:{o.classification}"} | ({f"category:{o.category}"} if o.category else set()) | {f"tag:{t}" for t in o.tags}
        elif o.classification == "benign":
            genes["classification"].add("class:benign")
        if o.report_ref: genes["associations"].add(f"report:{o.report_ref}")
    genes["associations"] |= {f"linked:{ctx.indicators[n].value}" for n in neighbours if ctx.indicators[n].type in ("domain", "url", "hash", "email")}
    evs = [e for e in ctx.events if e.indicator_id == i]
    genes["behaviour"] |= {f"event:{e.type}" for e in evs}
    history = [{"at": o.observed_at, "source": ctx.sources[o.source_id].name, "classification": o.classification, "score": o.score, "category": o.category,
                "summary": o.summary, "evidence": ctx.codes([o.evidence_id])} for o in obs if o.classification in LEVEL]
    flat = sorted(x for g in genes.values() for x in g)
    # 32 rows x 6 groups. Each trait lights cells chosen by its own hash, so shared traits light the same cells.
    strand = []
    for g in GROUPS:
        for t in sorted(genes[g]):
            b = hashlib.sha256(t.encode()).digest()
            strand.append({"group": g, "trait": t, "position": b[0] % 48, "intensity": round(0.45 + b[1] / 255 * 0.55, 3)})
    return {"indicator": {"id": str(i), "type": ind.type, "value": ind.value, "classification": ind.classification, "risk_score": ind.risk_score, "synthetic": ind.synthetic},
            "fingerprint": hashlib.sha256("\n".join(flat).encode()).hexdigest(), "first_seen": ind.first_seen, "last_seen": ind.last_seen,
            "genes": {g: sorted(v) for g, v in genes.items()}, "strand": strand, "attributes": a, "reputation_history": history,
            "associated": [{"id": str(n), "type": ctx.indicators[n].type, "value": ctx.indicators[n].value, "relationship": r.type, "status": r.status, "confidence": r.confidence}
                           for n, r in sorted(neighbours.items(), key=lambda kv: -kv[1].confidence)],
            "behaviour": [{"at": e.occurred_at, "type": e.type, "title": e.title, "severity": e.severity} for e in evs]}


def compare(a: dict, b: dict) -> dict:
    rows, total, score = [], 0.0, 0.0
    for g, w in GROUPS.items():
        x, y = set(a["genes"][g]), set(b["genes"][g])
        if not x and not y:
            rows.append({"group": g, "weight": w, "similarity": None, "shared": [], "only_a": [], "only_b": []})
            continue
        sim = len(x & y) / len(x | y)
        total, score = total + w, score + w * sim
        rows.append({"group": g, "weight": w, "similarity": round(sim, 3), "shared": sorted(x & y), "only_a": sorted(x - y), "only_b": sorted(y - x)})
    s = score / total if total else 0.0
    best = max((r for r in rows if r["similarity"]), key=lambda r: r["similarity"] * r["weight"], default=None)
    return {"similarity": round(s, 3), "groups": rows, "compared_weight": round(total, 2),
            "explanation": f"The strongest overlap is in {best['group']}: {', '.join(best['shared'][:3])}." if best else "The two profiles share no recorded traits.",
            "caution": "Similar profiles can come from shared hosting, common tooling or chance. This is not evidence of common ownership or attribution."}
