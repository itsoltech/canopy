"""Exercise durable allocation recovery against in-memory Hetzner Cloud responses."""

import http.client
import io
import json
import os
import sys
import unittest
from itertools import count
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "deploy/worker-pools/adapters"))
import cloud

RESOURCE = "0bdb8379-086b-44bf-83a8-39c531c40166"
REQUEST = {
    "version": 1, "resource": RESOURCE, "poolId": "test", "image": "12", "size": "cpx22",
    "cpus": 2, "memoryMb": 4096, "ttlMinutes": 60,
    "managed": {
        "infrastructure": "hetzner",
        "settings": {"location": "nbg1", "sshKey": "test", "network": "7", "networkCidr": "10.1.0.0/16"},
        "credentials": {"apiKey": "example", "identity": "private", "knownHosts": "host-key"},
    },
}
NOT_FOUND = 404, {"error": {"code": "not_found"}}


class HetznerRecovery(unittest.TestCase):
    def setUp(self):
        state = self.enterContext(TemporaryDirectory())
        self.addCleanup(os.umask, os.umask(0o077))
        self.enterContext(patch.object(cloud, "STATE", Path(state)))
        self.enterContext(patch.object(cloud.subprocess, "run", side_effect=AssertionError("unexpected SSH")))
        # Allow one poll before each operation times out and must resume from the record on disk.
        clock = SimpleNamespace(monotonic=count(step=100).__next__, sleep=lambda seconds: None)
        self.enterContext(patch.object(cloud, "time", clock))
        self.connection = self.enterContext(patch.object(http.client, "HTTPSConnection")).return_value
        self.connection.request.side_effect = self.request
        self.calls = []
        self.network = {"id": 7, "ip_range": "10.1.0.0/16"}
        self.visible = False
        self.appear_after_action = False
        self.action = {
            "id": 80, "command": "create_server", "status": "running",
            "resources": [{"type": "server", "id": 42}],
        }
        self.boot = dict(self.action, id=81, command="start_server", status="error")
        self.creation = 201, {"server": {"id": 42}, "action": self.action, "next_actions": [self.boot]}

    def request(self, method, path, body, headers):
        self.calls.append((method, path))
        status, data = self.reply(method, path, body)
        response = self.connection.getresponse.return_value
        response.status = status
        response.read.return_value = json.dumps(data).encode()

    def reply(self, method, path, body):
        if method == "POST" and path == "/v1/servers":
            self.server = {
                "id": 42, "name": "canopy-" + RESOURCE, "labels": json.loads(body)["labels"],
                "locked": False, "status": "off", "location": {"name": "nbg1"},
                "server_type": {"name": "cpx22"}, "image": {"id": 12}, "rescue_enabled": False,
                "iso": None, "backup_window": None, "private_net": [{"network": 7, "ip": "10.1.0.2"}],
                "public_net": {"ipv4": None, "ipv6": None, "floating_ips": []},
            }
            if self.creation is None:
                raise TimeoutError
            return self.creation
        if method == "DELETE" and path == "/v1/servers/42":
            self.visible = False
            return 200, {"action": {"id": 82, "status": "success"}}
        self.assertEqual(method, "GET")
        if path == "/v1/networks/7":
            return 200, {"network": self.network}
        if path == "/v1/images/12":
            return 200, {"image": {"type": "snapshot", "status": "available"}}
        if path == "/v1/server_types?name=cpx22":
            return 200, {"server_types": [{"name": "cpx22", "cores": 2, "memory": 4}]}
        if path == "/v1/servers?name=canopy-" + RESOURCE:
            servers = [self.server] if self.visible else []
            return 200, {"servers": servers, "meta": {"pagination": {"next_page": None}}}
        if path == "/v1/servers/42":
            return (200, {"server": self.server}) if self.visible else NOT_FOUND
        if path == "/v1/actions/80":
            if self.appear_after_action:
                self.visible = True
            return (200, {"action": self.action}) if self.action else NOT_FOUND
        if path == "/v1/actions/81":
            return 200, {"action": self.boot}
        self.fail(f"Unexpected request to {path}")

    def invoke(self, action):
        output = io.StringIO()
        cloud.main(dict(REQUEST, action=action), output)
        if action == "inspect":
            return json.loads(output.getvalue())["state"]

    def launch_pending(self):
        with self.assertRaises(TimeoutError):
            self.invoke("create")
        self.assertEqual(self.invoke("inspect"), "pending")

    def delete_visible(self):
        self.invoke("destroy")
        self.assertEqual(self.calls.count(("DELETE", "/v1/servers/42")), 1)
        self.assertEqual(self.invoke("inspect"), "missing")

    def test_failed_creation_and_confirmed_absence_survive_restart_and_action_expiry(self):
        self.launch_pending()
        self.action["status"] = "error"
        self.network["id"] = 8
        with self.assertRaises(ValueError):
            self.invoke("destroy")
        self.assertEqual(self.calls[-1], ("GET", "/v1/networks/7"))
        self.network["id"] = 7
        self.assertEqual(self.invoke("inspect"), "missing")
        self.action = None
        self.invoke("destroy")
        with self.assertRaises(ValueError):
            self.invoke("create")
        self.assertEqual(self.calls.count(("POST", "/v1/servers")), 1)
        self.assertNotIn(("DELETE", "/v1/servers/42"), self.calls)

    def test_unrelated_or_expired_action_cannot_release_an_unseen_server(self):
        self.launch_pending()
        failure = dict(self.action, status="error")
        for action in (
            dict(failure, id=81), dict(failure, command="start_server"),
            dict(failure, resources=[{"type": "server", "id": 43}]), None,
        ):
            self.action = action
            self.assertEqual(self.invoke("inspect"), "pending")
        with self.assertRaises(TimeoutError):
            self.invoke("destroy")

    def test_server_appearing_during_failure_check_still_requires_delete(self):
        self.launch_pending()
        self.action["status"] = "error"
        self.appear_after_action = True
        self.assertEqual(self.invoke("inspect"), "pending")
        self.delete_visible()

    def test_failed_poweron_and_deleted_snapshot_allow_only_verified_cleanup(self):
        self.action["status"] = "success"
        self.launch_pending()
        self.visible = True
        self.assertEqual(self.invoke("inspect"), "stopped")
        self.server["image"] = None
        self.server["status"] = "running"
        with self.assertRaises(ValueError):
            self.invoke("create")
        labels = self.server["labels"]
        self.server["labels"] = {**labels, "canopy-allocation": "another"}
        with self.assertRaises(ValueError):
            self.invoke("destroy")
        self.assertNotIn(("DELETE", "/v1/servers/42"), self.calls)
        self.server["labels"] = labels
        self.delete_visible()

    def test_record_without_action_id_never_retries_creation(self):
        self.creation = 201, {"server": {"id": 42}}
        self.launch_pending()
        self.launch_pending()
        self.assertEqual(self.calls.count(("POST", "/v1/servers")), 1)
        with self.assertRaises(TimeoutError):
            self.invoke("destroy")

    def test_lost_reply_recovers_late_server_by_name_without_second_post(self):
        self.creation = None
        self.launch_pending()
        with self.assertRaises(TimeoutError):
            self.invoke("destroy")
        self.visible = True
        self.delete_visible()
        self.assertEqual(self.calls.count(("POST", "/v1/servers")), 1)

    def test_unavailable_capacity_rejected_before_allocation(self):
        self.creation = 412, {"error": {"code": "resource_unavailable"}}
        with self.assertRaises(cloud.Rejected):
            self.invoke("create")
        self.invoke("destroy")
        self.assertEqual(self.invoke("inspect"), "missing")


if __name__ == "__main__":
    unittest.main()
