"""Outbound request guard.

The platform never fetches a submitted indicator. It only talks to a fixed set of intelligence APIs.
Requests go out only when the host is on the allowlist, over HTTPS, without redirects, and only when
every address the host resolves to is public. The connection is then pinned to the address that was
checked, so a second DNS answer (rebinding) cannot redirect it.
"""
import ipaddress
import socket

import httpx

ALLOWED_HOSTS = frozenset({
    "cloudflare-dns.com", "rdap.verisign.com", "www.virustotal.com", "api.abuseipdb.com", "api.anthropic.com",
})
MAX_BYTES = 2_000_000


class BlockedRequest(Exception):
    pass


def resolve_public(host: str) -> str:
    infos = socket.getaddrinfo(host, 443, type=socket.SOCK_STREAM)
    addrs = [i[4][0] for i in infos]
    if not addrs:
        raise BlockedRequest(f"{host} did not resolve")
    for a in addrs:
        if not ipaddress.ip_address(a).is_global:
            raise BlockedRequest(f"{host} resolves to a non-public address")
    return addrs[0]


def guarded_request(method: str, url: str, *, timeout: float, headers=None, params=None, json=None,
                    transport: httpx.BaseTransport | None = None) -> httpx.Response:
    parsed = httpx.URL(url)
    if parsed.scheme != "https" or parsed.host not in ALLOWED_HOSTS or parsed.port not in (None, 443):
        raise BlockedRequest(f"{parsed.host} is not an allowed intelligence host")
    headers = dict(headers or {})
    extensions = {}
    if transport is None:
        address = resolve_public(parsed.host)
        headers["Host"] = parsed.host
        extensions["sni_hostname"] = parsed.host
        parsed = parsed.copy_with(host=address)
    with httpx.Client(timeout=timeout, follow_redirects=False, transport=transport, trust_env=False) as client:
        with client.stream(method, parsed, headers=headers, params=params, json=json, extensions=extensions) as r:
            body = bytearray()
            for chunk in r.iter_bytes():
                body += chunk
                if len(body) > MAX_BYTES:
                    raise BlockedRequest("Response exceeded the size limit")
            kept = {k: v for k, v in r.headers.items() if k.lower() not in ("content-encoding", "content-length", "transfer-encoding")}
            return httpx.Response(r.status_code, headers=kept, content=bytes(body), request=r.request)
