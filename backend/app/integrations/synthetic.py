"""Deterministic providers that answer from datasets/world.json.

They behave like independent services: each only knows its own records, and an indicator that is
not in the dataset comes back as `no_record`. Nothing is made up on request.

Records marked `"new": true` stand for intelligence published after the workspace was seeded. They are withheld
while seeding and served afterwards, so the first live investigation finds something the workspace did not know.
"""
import json
from datetime import datetime, timedelta
from functools import lru_cache
from pathlib import Path

from app.integrations.base import Finding, Link, Provider, ProviderResult

DATASETS = Path(__file__).resolve().parents[2] / "datasets"


@lru_cache
def world() -> dict:
    return json.loads((DATASETS / "world.json").read_text())


@lru_cache
def _index():
    obs, links = {}, {}
    for o in world()["observations"]:
        obs.setdefault((o["source"], o["type"], o["value"]), []).append(o)
    for ln in world()["links"]:
        for end in ("src", "dst"):
            links.setdefault((ln["source"], ln[f"{end}_type"], ln[end]), []).append(ln)
    return obs, links


class SyntheticProvider(Provider):
    kind = "synthetic"
    supports = frozenset({"domain", "ipv4", "ipv6", "url", "hash", "email", "certificate"})

    def __init__(self, spec: dict, anchor: datetime, include_new: bool = True):
        self.key, self.name = spec["key"], spec["name"]
        self.reliability, self.description = spec["reliability"], spec["description"]
        self.anchor, self.include_new = anchor, include_new
        self.cache_tag = (anchor, include_new)

    def _at(self, day: float) -> datetime:
        return self.anchor + timedelta(days=day)

    def lookup(self, type_: str, value: str) -> ProviderResult:
        obs, links = _index()
        findings = []
        for o in obs.get((self.key, type_, value), []):
            if o.get("new") and not self.include_new:
                continue
            attrs = json.loads(json.dumps(o["attributes"]))
            if "whois" in attrs:
                attrs["whois"]["created_at"] = self._at(attrs["whois"].pop("created_day")).isoformat()
            findings.append(Finding(self._at(o["day"]), o["classification"], o["summary"], o["score"], o["category"], attrs, o["tags"], o["report"]))
        found = [Link(x["src_type"], x["src"], x["rel"], x["dst_type"], x["dst"], self._at(x["first"]), self._at(x["last"]), x["confidence"])
                 for x in links.get((self.key, type_, value), []) if self.include_new or not x.get("new")]
        return ProviderResult(self.key, "ok" if findings or found else "no_record", findings, found)


def synthetic_providers(anchor: datetime, include_new: bool = True) -> list[Provider]:
    return [SyntheticProvider(s, anchor, include_new) for s in world()["sources"]]
