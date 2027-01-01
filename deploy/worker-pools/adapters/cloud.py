#!/usr/bin/python3 -I
"""Canopy external VM adapter. See docs/worker-pool-cloud.md."""

import fcntl
import hashlib
import ipaddress
import json
import os
import re
import signal
import stat
import subprocess
import sys
import time
import uuid
from contextlib import ExitStack, contextmanager
from dataclasses import replace
from pathlib import Path

# Isolated Python omits the script directory. Load only operator-installed siblings.
sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from cloud_vm import Job, Machine, Rejected, private_file, require

CONFIG = Path("/etc/canopy/worker-pools")
STATE = Path("/var/lib/canopy/worker-pools")
ENV = {"LANG": "C.UTF-8", "PATH": "/usr/local/bin:/usr/bin:/bin"}


def provider(job):
    if job.config["provider"] == "ec2":
        from aws_ec2 import EC2

        return EC2(job)
    if job.config["provider"] == "hetzner":
        from hetzner import Hetzner

        return Hetzner(job)
    if job.config["provider"] == "e2b":
        from e2b_pool import E2B

        return E2B(job)
    if job.config["provider"] == "daytona":
        from daytona_pool import DaytonaPool

        return DaytonaPool(job)
    raise ValueError("Invalid provider")


@contextmanager
def ssh_files(job):
    if job.credentials is None:
        yield private_file(job.directory / "identity"), private_file(job.directory / "known_hosts")
        return
    with ExitStack() as stack:
        paths = []
        for key in ("identity", "knownHosts"):
            fd = os.memfd_create("canopy-ssh", os.MFD_CLOEXEC)
            stream = stack.enter_context(os.fdopen(fd, "wb"))
            os.fchmod(fd, 0o600)
            stream.write((job.credentials[key].replace("\r\n", "\n").rstrip("\n") + "\n").encode())
            stream.flush()
            # OpenSSH closes inherited descriptors. Keep these open in the parent until it exits.
            paths.append(Path(f"/proc/{os.getpid()}/fd/{fd}"))
        yield paths


def plan(job, api):
    if not job.use_ssh:
        return api.plan()
    network = ipaddress.IPv4Network(job.config["networkCidr"])
    require(
        any(
            network.subnet_of(ipaddress.IPv4Network(base))
            for base in ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16")
        )
    )
    with ssh_files(job) as paths:
        require(all(os.access(path, os.R_OK) for path in paths))
    return api.plan()


def ssh(job: Job, vm: Machine, action, request):
    require(vm.state == "running")
    address = ipaddress.IPv4Address(vm.address)
    require(address in ipaddress.IPv4Network(job.config["networkCidr"]))
    alias = f"{job.resource}.{vm.id}.canopy"
    message = {"action": action, "resource": job.resource, "ttlMinutes": request["ttlMinutes"]}
    if action == "enroll":
        message.update({key: request[key] for key in ("gatewayUrl", "fingerprint", "token")})
    if request["version"] == 2:
        message.update(version=2, action="network-" + action)
        if action in ("start", "enroll"):
            message["tailscale"] = request["tailscale"]
    with ssh_files(job) as (key, hosts):
        run_ssh(address, alias, key, hosts, message)


def run_ssh(address, alias, key, hosts, message):
    subprocess.run(
        [
            "/usr/bin/ssh",
            "-F",
            "/dev/null",
            "-T",
            f"-oIdentityFile={key}",
            "-oBatchMode=yes",
            "-oIdentitiesOnly=yes",
            "-oIdentityAgent=none",
            "-oClearAllForwardings=yes",
            "-oForwardAgent=no",
            "-oConnectTimeout=5",
            "-oStrictHostKeyChecking=yes",
            "-oGlobalKnownHostsFile=/dev/null",
            "-oUpdateHostKeys=no",
            f"-oUserKnownHostsFile={hosts}",
            f"-oHostKeyAlias={alias}",
            f"root@{address}",
            "/usr/local/libexec/canopy/cloud_guest.py",
        ],
        env=ENV,
        input=json.dumps(message).encode() + b"\n",
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        check=True,
        timeout={"enroll": 60, "network-enroll": 125, "network-start": 80}.get(message["action"], 12),
    )


