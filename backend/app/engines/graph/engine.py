"""Relationship graph: discovery of non-obvious links, clustering, centrality and neighbourhoods."""
import math
from collections import defaultdict
from itertools import combinations

import networkx as nx

from app.engines.disagreement.engine import latest_verdicts
from app.engines.intelligence.normalize import registered_domain
from app.repositories.context import IntelContext

FACTOR_WEIGHTS = {"certificate": 0.80, "address": 0.50, "report": 0.40, "delivery_chain": 0.55, "nameserver": 0.18, "registration": 0.15, "naming": 0.12}
EVIDENCE_FACTORS = {"certificate", "address", "report", "delivery_chain"}
MIN_CONFIDENCE = 0.35
DERIVED = "related_infrastructure"


def specificity(n: int) -> float:
    """Sharing something with one other host means more than sharing it with fifty."""
    return 1 / (1 + math.log2(max(1, n - 1)) * 0.35)


def discover(ctx: IntelContext, focus: set) -> list[dict]:
    """Derives relationships that no single source stated. Returns candidates that touch `focus`."""
    domains = {i for i, x in ctx.indicators.items() if x.type == "domain" and ctx.known(i)}
    shared: dict[tuple, dict] = defaultdict(dict)  # (kind, key) -> {domain: (time, evidence ids)}
    for r in ctx.relationships:
        if r.status == "observed" and r.source_indicator_id in domains:
            t = ctx.indicators[r.target_indicator_id]
            kind = {"certificate": "certificate", "ipv4": "address", "ipv6": "address"}.get(t.type)
            if kind:
                shared[(kind, t.value)][r.source_indicator_id] = (r.first_seen, r.evidence_ids)
    attrs = {d: ctx.attributes(d) for d in domains}
    for d in domains:
        obs = ctx.observations.get(d, [])
        for o in obs:
            if o.report_ref and o.classification != "benign":
                shared[("report", o.report_ref)].setdefault(d, (o.observed_at, [str(o.evidence_id)]))
        first = obs[0].observed_at if obs else None
        ev = [str(obs[0].evidence_id)] if obs else []
        for ns in (attrs[d].get("dns") or {}).get("ns", []) if first else []:
            shared[("nameserver", ns)][d] = (first, ev)
    # URL -> file -> domain chains join the site that served a file to the host that file contacts.
    host_of, delivers, contacts = {}, defaultdict(list), defaultdict(list)
    for r in ctx.relationships:
        if r.type == "hosted_on":
            host_of[r.source_indicator_id] = r
        elif r.type == "delivers":
            delivers[r.target_indicator_id].append(r)
        elif r.type == "communicates_with":
            contacts[r.source_indicator_id].append(r)

    pairs: dict[tuple, list] = defaultdict(list)

    def add(a, b, kind, text, conf, at, ev):
        if a != b and (a in focus or b in focus):
            pairs[tuple(sorted((a, b), key=str))].append({"kind": kind, "text": text, "strength": round(conf, 3), "at": at, "evidence_ids": ev})

    names = {"certificate": "Same certificate fingerprint", "address": "Same hosting address", "report": "Named in the same threat report", "nameserver": "Same name server"}
    for (kind, key), members in shared.items():
        if len(members) < 2 or len(members) > 60:
            continue
        label = key[:17] + "…" if kind == "certificate" else key
        for a, b in combinations(members, 2):
            (ta, ea), (tb, eb) = members[a], members[b]
            add(a, b, kind, f"{names[kind]}: {label}", FACTOR_WEIGHTS[kind] * specificity(len(members)), max(ta, tb), [*ea, *eb])
    for file_id, incoming in delivers.items():
        for d in incoming:
            h = host_of.get(d.source_indicator_id)
            for c in contacts.get(file_id, []) if h else []:
                add(h.target_indicator_id, c.target_indicator_id, "delivery_chain", f"File {ctx.indicators[file_id].value[:12]}… is served by one and contacts the other",
                    FACTOR_WEIGHTS["delivery_chain"] * d.confidence * c.confidence, max(d.first_seen, c.first_seen), [*h.evidence_ids, *d.evidence_ids, *c.evidence_ids])
    # Weak signals only strengthen a pair that already shares something.
    for (a, b), factors in pairs.items():
        wa, wb = attrs[a].get("whois") or {}, attrs[b].get("whois") or {}
        if wa.get("registrar") and wa.get("registrar") == wb.get("registrar"):
            factors.append({"kind": "registration", "text": f"Same registrar: {wa['registrar']}", "strength": FACTOR_WEIGHTS["registration"], "at": None, "evidence_ids": []})
        ta, tb = (set(registered_domain(ctx.indicators[x].value).split(".")[0].split("-")) for x in (a, b))
        common = {t for t in ta & tb if len(t) > 3}
        if common:
            factors.append({"kind": "naming", "text": f"Shared naming token: {', '.join(sorted(common))}", "strength": FACTOR_WEIGHTS["naming"], "at": None, "evidence_ids": []})

    out = []
    for (a, b), factors in pairs.items():
        conf = 1 - math.prod(1 - f["strength"] for f in factors)
        if conf < MIN_CONFIDENCE:
            continue
        # The link becomes knowable once its strongest dated factor is visible on both sides.
        anchor = max((f for f in factors if f["at"]), key=lambda f: f["strength"])
        hard = [f for f in factors if f["kind"] in EVIDENCE_FACTORS]
        out.append({"a": a, "b": b, "confidence": round(min(conf, 0.97), 3), "status": "correlated" if hard else "inferred", "first_seen": anchor["at"],
                    "last_seen": max(f["at"] for f in factors if f["at"]), "evidence_ids": sorted({e for f in factors for e in f["evidence_ids"]}),
                    "factors": [{k: f[k] for k in ("kind", "text", "strength")} for f in sorted(factors, key=lambda f: -f["strength"])],
                    "explanation": "; ".join(f["text"] for f in sorted(factors, key=lambda f: -f["strength"])[:4])
                    + ". This suggests related infrastructure. It does not prove common ownership."})
    return out


