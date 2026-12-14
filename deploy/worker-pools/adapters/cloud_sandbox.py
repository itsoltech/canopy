"""Non-interactive worker commands shared by managed sandbox providers."""

import re

from cloud_vm import require

HOME = "/home/canopy"
WORKER = "/usr/local/bin/canopy-worker"
CONFIG = HOME + "/.config/canopy/worker.json"
START = [WORKER, "run", "--config", CONFIG]


def enrollment(request):
    origin = request["gatewayUrl"]
    pin = request["fingerprint"]
    token = request["token"]
    require(token and token.isprintable() and not any(char.isspace() for char in token))
    require(re.fullmatch(r"https://(?:[a-zA-Z0-9.-]+|\[[a-fA-F0-9:]+\])(?::[0-9]{1,5})?", origin))
    require(not pin or re.fullmatch(r"[a-f0-9]{64}", pin))
    args = [WORKER, "enroll", "--config", CONFIG, "--gateway", origin]
    if pin:
        args += ["--fingerprint", pin]
    return args, token + "\n"
