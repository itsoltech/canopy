"""Shared types for Canopy private VM providers."""

import json
import os
import re
import secrets
import stat
from dataclasses import dataclass, field
from pathlib import Path

COMMON = ("image", "size", "cpus", "memoryMb", "ttlMinutes")
SETTINGS = {
    "ec2": {"account", "region", "subnet", "securityGroup", "networkCidr"},
    "hetzner": {"location", "network", "networkCidr", "sshKey"},
    "daytona": {"project", "region", "diskGiB"},
    "e2b": {"build"},
}
CREDENTIALS = {
    "ec2": {"accessKeyId", "secretAccessKey", "identity", "knownHosts"},
    "hetzner": {"apiKey", "identity", "knownHosts"},
    "daytona": {"apiKey"},
    "e2b": {"apiKey"},
}


@dataclass(frozen=True)
class Machine:
    id: str
    state: str
    address: str | None = None


class Rejected(Exception):
    """The provider definitively rejected creation before allocating a VM."""


def require(condition):
    if not condition:
        raise ValueError("Invalid cloud pool configuration or resource")


def private_file(path: Path):
    info = path.lstat()
    require(stat.S_ISREG(info.st_mode) and info.st_uid in (0, os.geteuid()) and not info.st_mode & 0o077)
    return path


def managed_config(request):
    managed = request["managed"]
    require(managed.keys() == {"infrastructure", "settings", "credentials"})
    provider = managed["infrastructure"]
    settings = managed["settings"]
    credentials = managed["credentials"]
    require(provider in SETTINGS and settings.keys() == SETTINGS[provider])
    require(
        all(isinstance(value, str) and value.strip() and value.isprintable() for value in settings.values())
    )
    required = CREDENTIALS[provider]
    optional = {"sessionToken"} if provider == "ec2" else set()
    require(required <= credentials.keys() <= required | optional)
    for key, value in credentials.items():
        require(isinstance(value, str) and value.strip() and "\0" not in value)
        if key not in ("identity", "knownHosts"):
            require(re.fullmatch(r"[!-~]+", value))
    # Keep secrets out of the public configuration and its durable digest.
    config = {"provider": provider, **settings, **{key: request[key] for key in COMMON}}
    if provider == "e2b":
        require(re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9._-]*", config["image"]))
    for key in ("network", "diskGiB"):
        if key in config:
            require(re.fullmatch(r"[1-9][0-9]*", config[key]))
            config[key] = int(config[key])
    return config, credentials


@dataclass(frozen=True)
class Job:
    pool: str
    resource: str
    config: dict
    directory: Path
    nonce: str
    credentials: dict[str, str] | None = field(default=None, repr=False)

    @classmethod
    def from_request(cls, request, directory):
        if "managed" in request:
            config, credentials = managed_config(request)
        else:
            config = json.loads(private_file(directory / "pool.json").read_bytes())
            require(all(config[key] == request[key] for key in COMMON))
            credentials = None
        require(type(config["ttlMinutes"]) is int and 5 <= config["ttlMinutes"] <= 1440)
        return cls(
            request["poolId"], request["resource"], config, directory, secrets.token_hex(16), credentials
        )

    def api_token(self):
        if self.credentials is not None:
            return self.credentials["apiKey"]
        token = private_file(self.directory / "token").read_text().strip()
        require(token)
        return token

    @property
    def use_ssh(self):
        return self.config["provider"] in ("ec2", "hetzner")

    @property
    def name(self):
        return f"canopy-{self.resource}"

    @property
    def labels(self):
        return {"canopy-job": self.resource, "canopy-pool": self.pool, "canopy-allocation": self.nonce}

    def check_labels(self, labels):
        require(all(labels.get(key) == value for key, value in self.labels.items()))
