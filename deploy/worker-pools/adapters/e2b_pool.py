"""Private, pausable E2B sandboxes via the Python SDK."""

import shlex
import time

from e2b import (
    Sandbox,
    SandboxException,
    SandboxNotFoundException,
    SandboxQuery,
    SandboxState,
    ServiceBusyException,
    Template,
)
from httpx import TransportError

from cloud_sandbox import HOME, START, commands
from cloud_vm import Job, Machine, Rejected, require


class E2B:
    def __init__(self, job: Job):
        self.job = job
        c = job.config
        require(not c["size"] and c["image"] and c["build"])
        self.options = {"api_key": job.api_token(), "request_timeout": 5, "retries": 0}
        self.timeout = c["ttlMinutes"] * 60
        # A private template doubles as an account check before accepting a 404.
        self.template = Template.get_info(c["image"], **self.options)
        require(
            self.template.template_id == c["image"]
            and not self.template.public
            and not self.template.is_default
        )

    def plan(self):
        c = self.job.config
        require(self.template.default_build.build_id == c["build"])
        return {
            "template": c["image"],
            "cpu_count": c["cpus"],
            "memory_mb": c["memoryMb"],
            "timeout": self.timeout,
            "metadata": self.job.labels,
            "idempotency_key": self.job.resource,
            "network": {"allow_public_traffic": False},
            "lifecycle": {"on_timeout": {"action": "pause", "mode": "full"}, "auto_resume": False},
        }

    def launch(self, plan):
        try:
            return Sandbox.create(**plan, **self.options).sandbox_id
        except (TransportError, ServiceBusyException):
            return None
        except SandboxException as error:
            # HTTP 422 includes idempotency_outcome_unknown and requires reconciliation.
            if error.status_code in (400, 403, 404):
                raise Rejected from None
            return None

    def find(self, expected):
        if not expected:
            query = SandboxQuery(metadata={"canopy-job": self.job.resource})
            pages = Sandbox.list(query=query, limit=2, **self.options)
            items = pages.next_items()
            require(not pages.has_next)
            if not items:
                return None
            (match,) = items
            expected = match.sandbox_id
        try:
            info = Sandbox.get_info(expected, **self.options)
        except SandboxNotFoundException:
            return None
        require(info.sandbox_id == expected and info.template_id == self.job.config["image"])
        self.job.check_labels(info.metadata)
        self.info = info
        state = {SandboxState.RUNNING: "running", SandboxState.PAUSED: "stopped"}[info.state]
        return Machine(expected, state)

    def verify(self, identity):
        info = self.info
        c = self.job.config
        require(info.sandbox_id == identity and not info.volume_mounts)
        require(info.cpu_count == c["cpus"] and info.memory_mb == c["memoryMb"])
        require(info.network["allow_public_traffic"] is False)
        require(info.lifecycle["on_timeout"] == "pause" and info.lifecycle["auto_resume"] is False)
        if info.state == SandboxState.RUNNING:
            require(0 < info.end_at.timestamp() - time.time() <= self.timeout + 5)

    def change(self, action, identity):
        require(self.info.sandbox_id == identity)
        if action == "destroy":
            Sandbox.kill(identity, **self.options)
        elif action == "stop":
            Sandbox.pause(identity, mode="full", strict=True, **self.options)
        elif action == "start":
            self.verify(identity)
            Sandbox.connect(identity, timeout=self.timeout, **self.options)

    def guest(self, identity, action, request):
        self.verify(identity)
        if action != "enroll" and "tailscale" not in request:
            return
        # Connecting to a running sandbox with a larger timeout would extend a warm allocation.
        box = Sandbox.connect(identity, timeout=1, **self.options)
        require(box.sandbox_id == identity)
        options = {
            "user": "canopy",
            "cwd": "/workspace",
            "envs": {"HOME": HOME},
            "background": True,
            "retain_output": False,
            "shell": ["/bin/sh", "-c"],
        }
        for args, data, timeout in commands(request):
            command = box.commands.run(
                "exec " + shlex.join(args) + " >/dev/null 2>&1", stdin=True, timeout=timeout + 5, **options
            )
            command.send_stdin(data)
            require(command.wait().exit_code == 0)
        if action == "enroll":
            worker = box.commands.run("exec " + shlex.join(START) + " >/dev/null 2>&1", timeout=0, **options)
            worker.disconnect()