def build(ctx: IntelContext) -> nx.MultiGraph:
    g = nx.MultiGraph()
    for i in ctx.indicators:
        if ctx.known(i):
            g.add_node(i)
    for r in ctx.relationships:
        g.add_edge(r.source_indicator_id, r.target_indicator_id, key=r.id, rel=r)
    return g


def simple(g: nx.MultiGraph) -> nx.Graph:
    s = nx.Graph()
    s.add_nodes_from(g.nodes)
    for u, v, d in g.edges(data=True):
        w = d["rel"].confidence
        s.add_edge(u, v, weight=max(w, s[u][v]["weight"]) if s.has_edge(u, v) else w)
    return s


def clusters(ctx: IntelContext, g: nx.MultiGraph) -> dict:
    s = simple(g)
    groups = [c for c in nx.community.louvain_communities(s, weight="weight", seed=7) if len(c) > 1] if s.number_of_edges() else []
    groups.sort(key=lambda c: (-len(c), str(min(c, key=str))))
    return {n: i for i, c in enumerate(groups) for n in c}


def latest_class(ctx: IntelContext, i) -> str:
    v = latest_verdicts(ctx, i)
    return v[0]["classification"] if v else "unknown"


def node_view(ctx: IntelContext, i, cluster=None, centrality=0.0, hop=None) -> dict:
    x = ctx.indicators[i]
    return {"id": str(i), "kind": "indicator", "type": x.type, "value": x.value, "state": x.state, "classification": latest_class(ctx, i),
            "risk_score": x.risk_score, "confidence": x.confidence, "critical_confirmed": ctx.confirmed_critical(i), "first_seen": x.first_seen,
            "last_seen": x.last_seen, "cluster": cluster, "centrality": round(centrality, 4), "hop": hop, "synthetic": x.synthetic,
            "incident_ids": [str(z) for z in ctx.indicator_incidents.get(i, [])]}


def edge_view(ctx: IntelContext, r) -> dict:
    return {"id": str(r.id), "source": str(r.source_indicator_id), "target": str(r.target_indicator_id), "type": r.type, "status": r.status,
            "confidence": r.confidence, "explanation": r.explanation, "origin": r.origin, "factors": r.factors, "evidence": ctx.codes(r.evidence_ids),
            "first_seen": r.first_seen, "last_seen": r.last_seen}


