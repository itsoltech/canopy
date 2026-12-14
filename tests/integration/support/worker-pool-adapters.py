"""Exercise the Linux adapters with in-memory substitutes for provider and guest commands."""

import importlib
import json
import shlex
import subprocess
import sys
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "deploy/worker-pools/adapters"))
import cloud
import cloud_guest
import kubernetes
import proxmox

gateway = importlib.import_module("proxmox-gateway")
RESOURCE = "0bdb8379-086b-44bf-83a8-39c531c40166"
ROUTE = {"gatewayUrl": "https://[fd7a:115c:a1e0::1]:7443", "fingerprint": "a" * 64, "key": "tskey-auth-example"}
BASE = {
    "version": 2, "resource": RESOURCE, "poolId": "proxmox", "image": "9000", "size": "",
    "cpus": 2, "memoryMb": 4096, "ttlMinutes": 60,
}
START = dict(BASE, action="start", tailscale=ROUTE)
ENROLL = dict(START, action="enroll", token="invitation", gatewayUrl="https://127.0.0.1:9443",
              fingerprint=ROUTE["fingerprint"])


class Adapters(unittest.TestCase):
    def assert_private_commands(self, calls):
        for command, data in calls:
            self.assertNotIn(ROUTE["key"], str(command))
            self.assertNotIn(ENROLL["token"], str(command))
            if "pool-network" in str(command):
                self.assertEqual(data.splitlines(keepends=True), [data])
                self.assertTrue(data.endswith("\n"))
                self.assertEqual(json.loads(data), ROUTE)
                self.assertNotIn("--fixed-route", command)
            elif "enroll" in command:
                self.assertEqual(data, "invitation\n")
                self.assertIn("--fixed-route", command)
            else:
                self.assertFalse(data)

    def test_proxmox_refuses_downgrades_and_mismatched_routes_before_ssh(self):
        access = {
            "infrastructure": "proxmox",
            "settings": {"host": "node.example.com", "port": "22", "user": "pool"},
            "credentials": {"identity": "private", "knownHosts": "host-key"},
        }
        with patch.object(subprocess, "run") as ssh:
            ssh.return_value.stdout = b""
            for request in (
                dict(START, version=1), dict(BASE, action="start"), dict(START, action="inspect"),
                dict(START, token="invitation"), dict(ENROLL, fingerprint="b" * 64),
                dict(ENROLL, gatewayUrl="https://example.com:7443"),
                dict(ENROLL, tailscale=dict(ROUTE, gatewayUrl="https://100.128.1.1:7443")),
                dict(ENROLL, tailscale=dict(ROUTE, key="tskey-client-example")),
                dict(ENROLL, tailscale=dict(ROUTE, extra="unexpected")),
            ):
                with self.assertRaises(ValueError):
                    gateway.main(dict(request, managed=access))
            ssh.assert_not_called()
            ipv4 = dict(START, tailscale=dict(ROUTE, gatewayUrl="https://100.64.1.1:443"))
            for request in (dict(BASE, action="probe"), ENROLL, START, ipv4):
                gateway.main(dict(request, managed=access))
                self.assertEqual(json.loads(ssh.call_args.kwargs["input"]), request)
                self.assertNotIn(ROUTE["key"], str(ssh.call_args.args))
            self.assertEqual(ssh.call_args.kwargs["stdout"], subprocess.PIPE)

    def test_proxmox_never_releases_invitation_when_guest_exec_is_incomplete(self):
        job = proxmox.Allocation(ENROLL)
        with patch.object(proxmox, "qm", side_effect=lambda *args, **kwargs: {
            "list": f"VMID NAME STATUS\n{job.vmid} canopy-{RESOURCE} running",
            "config": f"name: canopy-{RESOURCE}", "guest": '{"pid":123}',
        }[args[0]]) as qm:
            with self.assertRaisesRegex(ValueError, "Guest command failed"):
                proxmox.main(ENROLL)
        calls = [call for call in qm.call_args_list if call.args[0] == "guest"]
        (join,) = calls
        self.assertIn("--pass-stdin", join.args)
        self.assertIn("--reuid=canopy", join.args)
        self.assertIn("pool-network", join.args)
        self.assert_private_commands([(join.args, join.kwargs["data"])])

    def test_ssh_guest_checks_ownership_before_join_and_reconnects_without_reenrolling(self):
        job = cloud.Job("vm", RESOURCE, {"networkCidr": "10.1.0.0/16"}, Path("."), "nonce",
                        {"identity": "private", "knownHosts": "host-key"})
        vm = cloud.Machine("12345", "running", "10.1.1.1")
        with TemporaryDirectory() as root, patch.object(cloud_guest, "STATE", Path(root)), \
                patch.object(cloud_guest, "CONFIG", root + "/worker.json"), \
                patch.object(subprocess, "run") as run:
            messages = []
            for request in (dict(BASE, action="create"), ENROLL, START):
                cloud.ssh(job, vm, request["action"], request)
                self.assertNotIn(ROUTE["key"], str(run.call_args.args))
                self.assertIn("-oStrictHostKeyChecking=yes", run.call_args.args[0])
                messages.append(json.loads(run.call_args.kwargs["input"]))
            create, enroll, resume = messages
            self.assertEqual(create["action"], "network-create")
            run.return_value.returncode = 0
            cloud_guest.handle(create)
            run.reset_mock()
            with self.assertRaises(ValueError):
                cloud_guest.handle(dict(enroll, resource="a" + RESOURCE[1:]))
            run.assert_not_called()
            cloud_guest.handle(enroll)
            Path(cloud_guest.CONFIG).touch()
            cloud_guest.handle(resume)
            calls = [(call.args[0], call.kwargs["input"].decode()) for call in run.call_args_list]
            self.assert_private_commands(calls)
            self.assertEqual([cmd[cmd.index("/usr/local/bin/canopy-worker") + 1] for cmd, data in calls if data],
                             ["pool-network", "enroll", "pool-network"])
            self.assertNotIn(ROUTE["key"], (Path(root) / "owner").read_text())

    def test_sandbox_sdks_rejoin_on_resume_without_launching_another_worker(self):
        config = {
            "image": "img_1", "size": "", "build": "build", "cpus": 2, "memoryMb": 4096,
            "diskGiB": 20, "ttlMinutes": 60, "project": "project", "region": "region",
        }
        job = cloud.Job("sandbox", RESOURCE, config, Path("."), "nonce", {"apiKey": "example"})
        daytona, e2b = Mock(), Mock()
        with patch.dict(sys.modules, {"daytona": daytona, "daytona.v2": Mock(), "e2b": e2b, "httpx": Mock()}):
            api = daytona.Daytona.return_value.v2
            api.current_api_key.return_value.project_id = "project"
            box = api.get.return_value
            box.configure_mock(
                id="box", name=job.name, labels=job.labels, state="started", persistent=True, spot=False,
                cpu_max=1, memory_max=4, disk_max=20, sandbox_class="linux", region="region",
                lifecycle_policy=SimpleNamespace(timeout_seconds=3600, on_timeout="pause",
                                                 wake_on_request=False, idle_expiry_seconds=-1),
            )
            box.image.id = "img_1"
            box.get_secrets.return_value.secrets = []
            e2b.Template.get_info.return_value = SimpleNamespace(template_id="img_1", public=False, is_default=False)
            e2b.Sandbox.get_info.return_value = SimpleNamespace(
                sandbox_id="box", template_id="img_1", metadata=job.labels, state=e2b.SandboxState.RUNNING,
                volume_mounts=[], cpu_count=2, memory_mb=4096, network={"allow_public_traffic": False},
                lifecycle={"on_timeout": "pause", "auto_resume": False}, end_at=datetime.now(timezone.utc) + timedelta(minutes=5),
            )
            sandbox = e2b.Sandbox.connect.return_value
            sandbox.sandbox_id = "box"
            for provider, launch in (("daytona", box.process.start), ("e2b", sandbox.commands.run)):
                config["provider"] = provider
                driver = cloud.provider(job)
                driver.find("box")
                handles = [Mock() for _ in range(4)]
                launch.side_effect = handles
                for handle in handles:
                    handle.wait.return_value = SimpleNamespace(reason="exited", exit_code=0)
                driver.guest("box", "enroll", ENROLL)
                driver.guest("box", "start", START)
                self.assertEqual(launch.call_count, 4)
                calls = []
                for handle, call in zip(handles, launch.call_args_list):
                    self.assertEqual(call.kwargs["user"], "canopy")
                    if provider == "daytona":
                        self.assertEqual(call.kwargs["keep_logs"], "none")
                        argv, write = call.kwargs["argv"], handle.write_stdin
                    else:
                        self.assertFalse(call.kwargs["retain_output"])
                        argv, write = shlex.split(call.args[0])[1:], handle.send_stdin
                    calls.append((argv, write.call_args.args[0] if write.called else ""))
                self.assertEqual([cmd[1] for cmd, data in calls], ["pool-network", "enroll", "run", "pool-network"])
                self.assert_private_commands(calls)

    def test_pod_reconnect_waits_for_its_own_network_and_checks_image(self):
        image = "registry.example.com/worker@sha256:" + "f" * 64
        calls = []

        def kubectl(action, *args, data="", **options):
            if action == "get":
                return json.dumps({"metadata": pod.metadata, "spec": spec, "status": {"phase": "Running"}})
            if action == "exec":
                calls.append((args, data))

        pod = kubernetes.Allocation(dict(ENROLL, image=image), "workers", kubectl)
        spec = pod.pod_spec()
        self.assertIn("/run/canopy/network.ready", spec["containers"][0]["command"][-1])
        self.assertIn({"name": "network", "emptyDir": {"medium": "Memory"}}, spec["volumes"])
        pod.enroll()
        resumed = kubernetes.Allocation(dict(START, image=image), "workers", kubectl)
        resumed.start(False)
        self.assertEqual(len(calls), 3)
        self.assertIn("pool-network && touch /run/canopy/network.ready", calls[-1][0][-1])
        self.assert_private_commands(calls)
        spec["containers"][0]["image"] = "other"
        with self.assertRaisesRegex(ValueError, "Unexpected worker"):
            resumed.start(False)
        self.assertEqual(len(calls), 3)

    def test_direct_enrollment_preserves_original_command(self):
        direct = dict(ENROLL, version=1, gatewayUrl="https://gateway.example.com:7443")
        del direct["tailscale"]
        client = Mock(return_value=json.dumps({
            "metadata": {"labels": {"canopy.dev/job": RESOURCE, "canopy.dev/pool": "proxmox"}},
            "status": {"phase": "Running"},
        }))
        kubernetes.Allocation(direct, "workers", client).enroll()
        (enroll,) = [call for call in client.call_args_list if call.args[0] == "exec"]
        self.assertIn(direct["gatewayUrl"], enroll.args)
        self.assertNotIn("--fixed-route", enroll.args)
        self.assertEqual(enroll.kwargs["data"], "invitation\n")


if __name__ == "__main__":
    unittest.main()
