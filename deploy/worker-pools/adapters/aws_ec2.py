"""Private EC2 instances with one encrypted EBS root disk."""

import os
import re

import boto3
from botocore.config import Config
from botocore.exceptions import ClientError, HTTPClientError

from cloud_vm import Job, Machine, Rejected, private_file, require


class EC2:
    def __init__(self, job: Job):
        self.job = job
        self.config = c = job.config
        require(re.fullmatch(r"ami-[0-9a-f]{17}", c["image"]))
        require(re.fullmatch(r"[0-9]{12}", c["account"]))
        require(re.fullmatch(r"[a-z]{2}-[a-z]+-[0-9]+", c["region"]))
        require(re.fullmatch(r"subnet-[0-9a-f]{17}", c["subnet"]))
        require(re.fullmatch(r"sg-[0-9a-f]{17}", c["securityGroup"]))
        os.environ.update(
            AWS_CONFIG_FILE=os.devnull,
            AWS_SHARED_CREDENTIALS_FILE=os.devnull,
            AWS_EC2_METADATA_DISABLED="true",
            AWS_STS_REGIONAL_ENDPOINTS="regional",
        )
        if job.credentials is None:
            os.environ["AWS_SHARED_CREDENTIALS_FILE"] = str(private_file(job.directory / "credentials"))
            session = boto3.Session(region_name=c["region"])
            require(session.get_credentials().method == "shared-credentials-file")
        else:
            # Never render user input into AWS config, which can select external credential helpers.
            keys = job.credentials
            require(re.fullmatch(r"[A-Za-z0-9]+", keys["accessKeyId"]))
            session = boto3.Session(
                region_name=c["region"],
                aws_access_key_id=keys["accessKeyId"],
                aws_secret_access_key=keys["secretAccessKey"],
                aws_session_token=keys.get("sessionToken"),
            )
            require(session.get_credentials().method == "explicit")
        options = Config(connect_timeout=3, read_timeout=3, retries={"total_max_attempts": 1})
        require(session.client("sts", config=options).get_caller_identity()["Account"] == c["account"])
        self.api = session.client("ec2", config=options)

    def plan(self):
        c = self.config
        (size,) = self.api.describe_instance_types(InstanceTypes=[c["size"]])["InstanceTypes"]
        require(size["VCpuInfo"]["DefaultVCpus"] == c["cpus"])
        require(size["MemoryInfo"]["SizeInMiB"] == c["memoryMb"])
        (image,) = self.api.describe_images(ImageIds=[c["image"]], Owners=["self"])["Images"]
        require(not image["Public"] and image["RootDeviceType"] == "ebs" and image["State"] == "available")
        (disk,) = image["BlockDeviceMappings"]
        require(disk["DeviceName"] == image["RootDeviceName"] and disk["Ebs"]["Encrypted"])
        labels = {**self.job.labels, "Name": self.job.name}
        tags = [{"Key": key, "Value": value} for key, value in labels.items()]
        return {
            "ClientToken": self.job.resource,
            "MinCount": 1,
            "MaxCount": 1,
            "ImageId": c["image"],
            "InstanceType": c["size"],
            "InstanceInitiatedShutdownBehavior": "stop",
            "MetadataOptions": {"HttpEndpoint": "disabled"},
            "NetworkInterfaces": [
                {
                    "DeviceIndex": 0,
                    "SubnetId": c["subnet"],
                    "Groups": [c["securityGroup"]],
                    "AssociatePublicIpAddress": False,
                    "DeleteOnTermination": True,
                }
            ],
            "BlockDeviceMappings": [{"DeviceName": disk["DeviceName"], "Ebs": {"DeleteOnTermination": True}}],
            "TagSpecifications": [{"ResourceType": kind, "Tags": tags} for kind in ("instance", "volume")],
        }

    def launch(self, plan):
        try:
            result = self.api.run_instances(**plan)
        except HTTPClientError:
            return None
        except ClientError as error:
            status = error.response["ResponseMetadata"]["HTTPStatusCode"]
            code = error.response["Error"]["Code"]
            if status in (400, 401, 403) and code not in ("RequestTimeout", "IdempotentParameterMismatch"):
                raise Rejected from None
            return None
        (instance,) = result["Instances"]
        return instance["InstanceId"]

    def find(self, expected):
        if expected:
            require(re.fullmatch(r"i-[0-9a-f]{17}", expected))
            try:
                result = self.api.describe_instances(InstanceIds=[expected])
            except ClientError as error:
                if error.response["Error"]["Code"] == "InvalidInstanceID.NotFound":
                    # EC2 can return this after a successful launch or terminate call.
                    # Only an observed terminated state confirms that billing can stop.
                    return Machine(expected, "pending")
                raise
        else:
            result = self.api.describe_instances(
                Filters=[{"Name": "client-token", "Values": [self.job.resource]}]
            )
        require(not result.get("NextToken"))
        if not result["Reservations"] and not expected:
            return None
        (reservation,) = result["Reservations"]
        require(reservation["OwnerId"] == self.config["account"])
        (row,) = reservation["Instances"]
        identity = row["InstanceId"]
        require(re.fullmatch(r"i-[0-9a-f]{17}", identity) and (not expected or identity == expected))
        require(row["ClientToken"] == self.job.resource)
        tags = {tag["Key"]: tag["Value"] for tag in row["Tags"]}
        self.job.check_labels(tags)
        require(tags["Name"] == self.job.name and row["ImageId"] == self.config["image"])
        state = row["State"]["Name"]
        if state == "terminated":
            return Machine(identity, "missing")
        if state in ("shutting-down", "pending", "stopping"):
            return Machine(identity, "pending")

        require(state in ("running", "stopped") and row["InstanceType"] == self.config["size"])
        require(not row.get("IamInstanceProfile") and not row.get("PublicIpAddress"))
        require(row["MetadataOptions"]["HttpEndpoint"] == "disabled")
        require(row["SubnetId"] == self.config["subnet"])
        (nic,) = row["NetworkInterfaces"]
        (group,) = nic["Groups"]
        require(group["GroupId"] == self.config["securityGroup"])
        (root,) = row["BlockDeviceMappings"]
        require(root["DeviceName"] == row["RootDeviceName"] and root["Ebs"]["DeleteOnTermination"])
        # A subnet can automatically assign IPv6. Refuse SSH but retain the verified cleanup target.
        if nic.get("Ipv6Addresses"):
            return Machine(identity, "error")
        return Machine(identity, state, row["PrivateIpAddress"])

    def change(self, action, identity):
        operation = {
            "start": self.api.start_instances,
            "stop": self.api.stop_instances,
            "destroy": self.api.terminate_instances,
        }[action]
        operation(InstanceIds=[identity])
