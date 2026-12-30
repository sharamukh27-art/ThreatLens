"""Indicator parsing. Pure string work: nothing here touches the network."""
import ipaddress
import math
import re
from collections import Counter
from dataclasses import dataclass, field
from urllib.parse import urlsplit, urlunsplit

HASH_LENGTHS = {32: "md5", 40: "sha1", 64: "sha256"}
LABEL = re.compile(r"^(?!-)[a-z0-9_-]{1,63}(?<!-)$")
EMAIL = re.compile(r"^[a-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@([a-z0-9.-]+)$")
# Common multi-label public suffixes. A full Public Suffix List can replace this without changing callers.
SUFFIX2 = {"co.uk", "org.uk", "ac.uk", "co.in", "net.in", "org.in", "gov.in", "com.au", "com.br", "co.jp", "co.nz", "co.za", "com.sg", "com.tr"}
HOMOGLYPHS = str.maketrans({"0": "o", "1": "l", "3": "e", "4": "a", "5": "s", "7": "t", "8": "b"})
LURE_WORDS = ("login", "secure", "verify", "account", "update", "invoice", "payroll", "signin", "support", "wallet")


class InvalidIndicator(ValueError):
    pass


@dataclass
class Parsed:
    type: str
    value: str
    host: str | None = None
    registered_domain: str | None = None
    notes: list[str] = field(default_factory=list)


def refang(raw: str) -> str:
    s = raw.strip().strip("\"'<>")
    s = re.sub(r"\[\.\]|\(\.\)|\{\.\}|\[dot\]", ".", s, flags=re.I)
    s = re.sub(r"\[@\]|\[at\]", "@", s, flags=re.I)
    s = s.replace("[:]", ":").replace("[://]", "://")
    return re.sub(r"^hxxp", "http", s, flags=re.I)


def _host(raw: str) -> str:
    host = raw.rstrip(".").lower()
    try:
        host = host.encode("idna").decode() if not host.isascii() else host
    except UnicodeError:
        raise InvalidIndicator("That host name contains characters that are not allowed.") from None
    labels = host.split(".")
    if len(host) > 253 or len(labels) < 2 or not all(LABEL.match(x) for x in labels) or labels[-1].isdigit():
        raise InvalidIndicator("That is not a valid domain name.")
    return host


def registered_domain(host: str) -> str:
    parts = host.split(".")
    keep = 3 if ".".join(parts[-2:]) in SUFFIX2 and len(parts) >= 3 else 2
    return ".".join(parts[-keep:])


def parse(raw: str) -> Parsed:
    if not raw or not raw.strip():
        raise InvalidIndicator("Enter an indicator to investigate.")
    if len(raw) > 2048:
        raise InvalidIndicator("Indicators can be at most 2,048 characters.")
    s = refang(raw)
    if re.search(r"[\s\x00-\x1f]", s):
        raise InvalidIndicator("Submit one indicator at a time, without spaces.")
    notes = ["Defanged notation was restored."] if s != raw.strip() else []
    low = s.lower()
    if low.startswith("cert:"):
        if not re.fullmatch(r"[0-9a-f]{64}", low[5:]):
            raise InvalidIndicator("Certificates need a SHA-256 fingerprint after 'cert:'.")
        return Parsed("certificate", low, notes=notes)
    if re.fullmatch(r"[0-9a-f]+", low) and len(low) in HASH_LENGTHS:
        return Parsed("hash", low, notes=notes + [f"Recognised as {HASH_LENGTHS[len(low)].upper()}."])
    try:
        ip = ipaddress.ip_address(s.strip("[]"))
        if ip.is_loopback or ip.is_unspecified or ip.is_link_local or ip.is_multicast:
            raise InvalidIndicator("That address is reserved for local use and carries no threat intelligence.")
        return Parsed(f"ipv{ip.version}", str(ip), notes=notes)
    except InvalidIndicator:
        raise
    except ValueError:
        pass
    if "://" in s:
        try:
            u = urlsplit(s)
            port = u.port
        except ValueError:
            raise InvalidIndicator("That URL is malformed.") from None
        if u.scheme.lower() not in ("http", "https", "ftp"):
            raise InvalidIndicator("Only http, https and ftp URLs are supported.")
        if not u.hostname:
            raise InvalidIndicator("That URL has no host.")
        try:
            host, reg = str(ipaddress.ip_address(u.hostname)), None
        except ValueError:
            host = _host(u.hostname)
            reg = registered_domain(host)
        if u.username or u.password:
            notes.append("Embedded credentials were removed.")
        default = {"http": 80, "https": 443, "ftp": 21}[u.scheme.lower()]
        netloc = (f"[{host}]" if ":" in host else host) + (f":{port}" if port and port != default else "")
        return Parsed("url", urlunsplit((u.scheme.lower(), netloc, u.path or "/", u.query, "")), host, reg, notes)
    if "@" in s:
        m = EMAIL.match(low)
        if not m:
            raise InvalidIndicator("That is not a valid email address.")
        host = _host(m.group(1))
        return Parsed("email", low, host, registered_domain(host), notes)
    host = _host(s)
    return Parsed("domain", host, host, registered_domain(host), notes)


def entropy(text: str) -> float:
    n = len(text)
    return -sum(c / n * math.log2(c / n) for c in Counter(text).values()) if n else 0.0


def edit_distance(a: str, b: str) -> int:
    row = list(range(len(b) + 1))
    for i, ca in enumerate(a, 1):
        prev, row[0] = row[0], i
        for j, cb in enumerate(b, 1):
            prev, row[j] = row[j], min(row[j] + 1, row[j - 1] + 1, prev + (ca != cb))
    return row[-1]


def lexical_profile(host: str, brands: list[str]) -> dict:
    """Naming features, including look-alike detection against the organisation's protected brands."""
    name = registered_domain(host).split(".")[0]
    tokens = [t for t in re.split(r"[-_.]", name) if t]
    folded = [t.translate(HOMOGLYPHS) for t in tokens]
    hit = None
    for brand in brands:
        if name == brand:
            continue
        if brand in tokens or brand in name:
            hit = {"brand": brand, "method": "brand name embedded", "strength": 0.85}
        elif any(f == brand for f in folded):
            hit = {"brand": brand, "method": "look-alike characters", "strength": 0.95}
        elif any(len(brand) >= 6 and edit_distance(f, brand) == 1 for f in folded):
            hit = {"brand": brand, "method": "one character away", "strength": 0.8}
        if hit:
            break
    return {"entropy": round(entropy(name), 2), "length": len(name), "hyphens": name.count("-"),
            "digits": sum(c.isdigit() for c in name), "punycode": "xn--" in host,
            "lure_words": [w for w in LURE_WORDS if w in name], "impersonation": hit}
