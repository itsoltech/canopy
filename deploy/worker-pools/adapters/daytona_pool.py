"""Persistent Linux sandboxes via the Daytona v2 SDK."""

import re

from daytona import (
    Daytona,
    DaytonaConfig,
    DaytonaConnectionError,
    DaytonaNotFoundError,
    DaytonaTimeoutError,
    DaytonaUnprocessableEntityError,
)
from daytona.v2 import Resources

from cloud_sandbox import HOME, START, commands
from cloud_vm import Job, Machine, Rejected, require


class DaytonaPool:
    def __init__(self, job: Job):
        self.job = job
        c = job.config
        require(not c["size"] and re.fullmatch(r"img_[a-zA-Z0-9_-]+", c["image"]))
        self.timeout = c["ttlMinutes"] * 60
        self.cpu = c["cpus"] / 2  # Daytona measures CPU in cores, each worth two vCPUs.
        self.memory = c["memoryMb"] / 1024
        self.client = Daytona(DaytonaConfig(api_key=job.api_token(), request_timeout=5, otel_enabled=False))
        self.api = self.client.v2
        require(self.api.current_api_key().project_id == c["project"])

    def plan(self):
        c = self.job.config
        image = self.api.images.get(c["image"])
        require(image.id == c["image"] and image.status == "ready" and not image.platform)
        require(image.sandbox_class == "linux" and c["region"] in (image.region, *image.available_in))
        disk = c["diskGiB"]
        require(type(disk) is int and disk > 0)
        return {
            "name": self.job.name,
            "labels": self.job.labels,
            "idempotency_key": self.job.resource,
            "region": c["region"],
            "user": "canopy",
            "persistent": True,
            "spot": False,
            "resources": Resources(
                cpu=self.cpu,
                cpu_max=self.cpu,
                memory=self.memory,
                memory_max=self.memory,
                disk=disk,
                disk_max=disk,
            ),
            "lifecycle_policy": {
                "timeout_seconds": self.timeout,
                "on_timeout": "pause",
                "idle_expiry_seconds": -1,
                "wake_on_request": False,
            },
            "wait_seconds": 0,
        }

    def launch(self, plan):
        try:
            return self.api.create(self.job.config["image"], **plan).id
        except DaytonaUnprocessableEntityError:
            raise Rejected from None
        except (DaytonaConnectionError, DaytonaTimeoutError):
            return None

    def find(self, expected):
        if not expected:
            page = self.api.search(labels={"canopy-job": self.job.resource}, limit=2)
            require(not page.next_cursor)
            if not page.items:
                return None
            (match,) = page.items
            expected = match.id
        try:
            box = self.api.get(expected)
        except DaytonaNotFoundError:
            return None
        require(box.id == expected and box.name == self.job.name)
        self.job.check_labels(box.labels)
        self.box = box
        state = {
            "started": "running",
            "paused": "stopped",
            "stopped": "stopped",
            "destroyed": "missing",
            "error": "error",
        }.get(box.state, "pending")
        return Machine(box.id, state)

    def verify(self, identity):
        box = self.box
        c = self.job.config
        require(box.id == identity and box.persistent and box.spot is False)
        require(box.sandbox_class == "linux" and box.region == c["region"] and box.image.id == c["image"])
        require(box.cpu_max == self.cpu and box.memory_max == self.memory and box.disk_max == c["diskGiB"])
        policy = box.lifecycle_policy
        require(policy.timeout_seconds == self.timeout and policy.on_timeout == "pause")
        require(policy.wake_on_request is False and policy.idle_expiry_seconds in (None, -1))

    def change(self, action, identity):
        box = self.box
        require(box.id == identity)
        if action == "destroy":
            box.delete(timeout=60)
        elif action == "stop":
            box.pause(timeout=60)
        elif action == "start":
            self.verify(identity)
            # Do not silently cold-boot an externally stopped sandbox without its processes.
            require(box.state == "paused")
            box.resume(timeout=60)

    def guest(self, identity, action, request):
        self.verify(identity)
        if action != "enroll" and "tailscale" not in request:
            return
        require(not self.box.get_secrets().secrets)
        process = self.box.process
        options = {"cwd": "/workspace", "user": "canopy", "env": {"HOME": HOME}, "keep_logs": "none"}
        for args, data, timeout in commands(request):
            command = process.start(argv=args, stdin="open", execution_timeout=timeout, **options)
            command.write_stdin(data)
            result = command.wait(timeout=timeout + 5)
            require(result.reason == "exited" and result.exit_code == 0)
        if action == "enroll":
            process.start(argv=START, **options)
