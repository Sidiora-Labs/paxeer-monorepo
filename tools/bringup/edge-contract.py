#!/usr/bin/env python3
"""Decode the edge renderer's manifest and bind each route to its rendered site."""
import ipaddress
import re
import sys

DNS = r"[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.[a-z0-9.-]+"
UPSTREAM = rf"{DNS}|[0-9.]+"


def manifest_rows(text):
    rows = []
    seen = set()
    for line in text.splitlines():
        if not line.strip():
            continue
        fields = line.split()
        if len(fields) != 6:
            raise ValueError("manifest requires six fields")
        name, mode, upstream, port, kind, sni = fields
        if not re.fullmatch(DNS, name) or not port.isdecimal() or not 1 <= int(port) <= 65535:
            raise ValueError("manifest name or port")
        if (mode, kind) not in {("http", "box"), ("http", "railway"), ("stream", "stream"), ("rpc", "rpc")}:
            raise ValueError("manifest mode or kind")
        if mode == "rpc":
            if (upstream, port, sni) != ("-", "443", "-"):
                raise ValueError("RPC manifest shape")
        else:
            host, separator, upstream_port = upstream.rpartition(":")
            if not separator or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9.-]*", host) or not upstream_port.isdecimal() or not 1 <= int(upstream_port) <= 65535:
                raise ValueError("manifest upstream")
            if sni != "-" and not re.fullmatch(DNS, sni):
                raise ValueError("manifest TLS identity")
            if mode == "stream" and sni != "-":
                raise ValueError("stream passes TLS through")
            if mode == "http" and port != "443":
                raise ValueError("HTTP public port")
        if (name, port) in seen:
            raise ValueError("duplicate route")
        seen.add((name, port))
        rows.append(fields)
    if not rows:
        raise ValueError("empty manifest")
    return rows


def blocks(text, directive):
    """Return balanced nginx blocks, including nested location blocks."""
    for match in re.finditer(r"(?m)^\s*" + directive + r"\s*\{", text):
        start = match.end()
        depth = 1
        for end in range(start, len(text)):
            depth += (text[end] == "{") - (text[end] == "}")
            if depth == 0:
                yield text[start:end]
                break
        else:
            raise ValueError("unclosed nginx block")


def require_directive(block, key, value):
    matches = re.findall(r"(?m)^\s*" + re.escape(key) + r"\s+([^;]+);", block)
    if matches != [value]:
        raise ValueError("rendered " + key + " disagrees with manifest")