def subgraph(ctx: IntelContext, root=None, hops: int = 2, limit: int = 250, include_cases: bool = False) -> dict:
    g = build(ctx)
    s = simple(g)
    if root is None:
        keep = {n: None for n in sorted(s.nodes, key=lambda n: (-s.degree(n), str(n)))[:limit]}
    else:
        if root not in s:
            return {"nodes": [], "edges": [], "truncated": False, "as_of": ctx.as_of}
        dist = nx.single_source_shortest_path_length(s, root, cutoff=hops)
        keep = dict(sorted(dist.items(), key=lambda kv: (kv[1], -s.degree(kv[0])))[:limit])
    central, groups = nx.degree_centrality(s) if len(s) > 1 else {}, clusters(ctx, g)
    nodes = [node_view(ctx, n, groups.get(n), central.get(n, 0), h) for n, h in keep.items()]
    edges = [edge_view(ctx, r) for r in ctx.relationships if r.source_indicator_id in keep and r.target_indicator_id in keep]
    if include_cases:
        for iid, members in ctx.incident_indicators.items():
            inside = [m for m in members if m in keep]
            if inside:
                inc = ctx.incidents[iid]
                nodes.append({"id": str(iid), "kind": "incident", "type": "incident", "value": f"INC-{inc.number:03d}", "title": inc.title, "severity": inc.severity,
                              "classification": "case", "risk_score": None, "critical_confirmed": inc.severity == "critical", "cluster": None, "centrality": 0, "first_seen": inc.created_at, "incident_ids": []})
                edges += [{"id": f"{iid}:{m}", "source": str(iid), "target": str(m), "type": "part_of_incident", "status": "observed", "confidence": 1.0,
                           "explanation": "Linked to this incident by an analyst.", "origin": "Incident record", "factors": [], "evidence": [],
                           "first_seen": inc.created_at, "last_seen": inc.updated_at} for m in inside]
    return {"nodes": nodes, "edges": edges, "truncated": len(s) > len(keep) if root is None else False, "as_of": ctx.as_of}


def cluster_summaries(ctx: IntelContext) -> list[dict]:
    g = build(ctx)
    s, groups = simple(g), clusters(ctx, g)
    members = defaultdict(list)
    for n, c in groups.items():
        members[c].append(n)
    out = []
    for c, ns in sorted(members.items()):
        sub = s.subgraph(ns)
        hub = max(ns, key=lambda n: (sub.degree(n), str(n)))
        bad = sum(latest_class(ctx, n) in ("malicious", "suspicious") for n in ns)
        shared = [ctx.indicators[n].value for n in ns if ctx.indicators[n].type in ("certificate", "ipv4", "ipv6") and sub.degree(n) > 1]
        out.append({"cluster": c, "size": len(ns), "suspicious_or_malicious": bad, "suspicious_ratio": round(bad / len(ns), 2), "density": round(nx.density(sub), 3),
                    "hub": {"id": str(hub), "value": ctx.indicators[hub].value, "type": ctx.indicators[hub].type},
                    "shared_infrastructure": shared[:6], "members": [{"id": str(n), "value": ctx.indicators[n].value, "type": ctx.indicators[n].type} for n in ns]})
    return out


def path_to_malicious(ctx: IntelContext, root, limit: int = 4) -> list[dict]:
    """Shortest evidence paths from an indicator to confirmed-malicious infrastructure it was not directly linked to."""
    s = simple(build(ctx))
    if root not in s:
        return []
    paths = nx.single_source_shortest_path(s, root, cutoff=5)
    rels = {frozenset((r.source_indicator_id, r.target_indicator_id)): r for r in sorted(ctx.relationships, key=lambda r: r.confidence)}
    out = []
    for n, p in sorted(paths.items(), key=lambda kv: (len(kv[1]), str(kv[0]))):
        if len(p) < 3 or not ctx.confirmed_critical(n):
            continue
        steps = [rels[frozenset(x)] for x in zip(p, p[1:])]
        out.append({"target": {"id": str(n), "value": ctx.indicators[n].value, "type": ctx.indicators[n].type}, "hops": len(p) - 1,
                    "confidence": round(math.prod(r.confidence for r in steps), 3),
                    "path": [{"id": str(x), "value": ctx.indicators[x].value, "type": ctx.indicators[x].type} for x in p],
                    "steps": [{"type": r.type, "status": r.status, "confidence": r.confidence, "explanation": r.explanation, "evidence": ctx.codes(r.evidence_ids)} for r in steps]})
        if len(out) == limit:
            break
    return out
