#!/usr/bin/python3 -I
"""Forced SSH command on a clean Canopy VM. Never install the provider credentials here."""

import fcntl
import json
import os
import re
import subprocess
import sys
import uuid
from pathlib import Path

STATE = Path("/var/lib/canopy-pool")
CONFIG = "/home/canopy/.config/canopy/worker.json"
WORKER = "/usr/local/bin/canopy-worker"
SERVICE = "canopy-worker.service"
TIMER = "canopy-pool-timeout"


def run(*command, data="", check=True):
    return subprocess.run(
        command,
        input=data.encode(),
        env={"LANG": "C.UTF-8", "PATH": "/usr/local/bin:/usr/bin:/bin", "HOME": "/root"},
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        check=check,
        timeout=40,
    ).returncode


def require(condition):
    if not condition:
        raise ValueError("Invalid guest operation")


def deadline(minutes):
    if run("/usr/bin/systemctl", "is-active", "--quiet", TIMER + ".timer", check=False):
        run(
            "/usr/bin/systemd-run",
            "--unit=" + TIMER,
            f"--on-boot={minutes}min",
            "--timer-property=AccuracySec=1s",
            "/usr/bin/systemctl",
            "poweroff",
        )


def enroll(message):
    token = message["token"]
    origin = message["gatewayUrl"]
    pin = message["fingerprint"]
    require(token and token.isprintable() and not any(char.isspace() for char in token))
    require(re.fullmatch(r"https://(?:[a-zA-Z0-9.-]+|\[[a-fA-F0-9:]+\])(?::[0-9]{1,5})?", origin))
    require(not pin or re.fullmatch(r"[a-f0-9]{64}", pin))
    args = [WORKER, "enroll", "--config", CONFIG, "--gateway", origin]
    if pin:
        args += ["--fingerprint", pin]
    require(not Path(CONFIG).exists())
    # A failed or interrupted enrollment is never replayed, even after reboot.
    (STATE / "attempted").touch(exist_ok=False)
    run("/usr/sbin/runuser", "-u", "canopy", "--", *args, data=token + "\n")
    run("/usr/bin/systemctl", "enable", "--now", SERVICE)
    (STATE / "enrolled").touch(exist_ok=False)


def handle(message):
    action = message["action"]
    minutes = message["ttlMinutes"]
    resource = message["resource"]
    require(str(uuid.UUID(resource)) == resource and type(minutes) is int and 5 <= minutes <= 1440)
    owner = STATE / "owner"
    identity = f"{resource} {minutes}"
    if action == "create":
        require(not (STATE / "attempted").exists() and not Path(CONFIG).exists())
        if not owner.exists():
            owner.write_text(identity)
    require(owner.read_text() == identity)
    if action == "enroll":
        run("/usr/bin/systemctl", "is-active", "--quiet", TIMER + ".timer")
        enroll(message)
    elif action == "start":
        require((STATE / "enrolled").exists() and Path(CONFIG).is_file())
        deadline(minutes)
        run("/usr/bin/systemctl", "start", SERVICE)
    elif action == "create":
        deadline(minutes)
    else:
        raise ValueError("Invalid action")


def main():
    os.umask(0o077)
    STATE.mkdir(mode=0o700, exist_ok=True)
    lock = os.open(STATE, os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        handle(json.load(sys.stdin))
    finally:
        os.close(lock)


if __name__ == "__main__":
    with open(os.devnull, "w") as sink:
        os.dup2(sink.fileno(), sys.stderr.fileno())
    main()
