#!/usr/bin/python3 -I
"""Canopy external adapter on a dedicated Proxmox node. See docs/worker-pool-templates.md."""

import hashlib
import json
import re
import subprocess
import sys
import time
import uuid
from pathlib import Path

# Operator allowlist. Reserve VMIDs 100000000 through 199999999 on this cluster.
TEMPLATE = "9000"
POOL = "proxmox"
WORKER = "/usr/local/bin/canopy-worker"
CONFIG = "/home/canopy/.config/canopy/worker.json"


def qm(*args, data="", timeout=15):
    return subprocess.run(
        ["/usr/sbin/qm", *args],
        input=data,
        text=True,
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
        timeout=timeout,
        check=True,
    ).stdout


class Allocation:
    def __init__(self, request):
        if request["version"] == 2:
            sys.path.insert(0, str(Path(__file__).resolve().parent))
            from pool_network import validate

            validate(request, managed=False)
        elif request["version"] != 1 or "tailscale" in request:
            raise ValueError("Unsupported protocol")
        if request["poolId"] != POOL or request["image"] != TEMPLATE:
            raise ValueError("Unexpected template")
        self.request = request
        job = str(uuid.UUID(request["resource"]))
        self.name = f"canopy-{job}"
        digest = hashlib.sha256(self.name.encode()).hexdigest()
        self.vmid = str(100_000_000 + int(digest, 16) % 100_000_000)

    def state(self):
        rows = [line.split() for line in qm("list").splitlines() if line.strip()]
        if not rows or rows[0][:2] != ["VMID", "NAME"]:
            raise ValueError("Invalid inventory")
        row = next((item for item in rows[1:] if item[0] == self.vmid), None)
        if not row:
            return "missing"
        # A hash collision or reused VMID must never give access to another VM.
        if row[1] != self.name:
            raise ValueError("Unexpected VM name")
        config = qm("config", self.vmid).splitlines()
        if f"name: {self.name}" not in config or "template: 1" in config:
            raise ValueError("Unexpected owner")
        if any(line.startswith("lock:") for line in config):
            return "pending"
        return row[2] if row[2] in ("running", "stopped") else "pending"

    def guest(self, *args, data="", timeout=40):
        flags = ["--pass-stdin", "1"] if data else []
        result = json.loads(qm(
            "guest", "exec", self.vmid, "--synchronous", "1", "--timeout", str(timeout), *flags,
            "--", *args, data=data, timeout=timeout + 10,
        ))
        if not result.get("exited") or result.get("exitcode") != 0:
            raise ValueError("Guest command failed")

    def connect(self):
        from pool_network import VM_NETWORK

        if self.state() != "running":
            raise ValueError("VM unavailable")
        self.guest(*VM_NETWORK, data=json.dumps(self.request["tailscale"]) + "\n", timeout=65)

    def check_template(self):
        config = qm("config", TEMPLATE).splitlines()
        if "template: 1" not in config or any(line.startswith("lock:") for line in config):
            raise ValueError("Template unavailable")

    def start(self, provision):
        state = self.state()
        if state == "missing":
            if not provision:
                raise ValueError("Original disk unavailable")
            self.check_template()
            qm("clone", TEMPLATE, self.vmid, "--name", self.name, "--full", "1", timeout=95)
            state = self.state()
        if state == "stopped":
            qm(
                "set", self.vmid, "--sockets", "1", "--cores", str(self.request["cpus"]),
                "--memory", str(self.request["memoryMb"]), "--agent", "enabled=1", "--onboot", "0",
            )
            qm("start", self.vmid, timeout=30)
        elif state != "running":
            raise ValueError("VM unavailable")
        deadline = time.monotonic() + 60
        while True:
            try:
                qm("agent", self.vmid, "ping", timeout=5)
                break
            except (subprocess.CalledProcessError, subprocess.TimeoutExpired):
                if time.monotonic() >= deadline:
                    raise
                time.sleep(2)
        if self.state() != "running":
            raise ValueError("VM did not start")
        # A guest-side fallback if the gateway goes away. Keep an existing deadline on retry.
        self.guest(
            "/bin/sh", "-ec",
            'systemctl is-active --quiet canopy-pool-timeout.timer || '
            'systemd-run --unit=canopy-pool-timeout --on-active="$1" /usr/bin/systemctl poweroff',
            "deadline", f'{self.request["ttlMinutes"]}min',
        )
        if not provision and "tailscale" in self.request:
            self.connect()
            self.guest("/usr/bin/systemctl", "start", "canopy-worker.service")

    def enroll(self):
        args = [WORKER, "enroll", "--gateway", self.request["gatewayUrl"], "--config", CONFIG]
        if self.request["fingerprint"]:
            args += ["--fingerprint", self.request["fingerprint"]]
        if "tailscale" in self.request:
            self.connect()
            args.append("--fixed-route")
        if self.state() != "running":
            raise ValueError("VM unavailable")
        self.guest("/usr/sbin/runuser", "-u", "canopy", "--", *args, data=self.request["token"] + "\n")
        if "tailscale" in self.request:
            self.guest("/usr/bin/systemctl", "start", "canopy-worker.service")
        else:
            self.guest("/usr/bin/systemctl", "enable", "--now", "canopy-worker.service")

    def stop(self, destroy):
        state = self.state()
        if state == "missing":
            return
        if state == "running":
            qm("shutdown", self.vmid, "--timeout", "60", timeout=70)
        if self.state() != "stopped":
            raise ValueError("VM not stopped")
        if destroy:
            qm("destroy", self.vmid, timeout=70)
            if self.state() != "missing":
                raise ValueError("VM still present")


def main(request):
    job = Allocation(request)
    action = request["action"]
    if action == "probe":
        job.check_template()
    elif action == "inspect":
        print(json.dumps({"state": job.state()}))
    elif action in ("create", "start"):
        job.start(action == "create")
    elif action == "enroll":
        job.enroll()
    elif action in ("stop", "destroy"):
        job.stop(action == "destroy")
    else:
        raise ValueError("Unknown action")


if __name__ == "__main__":
    try:
        main(json.load(sys.stdin))
    except Exception:
        # Never pass CLI output, input fragments or exception details to the caller.
        sys.exit(1)
