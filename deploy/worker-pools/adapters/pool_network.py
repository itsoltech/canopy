"""Protocol v2 for managed pools. Install beside adapters that handle Tailscale."""

import ipaddress
import re
from urllib.parse import urlsplit

# Keep the detached relay in its own systemd scope after SSH or guest exec exits.
# Drop root and reset the environment without opening a new PAM login session.
VM_NETWORK = (
    "/usr/bin/systemd-run", "--quiet", "--scope",
    "/usr/bin/setpriv", "--reuid=canopy", "--regid=canopy", "--init-groups",
    "--reset-env", "--no-new-privs", "--", "/usr/local/bin/canopy-worker", "pool-network",
)


def require(condition):
    if not condition:
        raise ValueError("Invalid pool network request")


def validate(request, *, managed=True, guest=False):
    require(type(request["version"]) is int and request["version"] == 2)
    action = request["action"]
    fields = {"version", "action", "resource", "ttlMinutes"}
    if guest:
        # Distinct SSH commands prevent an old guest from ignoring the network requirement.
        require(action in ("network-create", "network-enroll", "network-start"))
        action = action[len("network-"):]
    else:
        require(action in ("probe", "create", "enroll", "start", "stop", "inspect", "destroy"))
        fields.update(("poolId", "image", "size", "cpus", "memoryMb"))
        if managed:
            fields.add("managed")
    if action == "enroll":
        fields.update(("gatewayUrl", "fingerprint", "token"))
    if action in ("enroll", "start"):
        fields.add("tailscale")
    require(request.keys() == fields)
    if "tailscale" not in request:
        return

    route = request["tailscale"]
    require(isinstance(route, dict) and route.keys() == {"key", "gatewayUrl", "fingerprint"})
    require(all(isinstance(value, str) for value in route.values()))
    require(re.fullmatch(r"tskey-auth-[a-zA-Z0-9_-]{1,2048}", route["key"]))
    require(re.fullmatch(r"[a-f0-9]{64}", route["fingerprint"]))
    origin = route["gatewayUrl"]
    target = urlsplit(origin)
    require(target.hostname and "%" not in target.hostname)
    address = ipaddress.ip_address(target.hostname)
    host = str(address) if address.version == 4 else f"[{address}]"
    require(target.port and origin == f"https://{host}:{target.port}")
    require(
        address in ipaddress.ip_network("100.64.0.0/10")
        or address in ipaddress.ip_network("fd7a:115c:a1e0::/48")
    )
    if action == "enroll":
        require(request["gatewayUrl"] == "https://127.0.0.1:9443")
        require(request["fingerprint"] == route["fingerprint"])
        require(isinstance(request["token"], str) and re.fullmatch(r"[!-~]+", request["token"]))
