"""Defensive what-if simulator. Works on an in-memory copy of the graph and changes nothing outside it."""
import copy
from collections import defaultdict

import networkx as nx

from app.engines.disagreement.engine import LEVEL, analyse
from app.engines.graph.engine import build, edge_view, node_view, simple
from app.engines.risk.engine import assess
from app.repositories.context import IntelContext

ACTIONS = {"block_indicator", "isolate_asset", "remove_relationship", "set_condition"}


def _scope(ctx, focus, hops=4):
    s = simple(build(ctx))
    return set(nx.single_source_shortest_path_length(s, focus, cutoff=hops)) if focus in s else {focus}


def _state(ctx: IntelContext, scope: set, blocked: set, isolated: set) -> dict:
    """Exposure of an asset = noisy-or, over threatening indicators, of the strongest evidence path to it."""
    g = nx.Graph()
    g.add_nodes_from(("i", n) for n in scope if n not in blocked)
    for r in ctx.relationships:
        a, b = r.source_indicator_id, r.target_indicator_id
        if a in scope and b in scope and a not in blocked and b not in blocked:
            w = max(r.confidence, g.edges[("i", a), ("i", b)]["w"]) if g.has_edge(("i", a), ("i", b)) else r.confidence
            g.add_edge(("i", a), ("i", b), w=w)
    contact = set()
    for e in ctx.events:
        if e.indicator_id in scope and e.asset_id:
            contact.add((e.indicator_id, e.asset_id))
    assets = {a for _, a in contact}
    g.add_nodes_from(("a", a) for a in assets)
    for i, a in contact:
        if i not in blocked and a not in isolated:
            g.add_edge(("i", i), ("a", a), w=0.9)
    threat = {}
    for n in scope - blocked:
        v = analyse(ctx, n)
        if v["verdicts"]:
            threat[n] = LEVEL[v["assessment"]] * v["assessment_confidence"]
    exposure = {}
    for a in assets:
        # Path strength multiplies along edges and each extra hop halves it; Dijkstra on 1/strength finds the best.
        strength, frontier = {("a", a): 1.0}, [("a", a)]
        for hop in range(4):
            nxt = []
            for u in frontier:
                for v in g[u]:
                    if v[0] == "a":
                        continue
                    c = strength[u] * g[u][v]["w"] * (1 if hop == 0 else 0.5)
                    if c > strength.get(v, 0) + 1e-9:
                        strength[v] = c
                        nxt.append(v)
            frontier = nxt
        miss = 1.0
        for (k, n), p in strength.items():
            if k == "i":
                miss *= 1 - p * threat.get(n, 0) * 0.6
        exposure[a] = 1 - miss
    weight = sum(ctx.assets[a].criticality for a in assets) or 1
    ig = g.subgraph([n for n in g if n[0] == "i"])
    comps = list(nx.connected_components(ig))
    return {"nodes": ig.number_of_nodes(), "edges": ig.number_of_edges(), "components": len(comps), "largest_component": max(map(len, comps), default=0),
            "threatening_nodes": sum(v >= 0.3 for v in threat.values()), "exposed_assets": sum(v >= 0.1 for v in exposure.values()),
            "modelled_exposure": round(100 * sum(exposure[a] * ctx.assets[a].criticality for a in assets) / weight, 1),
            "assets": sorted([{"id": str(a), "name": ctx.assets[a].name, "kind": ctx.assets[a].kind, "criticality": ctx.assets[a].criticality, "exposure": round(100 * exposure[a], 1)} for a in assets], key=lambda x: -x["exposure"])}


def _altered(ctx: IntelContext, blocked: set, removed_edges: set, verdicts: dict) -> IntelContext:
    alt = copy.copy(ctx)
    alt.relationships = [r for r in ctx.relationships if r.id not in removed_edges and r.source_indicator_id not in blocked and r.target_indicator_id not in blocked]
    alt.adjacent = defaultdict(list)
    for r in alt.relationships:
        alt.adjacent[r.source_indicator_id].append(r)
        alt.adjacent[r.target_indicator_id].append(r)
    alt.assumed_verdicts = verdicts
    return alt


def run(ctx: IntelContext, focus, actions: list[dict]) -> dict:
    """`actions` come validated: ids are UUIDs that belong to this organisation."""
    scope = _scope(ctx, focus)
    blocked, isolated, cut, verdicts, moments = set(), set(), set(), {}, {}
    for a in actions:
        if a["type"] == "block_indicator":
            blocked.add(a["target_id"])
            if a.get("at"):
                moments[a["target_id"]] = a["at"]
            scope.add(a["target_id"])
        elif a["type"] == "isolate_asset":
            isolated.add(a["target_id"])
        elif a["type"] == "remove_relationship":
            cut.add(a["target_id"])
        else:
            verdicts[a["target_id"]] = a["value"]
    base = _state(ctx, scope, set(), set())
    alt = _altered(ctx, blocked, cut, verdicts)
    sim = _state(alt, scope, blocked, isolated)
    before = assess(ctx, focus)
    after = None if focus in blocked else assess(alt, focus)
    removed = [r for r in ctx.relationships if (r.id in cut or r.source_indicator_id in blocked or r.target_indicator_id in blocked) and r.source_indicator_id in scope and r.target_indicator_id in scope]

    counterfactual = []
    if moments:
        hosts = {r.source_indicator_id: r.target_indicator_id for r in ctx.relationships if r.type == "hosted_on"}
        for e in ctx.events:
            hit = e.indicator_id if e.indicator_id in moments else hosts.get(e.indicator_id)
            if hit in moments and e.occurred_at >= moments[hit]:
                counterfactual.append({"id": str(e.id), "at": e.occurred_at, "title": e.title, "severity": e.severity, "indicator": ctx.indicators[e.indicator_id].value, "blocked_by": ctx.indicators[hit].value,
                                       "evidence": ctx.codes([e.evidence_id] if e.evidence_id else [])})
    return {"label": "SIMULATED", "baseline": base, "simulated": sim,
            "delta": {k: round(sim[k] - base[k], 1) for k in ("nodes", "edges", "components", "largest_component", "threatening_nodes", "exposed_assets", "modelled_exposure")},
            "focus_risk": {"before": before["score"], "after": after["score"] if after else None, "before_category": before["category"], "after_category": after["category"] if after else "blocked"},
            "graph": {"nodes": [node_view(ctx, n) for n in scope if ctx.known(n)], "edges": [edge_view(ctx, r) for r in ctx.relationships if r.source_indicator_id in scope and r.target_indicator_id in scope]},
            "removed_nodes": [str(b) for b in blocked], "removed_edges": [str(r.id) for r in removed], "isolated_assets": [str(a) for a in isolated], "changed_verdicts": {str(k): v for k, v in verdicts.items()},
            "counterfactual": {"requested": bool(moments), "events": counterfactual,
                               "note": "Recorded events that involved a blocked indicator after the chosen moment. An upper bound: an attacker could have switched infrastructure."},
            "assumptions": ["Exposure uses the strongest evidence path from each asset to each threatening indicator, halved per extra hop.", "Contacts between assets and indicators come only from recorded events.",
                            "Blocking is assumed complete and instant."],
            "note": "Sandboxed model output. No firewall, host or account was changed."}