class Allocation:
    """One locked, persistent record per UUID, including ambiguous launches and cancellations."""

    def __init__(self, request, job, directory, lock):
        self.request = request
        self.lock = lock
        self.path = directory / "record.json"
        digest = hashlib.sha256(json.dumps(job.config, sort_keys=True).encode()).hexdigest()
        if self.path.exists():
            self.record = json.loads(private_file(self.path).read_bytes())
            require(self.record["config"] == digest and self.record["resource"] == request["resource"])
        else:
            self.record = {
                "resource": request["resource"],
                "config": digest,
                "phase": "new",
                "nonce": job.nonce,
                "id": None,
                "seen": False,
            }
        self.job = replace(job, nonce=self.record["nonce"])
        self.api = provider(self.job)
        self.deadline = time.monotonic() + 135

    def save(self, **fields):
        self.record.update(fields)
        temporary = self.path.with_suffix(".tmp")
        with temporary.open("w") as stream:
            json.dump(self.record, stream)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temporary, self.path)
        os.fsync(self.lock)

    def inspect(self):
        if self.record["phase"] == "deleted":
            return Machine("", "missing")
        expected = self.record["id"]
        vm = self.api.find(expected)
        if vm is None:
            # One empty inventory after a timeout is not proof that creation failed.
            unknown = self.record["phase"] in ("launching", "deleting") and not self.record["seen"]
            action = self.record.get("create_action")
            if not (unknown and expected and action and self.api.create_failed(expected, action)):
                return Machine("", "pending" if unknown else "missing")
            # Persist the terminal observation even if the provider later expires the action.
            vm = Machine(expected, "missing")
        require(self.record["phase"] not in ("new", "rejected"))
        require(not expected or expected == vm.id)
        if not expected or (vm.state != "pending" and not self.record["seen"]):
            self.save(id=vm.id, seen=vm.state != "pending")
        return vm

    def pause(self):
        if time.monotonic() >= self.deadline:
            raise TimeoutError
        time.sleep(3)

    def create(self):
        require(self.record["phase"] in ("new", "launching", "created"))
        if self.record["phase"] == "new":
            require(self.inspect().state == "missing")
            launch_plan = plan(self.job, self.api)
            self.save(phase="launching")
            try:
                identity = self.api.launch(launch_plan)
            except Rejected:
                self.save(phase="rejected")
                raise
            # A lost response leaves the intent in place. Wait for discovery, never launch twice.
            if identity:
                if action := getattr(self.api, "create_action", None):
                    self.record["create_action"] = action
                self.save(id=identity)
        self.ready("create")
        self.save(phase="created")

    def guest(self, vm, action):
        require(vm.state == "running")
        if self.job.use_ssh:
            ssh(self.job, vm, action, self.request)
        else:
            self.api.guest(vm.id, action, self.request)

    def ready(self, action):
        sent = False
        while True:
            vm = self.inspect()
            require(vm.state not in ("missing", "error"))
            if vm.state == "running":
                try:
                    self.guest(vm, action)
                    return
                except (subprocess.CalledProcessError, subprocess.TimeoutExpired) as error:
                    # The SSH host certificate and guest services may not be ready yet.
                    # Do not replay a join key after a timeout or a guest-side failure.
                    if "tailscale" in self.request and getattr(error, "returncode", None) != 255:
                        raise
            elif vm.state == "stopped" and action == "start" and not sent:
                self.api.change("start", vm.id)
                sent = True
            self.pause()

    def stop(self, destroy):
        phase = self.record["phase"]
        if destroy and phase in ("new", "rejected", "deleted"):
            require(self.inspect().state == "missing")
            self.save(phase="deleted")
            return
        if destroy:
            self.save(phase="deleting")
        sent = False
        while True:
            vm = self.inspect()
            if vm.state == "missing":
                if destroy:
                    self.save(phase="deleted")
                return
            if not destroy and vm.state == "stopped":
                return
            if not sent and (vm.state in ("running", "stopped") or (destroy and vm.state == "error")):
                self.api.change("destroy" if destroy else "stop", vm.id)
                sent = True
            self.pause()

    def run(self, output=None):
        action = self.request["action"]
        phase = self.record["phase"]
        if action == "inspect":
            state = self.inspect().state
            require(state in ("running", "pending", "stopped", "missing"))
            print(json.dumps({"state": state}), file=output)
        elif action == "create":
            self.create()
        elif action == "start":
            require(phase == "enrolled")
            self.ready("start")
        elif action == "enroll":
            require(phase in ("created", "enrolled"))
            vm = self.inspect()
            require(vm.state == "running")
            if phase == "created":
                self.save(phase="enrolling")
                self.guest(vm, action)
                self.save(phase="enrolled")
        elif action in ("stop", "destroy"):
            self.stop(action == "destroy")
        else:
            raise ValueError("Invalid action")


def private_directory(path):
    info = path.lstat()
    require(stat.S_ISDIR(info.st_mode) and info.st_uid == os.geteuid() and info.st_mode & 0o777 == 0o700)


def make_directory(path):
    path.mkdir(exist_ok=True, mode=0o700)
    private_directory(path)
    parent = os.open(path.parent, os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        os.fsync(parent)
    finally:
        os.close(parent)


def pool_directory(job, probe):
    base = STATE / job.pool
    if job.credentials is None:
        private_directory(base)
        return base
    info = STATE.lstat()
    require(stat.S_ISDIR(info.st_mode) and info.st_uid in (0, os.geteuid()) and not info.st_mode & 0o022)
    require(os.access(STATE, os.R_OK | os.W_OK | os.X_OK))
    if not probe:
        make_directory(base)
    elif os.path.lexists(base):
        private_directory(base)
    return base


def main(request, output=None):
    if request["version"] == 2:
        from pool_network import validate

        validate(request)
    else:
        require(request["version"] == 1 and "tailscale" not in request)
    require(str(uuid.UUID(request["resource"])) == request["resource"])
    pool = request["poolId"]
    require(len(pool) <= 63 and re.fullmatch(r"[a-z0-9]+(?:-[a-z0-9]+)*", pool))
    job = Job.from_request(request, CONFIG / pool)
    if request["action"] == "probe":
        signal.alarm(30)
        try:
            pool_directory(job, probe=True)
            plan(job, provider(job))
        finally:
            signal.alarm(0)
        return
    require(request["action"] in ("create", "enroll", "start", "stop", "inspect", "destroy"))
    directory = pool_directory(job, probe=False) / request["resource"]
    make_directory(directory)
    lock = os.open(directory, os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        Allocation(request, job, directory, lock).run(output)
    finally:
        os.close(lock)


if __name__ == "__main__":
    # Keep both SDK streams away from the protocol and suppress exception details.
    with os.fdopen(os.dup(sys.stdout.fileno()), "w") as output, open(os.devnull, "w") as sink:
        os.dup2(sink.fileno(), sys.stdout.fileno())
        os.dup2(sink.fileno(), sys.stderr.fileno())
        os.umask(0o077)
        os.environ.clear()
        os.environ.update(ENV)
        main(json.load(sys.stdin), output)
