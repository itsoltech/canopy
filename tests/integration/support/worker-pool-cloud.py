"""Managed VM requests through cloud.main, with only the SDK, HTTPS and SSH transports replaced."""

import http.client
import json
import os
import subprocess
import sys
import unittest
from io import BytesIO, StringIO
from itertools import count
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "deploy/worker-pools/adapters"))
import cloud

RESOURCE = "23830280-2535-489d-a732-08c4b3936149"
POOL = "private-build"
NAME = "canopy-" + RESOURCE
CIDR = "10.80.1.0/24"
SSH = {"identity": "example-ssh-identity", "knownHosts": "example-host-authority"}
ENROLL = {"gatewayUrl": "https://gateway.example.com:7443", "fingerprint": "a" * 64, "token": "example-invite"}


class ManagedVm:
    def setUp(self):
        state = Path(self.enterContext(TemporaryDirectory()))
        self.enterContext(patch.object(cloud, "STATE", state))
        self.addCleanup(os.umask, os.umask(0o077))
        self.enterContext(patch.object(subprocess, "run", side_effect=self.ssh))
        # Skip real poll delays, including the deadline after a lost response.
        clock = SimpleNamespace(monotonic=count(step=30).__next__, sleep=lambda seconds: None)
        self.enterContext(patch.object(cloud, "time", clock))
        self.path = state / POOL / RESOURCE / "record.json"
        self.guests = []
        self.writes = []
        self.reads = set()
        self.status = None
        self.address = "10.80.1.42"
        self.lost = False
        self.install_api()

    def invoke(self, action):
        request = {
            "version": 1, "poolId": POOL, "resource": RESOURCE, "action": action,
            "image": self.image, "size": self.size, "cpus": 2, "memoryMb": 4096, "ttlMinutes": 60,
            "managed": {
                "infrastructure": self.provider, "settings": self.settings, "credentials": self.credentials,
            },
        }
        if action == "enroll":
            request.update(ENROLL)
        output = StringIO()
        # Each operation opens the record anew, just like a fresh adapter process.
        with patch.dict(os.environ, cloud.ENV, clear=True):
            cloud.main(json.loads(json.dumps(request)), output)
            self.assert_no_secrets(dict(os.environ))
        for path in cloud.STATE.rglob("*"):
            if path.is_file():
                self.assert_no_secrets(path.read_bytes())
        if action == "inspect":
            return json.loads(output.getvalue())
        self.assertEqual(output.getvalue(), "")

    def assert_no_secrets(self, data):
        for value in (*self.credentials.values(), ENROLL["token"]):
            self.assertNotIn(value, str(data))

    def ssh(self, argv, *, input, env, **options):
        self.assert_no_secrets((argv, env))
        self.assertEqual(argv[0], "/usr/bin/ssh")
        self.assertIn("-oStrictHostKeyChecking=yes", argv)
        self.assertIn(f"-oHostKeyAlias={RESOURCE}.{self.identity}.canopy", argv)
        self.assertIn("root@" + self.address, argv)
        for option, field in (("IdentityFile", "identity"), ("UserKnownHostsFile", "knownHosts")):
            (path,) = [Path(arg.split("=", 1)[1]) for arg in argv if arg.startswith(f"-o{option}=")]
            self.assertEqual(path.parent, Path(f"/proc/{os.getpid()}/fd"))
            self.assertEqual(path.stat().st_mode & 0o777, 0o600)
            self.assertEqual(path.read_text(), SSH[field] + "\n")
        self.guests.append(json.loads(input))

    def launched(self, labels):
        record = json.loads(self.path.read_text())
        self.assertEqual(record["phase"], "launching")
        self.assertEqual(labels, {
            "canopy-job": RESOURCE, "canopy-pool": POOL, "canopy-allocation": record["nonce"],
        })
        self.labels = labels
        self.status = "running"
        self.writes.append("create")

    def test_probe_then_enroll_and_resume_the_same_private_vm(self):
        self.invoke("probe")
        self.assertLessEqual(self.probe_reads, self.reads)
        self.assertEqual(list(cloud.STATE.iterdir()), [])
        self.assertEqual(self.writes, [])
        self.assertEqual(self.guests, [])

        self.invoke("create")
        self.invoke("enroll")
        self.invoke("enroll")
        self.assertEqual(self.invoke("inspect"), {"state": "running"})
        self.invoke("stop")
        self.assertEqual(self.invoke("inspect"), {"state": "stopped"})
        self.invoke("start")
        self.assertEqual(self.invoke("inspect"), {"state": "running"})
        self.invoke("destroy")
        self.invoke("destroy")
        self.assertEqual(self.invoke("inspect"), {"state": "missing"})
        self.assertEqual(self.writes, ["create", "stop", "start", "destroy"])
        base = {"resource": RESOURCE, "ttlMinutes": 60}
        self.assertEqual(self.guests, [
            dict(base, action="create"), dict(base, action="enroll", **ENROLL), dict(base, action="start"),
        ])

    def test_replayed_create_recovers_an_invisible_launch_without_reissuing_it(self):
        self.lost = True
        with self.assertRaises(TimeoutError):
            self.invoke("create")
        self.assertEqual(self.invoke("inspect"), {"state": "pending"})
        self.assertIsNone(json.loads(self.path.read_text())["id"])
        # A retry before the inventory catches up must keep waiting for the original VM.
        with self.assertRaises(TimeoutError):
            self.invoke("create")
        self.assertEqual(self.writes, ["create"])
        self.assertEqual(self.guests, [])
        self.lost = False
        self.invoke("create")
        self.assertEqual(json.loads(self.path.read_text())["id"], self.identity)
        self.invoke("enroll")
        self.invoke("destroy")
        self.assertEqual(self.writes, ["create", "destroy"])
        self.assertEqual([msg["action"] for msg in self.guests], ["create", "enroll"])

    def test_foreign_allocation_cannot_receive_an_invitation_or_be_destroyed(self):
        self.invoke("create")
        self.labels["canopy-allocation"] = "0" * 32
        for action in ("enroll", "destroy"):
            with self.assertRaises(ValueError):
                self.invoke(action)
        self.assertEqual(self.writes, ["create"])
        self.assertEqual([msg["action"] for msg in self.guests], ["create"])

    def test_enrollment_rejects_an_address_outside_the_private_network(self):
        self.invoke("create")
        self.address = "10.80.2.42"
        with self.assertRaises(ValueError):
            self.invoke("enroll")
        self.assertEqual([msg["action"] for msg in self.guests], ["create"])


