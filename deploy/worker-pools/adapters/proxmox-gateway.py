#!/usr/bin/python3 -I
"""Forward managed pool requests to the fixed adapter on a Proxmox node."""

import ipaddress
import json
import os
import re
import subprocess
import sys
from contextlib import contextmanager


@contextmanager
def ssh_file(value):
    if not value.strip() or "\0" in value:
        raise ValueError("Missing SSH credential")
    with os.fdopen(os.memfd_create("canopy-ssh"), "wb") as file:
        os.fchmod(file.fileno(), 0o600)
        file.write((value.replace("\r\n", "\n").rstrip("\n") + "\n").encode())
        file.flush()
        # OpenSSH closes inherited descriptors. Keep the parent alive while it reads.
        yield f"/proc/{os.getpid()}/fd/{file.fileno()}"


def destination(settings):
    host = settings["host"]
    if ":" in host and "%" not in host:
        host = str(ipaddress.IPv6Address(host))
    elif not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9.-]{0,252}", host):
        raise ValueError("Invalid host")
    user = settings["user"]
    if not re.fullmatch(r"[a-zA-Z_][a-zA-Z0-9._-]{0,63}", user):
        raise ValueError("Invalid user")
    port = settings["port"]
    if not re.fullmatch(r"[1-9][0-9]{0,4}", port) or int(port) > 65535:
        raise ValueError("Invalid port")
    return ["-p", port, "-l", user, host]


def main(request):
    if request["version"] == 2:
        sys.path.insert(0, os.path.dirname(os.path.realpath(__file__)))
        from pool_network import validate

        validate(request)
    elif request["version"] != 1 or "tailscale" in request:
        raise ValueError("Unsupported protocol")
    managed = request["managed"]
    if (
        managed.keys() != {"infrastructure", "settings", "credentials"}
        or managed["infrastructure"] != "proxmox"
        or managed["settings"].keys() != {"host", "user", "port"}
        or managed["credentials"].keys() != {"identity", "knownHosts"}
    ):
        raise ValueError("Unexpected adapter")
    action = request["action"]
    if action not in ("probe", "inspect", "create", "enroll", "start", "stop", "destroy"):
        raise ValueError("Unknown action")
    target = destination(managed["settings"])
    credentials = managed["credentials"]
    # The hypervisor only receives the external adapter protocol, never the SSH credentials.
    fields = ("version", "action", "poolId", "resource", "image", "size", "cpus", "memoryMb", "ttlMinutes")
    if action == "enroll":
        fields += ("gatewayUrl", "fingerprint", "token")
    if "tailscale" in request:
        fields += ("tailscale",)
    message = {field: request[field] for field in fields}
    with ssh_file(credentials["identity"]) as identity, ssh_file(credentials["knownHosts"]) as hosts:
        result = subprocess.run(
            [
                "/usr/bin/ssh", "-F", "/dev/null", "-T", f"-oIdentityFile={identity}",
                "-oBatchMode=yes", "-oIdentitiesOnly=yes", "-oIdentityAgent=none",
                "-oClearAllForwardings=yes", "-oForwardAgent=no", "-oControlPath=none",
                "-oConnectTimeout=5", "-oServerAliveInterval=10", "-oServerAliveCountMax=2",
                "-oStrictHostKeyChecking=yes", "-oGlobalKnownHostsFile=/dev/null",
                "-oUpdateHostKeys=no", f"-oUserKnownHostsFile={hosts}",
                *target, "/usr/local/libexec/canopy/proxmox.py",
            ],
            env={"LANG": "C.UTF-8", "PATH": "/usr/local/bin:/usr/bin:/bin"},
            input=json.dumps(message).encode() + b"\n",
            stdout=subprocess.PIPE if "tailscale" in request else None,
            stderr=subprocess.DEVNULL,
            timeout={"probe": 28, "inspect": 14}.get(action, 178),
            check=True,
        )
        if result.stdout:
            raise ValueError("Unexpected output from Proxmox")


if __name__ == "__main__":
    try:
        main(json.load(sys.stdin))
    except Exception:
        sys.exit(1)
