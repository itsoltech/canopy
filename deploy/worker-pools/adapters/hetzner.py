"""Private Hetzner Cloud servers with a dedicated project network."""

import http.client
import json
import re
from urllib.parse import urlencode

from cloud_vm import Job, Machine, Rejected, require


class Hetzner:
    def __init__(self, job: Job):
        self.job = job
        self.config = c = job.config
        require(re.fullmatch(r"[1-9][0-9]*", c["image"]))
        require(type(c["network"]) is int and c["network"] > 0)
        require(re.fullmatch(r"[a-z0-9]+", c["location"]))
        require(re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9._-]*", c["sshKey"]))
        self.token = job.api_token()
        require(self.token and self.token.isascii() and self.token.isalnum())
        # A different project's credential must not make an existing server appear missing.
        network = self.request(f"/networks/{c['network']}")["network"]
        require(network["id"] == c["network"] and network["ip_range"] == c["networkCidr"])

    def request(self, path, method="GET", body=None, allow_missing=False):
        api = http.client.HTTPSConnection("api.hetzner.cloud", timeout=5)
        try:
            headers = {"Authorization": f"Bearer {self.token}", "Content-Type": "application/json"}
            api.request(method, "/v1" + path, json.dumps(body) if body is not None else None, headers)
            response = api.getresponse()
            data = json.loads(response.read(2_000_000))
            if allow_missing and response.status == 404 and data["error"]["code"] == "not_found":
                return None
            if method == "POST" and path == "/servers":
                if response.status in (400, 401, 403, 404, 422, 429) or (
                    response.status == 412
                    and data["error"]["code"] in ("resource_unavailable", "primary_ip_version_mismatch")
                ):
                    raise Rejected
            require(response.status == (201 if method == "POST" else 200) and isinstance(data, dict))
            return data
        finally:
            api.close()

    def plan(self):
        c = self.config
        snapshot = self.request(f"/images/{c['image']}")["image"]
        require(snapshot["type"] == "snapshot" and snapshot["status"] == "available")
        (size,) = self.request("/server_types?" + urlencode({"name": c["size"]}))["server_types"]
        require(
            size["name"] == c["size"]
            and size["cores"] == c["cpus"]
            and size["memory"] * 1024 == c["memoryMb"]
        )
        return {
            "name": self.job.name,
            "labels": self.job.labels,
            "image": c["image"],
            "server_type": c["size"],
            "location": c["location"],
            "ssh_keys": [c["sshKey"]],
            "networks": [c["network"]],
            "public_net": {"enable_ipv4": False, "enable_ipv6": False},
            "start_after_create": True,
        }

    def launch(self, plan):
        try:
            data = self.request("/servers", "POST", plan)
        except (OSError, http.client.HTTPException, ValueError):
            return None
        identity = data["server"]["id"]
        require(type(identity) is int and identity > 0)
        # Only the primary action covers allocation. A failed next_actions power-on leaves a billable VM.
        action = data.get("action")
        if isinstance(action, dict) and type(action.get("id")) is int and action["id"] > 0:
            self.create_action = action["id"]
        return str(identity)

    def create_failed(self, identity, action_id):
        require(type(action_id) is int and action_id > 0)
        data = self.request(f"/actions/{action_id}", allow_missing=True)
        if data is None:
            return False
        action = data["action"]
        return (
            action["id"] == action_id
            and action["command"] == "create_server"
            and action["status"] == "error"
            and any(r["type"] == "server" and str(r["id"]) == identity for r in action["resources"])
            # The first 404 could have preceded the allocation's final state.
            and self.request(f"/servers/{identity}", allow_missing=True) is None
        )

    def find(self, expected):
        if expected:
            require(re.fullmatch(r"[1-9][0-9]*", expected))
            data = self.request(f"/servers/{expected}", allow_missing=True)
            if data is None:
                return None
            server = data["server"]
        else:
            data = self.request("/servers?" + urlencode({"name": self.job.name}))
            require(data["meta"]["pagination"]["next_page"] is None)
            if not data["servers"]:
                return None
            (server,) = data["servers"]
        require(type(server["id"]) is int and server["id"] > 0)
        identity = str(server["id"])
        require(not expected or expected == identity)
        require(server["name"] == self.job.name)
        self.job.check_labels(server["labels"])
        if server["locked"] or server["status"] not in ("running", "off"):
            return Machine(identity, "pending")

        c = self.config
        require(server["location"]["name"] == c["location"] and server["server_type"]["name"] == c["size"])
        require(not server["rescue_enabled"] and not server["iso"])
        require(not server.get("volumes") and server["backup_window"] is None)
        public = server["public_net"]
        require(public["ipv4"] is None and public["ipv6"] is None and not public["floating_ips"])
        (nic,) = server["private_net"]
        require(nic["network"] == c["network"])
        # A deleted snapshot prevents guest access, but must not prevent cleanup of this allocation.
        if server["image"] is None:
            return Machine(identity, "error")
        require(str(server["image"]["id"]) == c["image"])
        return Machine(identity, "running" if server["status"] == "running" else "stopped", nic["ip"])

    def change(self, action, identity):
        path = f"/servers/{identity}"
        if action == "destroy":
            self.request(path, "DELETE")
        else:
            operation = {"start": "poweron", "stop": "shutdown"}[action]
            self.request(f"{path}/actions/{operation}", "POST", {})