class ClientError(Exception):
    def __init__(self, code):
        self.response = {"Error": {"Code": code}, "ResponseMetadata": {"HTTPStatusCode": 400}}


class EC2(ManagedVm, unittest.TestCase):
    provider, identity = "ec2", "i-0123456789abcdef0"
    image, size = "ami-0123456789abcdef0", "t3.medium"
    credentials = dict(SSH, accessKeyId="EXAMPLEID", secretAccessKey="example-secret", sessionToken="example-session")
    settings = {
        "account": "123456789012", "region": "eu-central-1", "subnet": "subnet-0123456789abcdef0",
        "securityGroup": "sg-0123456789abcdef0", "networkCidr": CIDR,
    }
    probe_reads = {"account", "size", "image"}

    def install_api(self):
        self.account = self.settings["account"]
        self.not_found = False
        self.ipv6 = []
        self.enterContext(patch.dict(sys.modules, {
            "boto3": SimpleNamespace(Session=self.session),
            "botocore.config": SimpleNamespace(Config=SimpleNamespace),
            "botocore.exceptions": SimpleNamespace(ClientError=ClientError, HTTPClientError=ConnectionError),
        }))

    def session(self, **args):
        self.assertEqual(args, {
            "region_name": "eu-central-1", "aws_access_key_id": "EXAMPLEID",
            "aws_secret_access_key": "example-secret", "aws_session_token": "example-session",
        })
        sts = SimpleNamespace(get_caller_identity=self.caller_identity)
        return SimpleNamespace(
            get_credentials=lambda: SimpleNamespace(method="explicit"),
            client=lambda service, config: {"sts": sts, "ec2": self}[service],
        )

    def caller_identity(self):
        self.reads.add("account")
        return {"Account": self.account}

    def describe_instance_types(self, *, InstanceTypes):
        self.assertEqual(InstanceTypes, [self.size])
        self.reads.add("size")
        return {"InstanceTypes": [{
            "InstanceType": self.size, "VCpuInfo": {"DefaultVCpus": 2}, "MemoryInfo": {"SizeInMiB": 4096},
        }]}

    def describe_images(self, *, ImageIds, Owners):
        self.assertEqual((ImageIds, Owners), ([self.image], ["self"]))
        self.reads.add("image")
        return {"Images": [{
            "ImageId": self.image, "OwnerId": self.account, "Public": False, "State": "available",
            "RootDeviceType": "ebs", "RootDeviceName": "/dev/sda1",
            "BlockDeviceMappings": [{"DeviceName": "/dev/sda1", "Ebs": {"Encrypted": True}}],
        }]}

    def run_instances(self, **plan):
        self.assert_no_secrets(plan)
        self.assertNotIn("IamInstanceProfile", plan)
        self.assertNotIn("UserData", plan)
        self.assertEqual(plan["ClientToken"], RESOURCE)
        self.assertEqual((plan["MinCount"], plan["MaxCount"]), (1, 1))
        self.assertEqual((plan["ImageId"], plan["InstanceType"]), (self.image, self.size))
        self.assertEqual(plan["MetadataOptions"]["HttpEndpoint"], "disabled")
        self.assertEqual(plan["InstanceInitiatedShutdownBehavior"], "stop")
        self.assertEqual(plan["NetworkInterfaces"], [{
            "DeviceIndex": 0, "SubnetId": self.settings["subnet"], "Groups": [self.settings["securityGroup"]],
            "AssociatePublicIpAddress": False, "DeleteOnTermination": True,
        }])
        self.assertEqual(plan["BlockDeviceMappings"], [
            {"DeviceName": "/dev/sda1", "Ebs": {"DeleteOnTermination": True}},
        ])
        tags = {entry["ResourceType"]: entry["Tags"] for entry in plan["TagSpecifications"]}
        self.assertEqual(tags["volume"], tags["instance"])
        labels = {item["Key"]: item["Value"] for item in tags["instance"]}
        self.assertEqual(labels.pop("Name"), NAME)
        self.launched(labels)
        if self.lost:
            raise ConnectionError
        return {"Instances": [{"InstanceId": self.identity, "State": {"Name": "pending"}}]}

    def describe_instances(self, **query):
        if "InstanceIds" in query:
            self.assertEqual(query, {"InstanceIds": [self.identity]})
            if self.not_found:
                raise ClientError("InvalidInstanceID.NotFound")
        else:
            self.assertEqual(query, {"Filters": [{"Name": "client-token", "Values": [RESOURCE]}]})
            if not self.status or self.lost:
                return {"Reservations": []}
        row = {
            "InstanceId": self.identity, "ClientToken": RESOURCE, "ImageId": self.image, "InstanceType": self.size,
            "Tags": [{"Key": key, "Value": value} for key, value in dict(self.labels, Name=NAME).items()],
            "State": {"Name": self.status}, "MetadataOptions": {"HttpEndpoint": "disabled", "State": "applied"},
            "SubnetId": self.settings["subnet"], "PrivateIpAddress": self.address,
            "NetworkInterfaces": [{
                "Groups": [{"GroupId": self.settings["securityGroup"]}], "Ipv6Addresses": self.ipv6,
            }],
            "RootDeviceName": "/dev/sda1",
            "BlockDeviceMappings": [{"DeviceName": "/dev/sda1", "Ebs": {"DeleteOnTermination": True}}],
        }
        return {"Reservations": [{"OwnerId": self.account, "Instances": [row]}]}

    def change(self, ids, operation, field, transition, target):
        self.assertEqual(ids, [self.identity])
        previous = self.status
        self.writes.append(operation)
        self.status = target
        return {field: [{
            "InstanceId": self.identity, "CurrentState": {"Name": transition}, "PreviousState": {"Name": previous},
        }]}

    def stop_instances(self, *, InstanceIds):
        return self.change(InstanceIds, "stop", "StoppingInstances", "stopping", "stopped")

    def start_instances(self, *, InstanceIds):
        return self.change(InstanceIds, "start", "StartingInstances", "pending", "running")

    def terminate_instances(self, *, InstanceIds):
        return self.change(InstanceIds, "destroy", "TerminatingInstances", "shutting-down", "terminated")

    def test_wrong_account_stops_before_ec2(self):
        self.account = "000000000000"
        with self.assertRaises(ValueError):
            self.invoke("probe")
        self.assertEqual(self.reads, {"account"})

    def test_subnet_auto_assigning_ipv6_blocks_ssh_but_allows_verified_cleanup(self):
        self.ipv6 = [{"Ipv6Address": "2001:db8::42"}]
        with self.assertRaises(ValueError):
            self.invoke("create")
        self.invoke("destroy")
        self.assertEqual(self.guests, [])
        self.assertEqual(self.writes, ["create", "destroy"])
        self.assertEqual(self.invoke("inspect"), {"state": "missing"})

    def test_not_found_is_not_proof_of_termination(self):
        self.invoke("create")
        self.not_found = True
        self.assertEqual(self.invoke("inspect"), {"state": "pending"})
        self.not_found = False
        self.invoke("destroy")
        self.assertEqual(self.writes, ["create", "destroy"])