def route_contract(row, sites):
    name, mode, upstream, port, kind, sni = row
    servers = list(blocks(sites, "server"))
    if mode == "stream":
        # The renderer sends a name through an SNI map to this exact upstream.
        mapping = rf"(?m)^\s*{re.escape(name)}\s+{re.escape(upstream)};\s*$"
        if len(re.findall(mapping, sites)) != 1:
            raise ValueError("rendered stream upstream")
        if not any(re.search(rf"(?m)^\s*listen\s+(?:\[::\]:)?{port}(?:\s|;)", b) and "proxy_pass $edge_stream_" in b for b in servers):
            raise ValueError("rendered stream listener")
        return []
    candidates = [b for b in servers if re.search(r"(?m)^\s*server_name\s+" + re.escape(name) + r";", b) and "ssl_certificate " in b]
    if len(candidates) != 1:
        raise ValueError("rendered TLS site")
    site = candidates[0]
    if mode == "rpc":
        pools = list(blocks(sites, "upstream edge_rpc_pool"))
        if len(pools) != 1:
            raise ValueError("rendered RPC pool")
        policy = "max_fails=0"
        if "edge_rpc_old_tx" in sites or "$edge_rpc_target" in sites:
            require_directive(site, "proxy_pass", "http://$edge_rpc_target")
            targets = list(blocks(sites, r"map \$http_upgrade \$edge_rpc_target"))
            helpers = list(blocks(sites, "upstream edge_rpc_old_tx"))
            backups = [b for b in servers if re.search(r"(?m)^\s*listen 127\.0\.0\.1:18691;", b)]
            if len(targets) != 1 or len(helpers) != 1 or len(backups) != 1:
                raise ValueError("rendered RPC helper")
            require_directive(targets[0], "default", "edge_rpc_pool")
            require_directive(targets[0], "''", "edge_rpc_old_tx")
            require_directive(helpers[0], "server 127.0.0.1:18690", "max_fails=0")
            require_directive(helpers[0], "server 127.0.0.1:18691", "backup")
            require_directive(backups[0], "proxy_pass", "http://edge_rpc_pool")
            require_directive(site, "proxy_next_upstream", "error timeout http_502 http_503 http_504")
            require_directive(site, "proxy_next_upstream_tries", "0")
            direct = backups[0]
        else:
            require_directive(site, "proxy_pass", "http://edge_rpc_pool")
            if "max_fails=2 fail_timeout=10s" in pools[0]:
                policy = "max_fails=2 fail_timeout=10s"
            direct = site
        if policy == "max_fails=0":
            require_directive(direct, "proxy_next_upstream", "http_503 non_idempotent")
            require_directive(direct, "proxy_next_upstream_tries", "0")
            require_directive(direct, "proxy_next_upstream_timeout", "12s")
        logged = "log_format edge_rpc_door " in sites or "upstream edge_rpc_member_" in sites
        if logged:
            if direct == site:
                raise ValueError("unexpected RPC log")
            log = "/var/log/nginx/edge-rpc-pool.log "
            require_directive(direct, "access_log", log + "edge_rpc_pool buffer=32k flush=5s")
            formats = [line for line in sites.splitlines() if line.startswith("log_format edge_rpc_")]
            if formats != ["log_format edge_rpc_door '$time_iso8601 door $edge_rpc_member $status total=$request_time connect=$upstream_connect_time first=$upstream_header_time unsent=$edge_rpc_unsent';", 'log_format edge_rpc_pool \'$time_iso8601 pool $status total=$request_time doors="$upstream_addr" states="$upstream_status" each="$upstream_response_time"\';']:
                raise ValueError("rendered RPC log formats")
        members = []
        rows = re.findall(r"(?m)^\s*server (127\.0\.0\.1:[0-9]+) " + policy + r"( down)?; # (" + DNS + r")\s*$", pools[0])
        if len(rows) != len(re.findall(r"(?m)^\s*server\s", pools[0])):
            raise ValueError("invalid RPC pool member")
        for address, down, host in rows:
            hops = [b for b in servers if re.search(r"(?m)^\s*listen " + re.escape(address) + r";", b)]
            if len(hops) != 1:
                raise ValueError("RPC member hop")
            hop = hops[0]
            target = "https://$edge_rpc_member"
            if logged:
                require_directive(hop, "access_log", log + "edge_rpc_door buffer=32k flush=5s")
                upstream_name = "edge_rpc_member_" + address.split(":")[1]
                group = list(blocks(sites, "upstream " + upstream_name))
                if len(group) > 1:
                    raise ValueError("ambiguous RPC upstream")
                if group:
                    lines = [line.strip() for line in group[0].strip().splitlines()]
                    if len(lines) < 3 or lines[-2:] != ["keepalive 8;", "keepalive_timeout 30s;"]:
                        raise ValueError("RPC upstream keepalive")
                    for line in lines[:-2]:
                        match = re.fullmatch(r"server ([0-9.]+):443 max_fails=0; # " + re.escape(host), line)
                        if not match or str(ipaddress.IPv4Address(match[1])) != match[1]:
                            raise ValueError("invalid RPC upstream")
                    target = "https://" + upstream_name
            for key, value in (("set", "$edge_rpc_member " + host), ("proxy_pass", target), ("proxy_ssl_name", host), ("proxy_ssl_server_name", "on"), ("proxy_ssl_verify", "on"), ("proxy_set_header Host", host), ("proxy_ssl_trusted_certificate", "/etc/ssl/certs/ca-certificates.crt")):
                require_directive(hop, key, value)
            if not down:
                members.append(host)
        if not members:
            raise ValueError("RPC pool has no active member")
        return members
    tls = kind == "railway" or sni != "-"
    identity = upstream.rsplit(":", 1)[0] if sni == "-" else sni
    host_header = identity if kind == "railway" else name
    require_directive(site, "set", "$edge_upstream " + upstream)
    require_directive(site, "proxy_pass", ("https" if tls else "http") + "://$edge_upstream")
    require_directive(site, "proxy_set_header Host", host_header)
    if tls:
        for key, value in (("proxy_ssl_name", identity), ("proxy_ssl_server_name", "on"), ("proxy_ssl_verify", "on"), ("proxy_ssl_trusted_certificate", "/etc/layerx/ca.crt" if kind == "box" else "/etc/ssl/certs/ca-certificates.crt")):
            require_directive(site, key, value)
    elif re.search(r"(?m)^\s*proxy_ssl_", site):
        raise ValueError("unexpected upstream TLS")
    return []


def main():
    try:
        text = sys.stdin.read()
        manifest, sites = text.split("@@sites", 1)
        rows = manifest_rows(manifest)
        if len(sys.argv) == 1:
            for row in rows:
                route_contract(row, sites)
                print(" ".join(row))
        else:
            row = next(row for row in rows if row[0] == sys.argv[1] and row[3] == sys.argv[2])
            print("\n".join(route_contract(row, sites)))
    except (ValueError, StopIteration) as error:
        sys.exit("edge contract: " + str(error))


if __name__ == "__main__":
    main()
