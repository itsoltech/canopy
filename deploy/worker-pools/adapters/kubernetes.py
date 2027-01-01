#!/usr/bin/python3 -I
"""Canopy external adapter for managed pools and operator-owned kubeconfigs."""

import base64
import json
import os
import re
import subprocess
import sys
import tempfile
import uuid
from contextlib import contextmanager
from functools import partial
from urllib.parse import urlsplit

KUBECONFIG = "/etc/canopy/worker-pool.kubeconfig"
NAMESPACE = "canopy-workers"
WORKER = "/usr/local/bin/canopy-worker"
CONFIG = "/home/canopy/.config/canopy/worker.json"
NETWORK_READY = "/run/canopy/network.ready"
SECURITY = {"allowPrivilegeEscalation": False, "capabilities": {"drop": ["ALL"]}}
VOLUME = {"accessModes": ["ReadWriteOnce"], "resources": {"requests": {"storage": "20Gi"}}}


def managed_config(managed):
    settings = managed["settings"]
    credentials = managed["credentials"]
    if (
        managed.keys() != {"infrastructure", "settings", "credentials"}
        or managed["infrastructure"] != "kubernetes"
        or settings.keys() != {"namespace", "server"}
        or credentials.keys() != {"apiKey", "caCertificate"}
    ):
        raise ValueError("Unexpected cluster configuration")
    namespace = settings["namespace"]
    if not re.fullmatch(r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?", namespace):
        raise ValueError("Invalid namespace")
    server = settings["server"]
    if not re.fullmatch(r"https://(?:[a-zA-Z0-9.-]+|\[[a-fA-F0-9:.]+\])(?::[0-9]{1,5})?/?", server):
        raise ValueError("Expected HTTPS origin")
    if urlsplit(server).port == 0:
        raise ValueError("Invalid port")
    ca = credentials["caCertificate"].strip()
    token = credentials["apiKey"]
    if not ca.startswith("-----BEGIN CERTIFICATE-----") or not re.fullmatch(r"[!-~]+", token):
        raise ValueError("Missing or invalid credentials")
    # Never load a supplied kubeconfig. Only these fields can come from the pool.
    cluster = {"server": server, "certificate-authority-data": base64.b64encode(ca.encode()).decode()}
    context = {"cluster": "pool", "user": "pool", "namespace": namespace}
    return namespace, {
        "kind": "Config",
        "apiVersion": "v1",
        "current-context": "pool",
        "contexts": [{"name": "pool", "context": context}],
        "clusters": [{"name": "pool", "cluster": cluster}],
        "users": [{"name": "pool", "user": {"token": token}}],
    }


@contextmanager
def cluster(request):
    if "managed" not in request:
        yield NAMESPACE, partial(kubectl, KUBECONFIG, NAMESPACE)
        return
    namespace, config = managed_config(request["managed"])
    with os.fdopen(os.memfd_create("canopy-kubeconfig"), "wb") as file:
        fd = file.fileno()
        os.fchmod(fd, 0o600)
        file.write(json.dumps(config).encode())
        file.flush()
        # Isolate kubectl discovery and HTTP caches between clusters and credentials.
        with tempfile.TemporaryDirectory(dir="/dev/shm") as home:
            env = {"LANG": "C.UTF-8", "PATH": "/usr/local/bin:/usr/bin:/bin", "HOME": home}
            yield namespace, partial(kubectl, f"/proc/self/fd/{fd}", namespace, env=env, pass_fds=(fd,))


def kubectl(config, namespace, *args, data="", timeout=30, env=None, pass_fds=()):
    return subprocess.run(
        ["kubectl", "--kubeconfig", config, "--namespace", namespace, *args],
        env=env,
        pass_fds=pass_fds,
        text=True,
        input=data,
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
        timeout=timeout,
        check=True,
    ).stdout


class Allocation:
    def __init__(self, request, namespace, client):
        self.kubectl = client
        self.request = request
        self.job = str(uuid.UUID(request["resource"]))
        self.name = f"canopy-{self.job}"
        self.labels = {"canopy.dev/job": self.job, "canopy.dev/pool": request["poolId"]}
        self.metadata = {"name": self.name, "namespace": namespace, "labels": self.labels}

    def get(self, kind):
        data = self.kubectl("get", kind, self.name, "--ignore-not-found", "-o", "json")
        if not data:
            return None
        obj = json.loads(data)
        labels = obj["metadata"].get("labels", {})
        if any(labels.get(key) != value for key, value in self.labels.items()):
            raise ValueError("Unexpected owner")
        return obj

    def create(self, kind, spec, *, dry_run=False):
        manifest = {"apiVersion": "v1", "kind": kind, "metadata": self.metadata, "spec": spec}
        flags = ["--dry-run=server"] if dry_run else []
        self.kubectl("create", *flags, "-f", "-", data=json.dumps(manifest), timeout=12 if dry_run else 30)

    def probe(self):
        spec = self.pod_spec()
        self.create("PersistentVolumeClaim", VOLUME, dry_run=True)
        self.create("Pod", spec, dry_run=True)

    def remove(self, kind):
        if self.get(kind):
            self.kubectl("delete", kind, self.name, "--ignore-not-found", "--wait", "--timeout=60s", timeout=70)

    def state(self, *, verify_worker=False):
        volume = self.get("pvc")
        pod = self.get("pod")
        if not volume:
            if pod:
                raise ValueError("Worker volume missing")
            return "missing"
        if volume["metadata"].get("deletionTimestamp"):
            return "pending"
        if not pod:
            return "stopped"
        if pod["metadata"].get("deletionTimestamp"):
            return "pending"
        phase = pod.get("status", {}).get("phase")
        if phase in ("Succeeded", "Failed"):
            return "stopped"
        if phase == "Running":
            if verify_worker:
                spec = pod["spec"]
                worker = next(container for container in spec["containers"] if container["name"] == "worker")
                uid = worker.get("securityContext", {}).get("runAsUser", spec["securityContext"]["runAsUser"])
                expected = self.pod_spec()["containers"][0]
                if uid != 10001 or worker["image"] != expected["image"] or worker["command"] != expected["command"]:
                    raise ValueError("Unexpected worker container")
            return "running"
        return "pending"

    def pod_spec(self):
        image = self.request["image"]
        if not re.fullmatch(r"[a-z0-9][a-z0-9._:/-]*@sha256:[a-f0-9]{64}", image):
            raise ValueError("Pin the worker image by digest")
        limits = {"cpu": str(self.request["cpus"]), "memory": f'{self.request["memoryMb"]}Mi'}
        container = {"image": image, "securityContext": SECURITY, "resources": {"limits": limits}}
        # Enrollment creates an empty config before RPC. Only its successful exit sets the marker.
        boot = f'while ! test -f {CONFIG}.ready; do sleep 1; done; '
        volumes = [{"name": "state", "persistentVolumeClaim": {"claimName": self.name}}]
        mounts = [
            {"name": "state", "subPath": "home", "mountPath": "/home/canopy"},
            {"name": "state", "subPath": "workspace", "mountPath": "/workspace"},
        ]
        if self.request["version"] == 2:
            # Enrollment persists on the PVC. Network readiness belongs only to this Pod.
            volumes.append({"name": "network", "emptyDir": {"medium": "Memory"}})
            mounts.append({"name": "network", "mountPath": "/run/canopy"})
            boot += f'while ! test -f {NETWORK_READY}; do sleep 1; done; '
        boot += f'exec {WORKER} run --config {CONFIG}'
        return {
            "automountServiceAccountToken": False,
            "enableServiceLinks": False,
            "restartPolicy": "Never",
            "activeDeadlineSeconds": self.request["ttlMinutes"] * 60,
            "securityContext": {
                "runAsNonRoot": True, "runAsUser": 10001, "runAsGroup": 10001,
                "fsGroup": 10001, "seccompProfile": {"type": "RuntimeDefault"},
            },
            "volumes": volumes,
            "initContainers": [{
                **container,
                "name": "prepare",
                "command": ["/bin/sh", "-ec", "umask 077; mkdir -p /state/home /state/workspace"],
                "volumeMounts": [{"name": "state", "mountPath": "/state"}],
            }],
            "containers": [{
                **container,
                "name": "worker",
                "workingDir": "/workspace",
                "env": [{"name": "HOME", "value": "/home/canopy"}],
                "command": ["/bin/sh", "-ec", boot],
                "volumeMounts": mounts,
            }],
        }

    def start(self, provision):
        spec = self.pod_spec()
        state = self.state()
        if state == "missing":
            if not provision:
                raise ValueError("Cannot resume without the original disk")
            self.create("PersistentVolumeClaim", VOLUME)
        if state == "stopped":
            self.remove("pod")
        if state in ("missing", "stopped"):
            self.create("Pod", spec)
        self.kubectl("wait", "pod", self.name, "--for=condition=Ready", "--timeout=90s", timeout=100)
        if "tailscale" in self.request:
            self.connect(resume=True)
        elif self.state() != "running":
            raise ValueError("Worker unavailable")

    def connect(self, *, resume):
        if self.state(verify_worker=True) != "running":
            raise ValueError("Worker unavailable")
        check = f'test -f {CONFIG}.ready && test -s {CONFIG} && ' if resume else ""
        self.kubectl(
            "exec", "-i", self.name, "-c", "worker", "--", "/bin/sh", "-ec",
            f'{check}{WORKER} pool-network && touch {NETWORK_READY}',
            data=json.dumps(self.request["tailscale"]) + "\n", timeout=65,
        )

    def enroll(self):
        fixed = "tailscale" in self.request
        if fixed:
            self.connect(resume=False)
        if self.state(verify_worker=fixed) != "running":
            raise ValueError("Worker unavailable")
        args = [WORKER, "enroll", "--gateway", self.request["gatewayUrl"], "--config", CONFIG]
        if self.request["fingerprint"]:
            args += ["--fingerprint", self.request["fingerprint"]]
        if fixed:
            args.append("--fixed-route")
        self.kubectl(
            "exec", "-i", self.name, "-c", "worker", "--", "/bin/sh", "-ec",
            f'"$@" && touch {CONFIG}.ready', "enroll", *args,
            data=self.request["token"] + "\n", timeout=45,
        )


def run(job, action):
    if action == "probe":
        job.probe()
    elif action == "inspect":
        print(json.dumps({"state": job.state()}))
    elif action in ("create", "start"):
        job.start(action == "create")
    elif action == "enroll":
        job.enroll()
    elif action in ("stop", "destroy"):
        job.remove("pod")
        if action == "destroy":
            job.remove("pvc")
    else:
        raise ValueError("Unknown action")


def main(request):
    if request["version"] == 2:
        sys.path.insert(0, os.path.dirname(os.path.realpath(__file__)))
        from pool_network import validate

        validate(request)
    elif request["version"] != 1 or "tailscale" in request:
        raise ValueError("Unsupported protocol")
    with cluster(request) as (namespace, client):
        run(Allocation(request, namespace, client), request["action"])


if __name__ == "__main__":
    try:
        main(json.load(sys.stdin))
    except Exception:
        # Never pass CLI output, input fragments or exception details to the caller.
        sys.exit(1)