class Hetzner(ManagedVm, unittest.TestCase):
    provider, identity = "hetzner", "81234"
    image, size = "123456789", "cpx22"
    credentials = dict(SSH, apiKey="ExampleHetznerToken")
    settings = {"location": "nbg1", "network": "123456", "networkCidr": CIDR, "sshKey": "pool-key"}
    probe_reads = {"/v1/networks/123456", "/v1/images/123456789", "/v1/server_types?name=cpx22"}

    def install_api(self):
        self.delayed = False
        self.enterContext(patch.object(http.client, "HTTPSConnection", side_effect=self.connect))

    def connect(self, host, timeout):
        self.assertEqual(host, "api.hetzner.cloud")
        connection = Mock()

        def response():
            method, path, body, headers = connection.request.call_args.args
            self.assertEqual(headers["Authorization"], "Bearer ExampleHetznerToken")
            self.assert_no_secrets((path, body))
            code, data = self.respond(method, path, json.loads(body) if body else None)
            stream = BytesIO(json.dumps(data).encode())
            stream.status = code
            return stream

        connection.getresponse.side_effect = response
        return connection

    def server(self):
        return {
            "id": 81234, "name": NAME, "labels": self.labels, "status": self.status, "locked": False,
            "location": {"name": "nbg1"}, "server_type": {"name": "cpx22"}, "image": {"id": 123456789},
            "rescue_enabled": False, "iso": None, "volumes": [], "backup_window": None,
            "public_net": {"ipv4": None, "ipv6": None, "floating_ips": []},
            "private_net": [{"network": 123456, "ip": self.address}],
        }

    def respond(self, method, path, body):
        if method == "GET":
            self.reads.add(path)
            if path == "/v1/networks/123456":
                return 200, {"network": {"id": 123456, "ip_range": CIDR}}
            if path == "/v1/images/123456789":
                return 200, {"image": {"id": 123456789, "type": "snapshot", "status": "available"}}
            if path == "/v1/server_types?name=cpx22":
                return 200, {"server_types": [{"name": "cpx22", "cores": 2, "memory": 4}]}
            if path == "/v1/servers?name=" + NAME:
                servers = [self.server()] if self.status and not self.lost else []
                return 200, {"servers": servers, "meta": {"pagination": {"next_page": None}}}
            if path == "/v1/servers/81234":
                if self.delayed or not self.status:
                    self.delayed = False
                    return 404, {"error": {"code": "not_found", "message": "Server not found"}}
                return 200, {"server": self.server()}
            if path == "/v1/actions/423":
                return 200, {"action": {
                    "id": 423, "command": "create_server", "status": "success",
                    "resources": [{"type": "server", "id": 81234}],
                }}
        if method == "POST" and path == "/v1/servers":
            labels = body.pop("labels")
            self.assertEqual(body, {
                "name": NAME, "image": self.image, "server_type": self.size, "location": "nbg1",
                "ssh_keys": ["pool-key"], "networks": [123456], "start_after_create": True,
                "public_net": {"enable_ipv4": False, "enable_ipv6": False},
            })
            self.launched(labels)
            if self.lost:
                raise http.client.RemoteDisconnected()
            self.delayed = True
            return 201, {
                "server": dict(self.server(), status="initializing", locked=True),
                "action": {"id": 423, "command": "create_server", "status": "running"},
                "next_actions": [],
            }
        if method == "POST" and path == "/v1/servers/81234/actions/shutdown":
            self.writes.append("stop")
            self.status = "off"
            return 201, {"action": {"id": 424, "command": "shutdown_server", "status": "running"}}
        if method == "POST" and path == "/v1/servers/81234/actions/poweron":
            self.writes.append("start")
            self.status = "running"
            return 201, {"action": {"id": 425, "command": "start_server", "status": "running"}}
        if method == "DELETE" and path == "/v1/servers/81234":
            self.writes.append("destroy")
            self.status = None
            return 200, {"action": {"id": 426, "command": "delete_server", "status": "running"}}
        self.fail(f"Unexpected Hetzner request: {method} {path}")


if __name__ == "__main__":
    unittest.main()
