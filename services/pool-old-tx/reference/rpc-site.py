"""rpc-site.py helper [members]: reads the pooled name's site as bringup-inspect renders it (stdin), writes it with our changes (stdout).
helper: calls go through the helper for old transactions (pool-old-tx, port 18690); without it, the pool directly.
members: a body up to 16 MB passes; a member that cannot be reached is passed over, and only when nothing was sent to it.
Every line must be found as expected. Else nothing is written and the exit is 1: edge.sh then keeps the site as rendered."""
import re, sys
MAP = "map $http_upgrade $edge_rpc_connection {\n\tdefault upgrade;\n\t'' '';\n}\n"
PASS = "\t\tproxy_pass http://edge_rpc_pool;\n"
NEXT = "\t\tproxy_next_upstream error timeout http_502 http_503 http_504;\n"
TRIES = "\t\tproxy_next_upstream_tries 3;\n"
TARGET = "map $http_upgrade $edge_rpc_target {\n"
HELPER = "\n" + TARGET + """	default edge_rpc_pool;
	'' edge_rpc_old_tx;
}

# The helper first; when it cannot be connected to, the pool directly. nginx never sends a POST a second time.
upstream edge_rpc_old_tx {
	server 127.0.0.1:18690 max_fails=0;
	server 127.0.0.1:18691 backup;
}

# The pool for the helper, with the same rules as the public name.
server {
	listen 127.0.0.1:18691;
	client_max_body_size 16m;

	location / {
		proxy_pass http://edge_rpc_pool;
		proxy_http_version 1.1;
		proxy_next_upstream error timeout http_502 http_503 http_504;
		proxy_next_upstream_tries 3;
		proxy_set_header X-Forwarded-For $http_x_forwarded_for;
		proxy_set_header X-Real-IP $http_x_real_ip;
		proxy_set_header Connection "";
		proxy_read_timeout 3600s;
		proxy_send_timeout 3600s;
	}
}
"""
MEMBER = re.compile(r"\tlisten (127\.0\.0\.1:187\d\d);\n(\tresolver [^\n]*\n\n)\tlocation / \{\n\t\tset \$edge_rpc_member ")
MEMBER2 = r"""	listen \1;
	client_max_body_size 16m;
	proxy_connect_timeout 5s;
	proxy_intercept_errors on;
	error_page 502 503 504 = @edge_rpc_failed;
\2	location @edge_rpc_failed {
		if ($edge_rpc_unsent) {
			return 503;
		}
		return 502;
	}

	location / {
		set $edge_rpc_member """
UNSENT = """# 1 when no TLS connection to the member was finished: the call never left this host.
map $upstream_connect_time $edge_rpc_unsent {
	default 0;
	'~^[-,: ]*$' 1;
}

"""


def change(s, what):
    if "\nupstream edge_rpc_pool {\n" not in s:
        return s  # no certificate yet: only the port 80 server
    public = s.rfind("\nserver {\n")
    n = s.count("\tserver 127.0.0.1:187")
    found = s.count(MAP), s.count(PASS), s.count(PASS, public), s.count(NEXT), s.count("edge_rpc_old_tx"), n > 0
    if found != (1, 1, 1, 1, 0, True):
        raise ValueError(f"map, proxy_pass, in the public server, retry line, helper, members: {found}")
    s = s.replace(PASS, "\t\tproxy_pass http://$edge_rpc_target;\n")
    helper = HELPER
    if "members" in what:
        s, m = MEMBER.subn(MEMBER2, s)
        if m != n:
            raise ValueError(f"{m} member servers for {n} members")
        # No member is set aside after a failure: the next one is tried in the same call, and after a short loss of all members the name answers at once.
        s, k = re.subn(r"(\tserver 127\.0\.0\.1:187\d\d max_fails=)2 fail_timeout=10s", r"\g<1>0", s)
        if k != n or s.count(TRIES) != 1:
            raise ValueError(f"{k} member lines for {n} members, tries {s.count(TRIES)}")
        s = s.replace(TRIES, "\t\tproxy_next_upstream_tries 0;\n")
        helper = helper.replace(TARGET, UNSENT + TARGET).replace(NEXT + TRIES, "\t\tproxy_next_upstream http_503 non_idempotent;\n\t\tproxy_next_upstream_tries 0;\n\t\tproxy_next_upstream_timeout 12s;\n")
    return s.replace(MAP, MAP + helper)


if __name__ == "__main__":
    if sys.argv[1:] not in (["helper"], ["helper", "members"]):
        sys.exit("rpc-site.py helper [members]")
    try:
        page = change(sys.stdin.read(), sys.argv[1:])
    except ValueError as e:
        sys.exit(f"rpc-site.py: the site is not the one this was written for, left as rendered: {e}")
    sys.stdout.write(page)
