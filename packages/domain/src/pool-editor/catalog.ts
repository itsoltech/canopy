export interface PublicField {
  key: string;
  label: string;
  example: string;
  pattern: RegExp;
  initial?: string;
}

export interface Credential {
  key: string;
  label: string;
  multiline?: boolean;
  wide?: boolean;
}

export interface Infrastructure {
  id: string;
  name: string;
  hint: string;
  image: PublicField;
  size?: PublicField;
  settings: PublicField[];
  credentials: Credential[];
  editHint?: string;
  cloud?: {
    settings: PublicField[];
    credentials: Credential[];
    credentialHint: string;
    size: PublicField;
    hourlyUsd: number;
  };
}

const identifier = /^[a-z\d][a-z\d._-]*$/i;
const numericId = /^[1-9]\d*$/;

function field(key: string, label: string, example: string, pattern = identifier, initial?: string): PublicField {
  return { key, label, example, pattern, ...(initial && { initial }) };
}

const apiKey = { key: "apiKey", label: "API key" };

const ssh = [
  { key: "identity", label: "SSH private key", multiline: true },
  { key: "knownHosts", label: "Verified host keys (known_hosts)", multiline: true },
];

const network = field("networkCidr", "Private network (CIDR)", "10.80.1.0/24", /^\d{1,3}(?:\.\d{1,3}){3}\/[1-9]\d?$/);

const region = field("region", "Region", "eu-central-1", /^[a-z]{2}-[a-z]+-\d+$/);
const location = field("location", "Location", "nbg1", /^[a-z\d]+$/);
const instanceType = field("size", "Instance type", "t3.medium");
const serverType = field("size", "Server type", "cpx22");
const hetznerCode = /^[a-z]+\d+$/;

function preset(field: PublicField, pattern = field.pattern) {
  return { ...field, pattern, initial: field.example };
}

const awsKeys = [
  { key: "accessKeyId", label: "Access key ID" },
  { key: "secretAccessKey", label: "Secret access key" },
  { key: "sessionToken", label: "Session token", wide: true },
];

const projectToken = { key: "apiKey", label: "Project token", wide: true };

export const infrastructureOptions: Infrastructure[] = [
  {
    id: "docker",
    name: "Docker",
    hint: "Build the image with Git, canopy-worker and the agent CLI on the selected Docker engine.",
    image: field("image", "Local image", "canopy-pool:build-1", /^[a-z\d][a-z\d._:/-]*(?:@sha256:[a-f\d]{64})?$/i),
    settings: [],
    credentials: [],
  },
  {
    id: "boat",
    name: "Boat",
    hint: "Save a clean Ubuntu snapshot with the Canopy worker service disabled.",
    image: field("image", "Snapshot name", "canopy-build-1", /^[a-z\d][a-z\d-]{0,62}$/),
    settings: [],
    credentials: [apiKey],
  },
  {
    id: "ec2",
    name: "AWS EC2",
    hint: "Use a private AMI with one encrypted EBS disk and SSH access from the gateway.",
    image: field("image", "AMI ID", "ami-0123456789abcdef0", /^ami-[a-f\d]{17}$/),
    size: instanceType,
    settings: [
      field("account", "AWS account ID", "123456789012", /^\d{12}$/),
      region,
      field("subnet", "Subnet ID", "subnet-0123456789abcdef0", /^subnet-[a-f\d]{17}$/),
      field("securityGroup", "Security group ID", "sg-0123456789abcdef0", /^sg-[a-f\d]{17}$/),
      network,
    ],
    credentials: [...awsKeys, ...ssh],
    cloud: {
      settings: [preset(region, /^(?:af|ap|ca|eu|il|me|mx|sa|us)-[a-z]+-[1-9]\d?$/)],
      credentials: awsKeys,
      credentialHint: "Use AWS keys with EC2 access in a region with a default VPC.",
      size: preset(instanceType),
      hourlyUsd: 0.06,
    },
  },
  {
    id: "hetzner",
    name: "Hetzner Cloud",
    hint: "Use a private snapshot with SSH access from the gateway.",
    image: field("image", "Snapshot ID", "123456789", numericId),
    size: serverType,
    settings: [
      location,
      field("sshKey", "SSH key name", "canopy-pool"),
      field("network", "Network ID", "123456", numericId),
      { ...network, example: "10.81.0.0/16" },
    ],
    credentials: [projectToken, ...ssh],
    cloud: {
      settings: [preset(location, hetznerCode)],
      credentials: [projectToken],
      credentialHint: "Use a project token with read and write access.",
      size: preset(serverType, hetznerCode),
      hourlyUsd: 0.015,
    },
  },
  {
    id: "daytona",
    name: "Daytona",
    hint: "Choose a Linux image available in this region and a project without shared secrets.",
    image: field("image", "Image ID", "img_example", /^img_[a-zA-Z\d_-]+$/),
    settings: [
      field("project", "Daytona project ID", "project-id"),
      field("region", "Region", "region-id"),
      field("diskGiB", "Disk (GiB)", "20", numericId, "20"),
    ],
    credentials: [apiKey],
  },
  {
    id: "e2b",
    name: "E2B",
    hint: "Use a private template that supports pausing and enter its default build ID.",
    image: field("image", "Template ID", "templateid"),
    settings: [field("build", "Default build ID", "build-id")],
    credentials: [apiKey],
  },
  {
    id: "kubernetes",
    name: "Kubernetes",
    hint: "Pin the worker image by digest and use a dedicated namespace with persistent storage.",
    image: field(
      "image",
      "Image with SHA-256 digest",
      "registry.example.com/worker@sha256:…",
      /^[a-z\d][a-z\d._:/-]*@sha256:[a-f\d]{64}$/,
    ),
    settings: [
      field("server", "API server URL", "https://api.example.com:6443", /^https:\/\/[^\s/?#@\\]+\/?$/i),
      field("namespace", "Namespace", "canopy-workers", /^[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/),
    ],
    credentials: [
      { key: "apiKey", label: "API token" },
      { key: "caCertificate", label: "CA certificate (PEM)", multiline: true },
    ],
    editHint: "Enter the API token again if you change the server or CA certificate.",
  },
  {
    id: "proxmox",
    name: "Proxmox",
    hint: "Match the pool ID and numeric template ID to the Proxmox adapter on the server.",
    image: field("image", "Template ID", "9000", numericId),
    settings: [
      field("host", "SSH host", "node.example.com", /^(?:[a-z\d][a-z\d.-]{0,252}|(?=[a-f\d.]*:)[a-f\d:.]{2,45})$/i),
      field("port", "SSH port", "22", numericId, "22"),
      field("user", "SSH user", "canopy", /^[a-z_][a-z\d._-]{0,63}$/i),
    ],
    credentials: ssh,
    editHint: "Enter the SSH private key again if you change the host, port, user or host keys.",
  },
];

export const infrastructureFor = (id: string) => infrastructureOptions.find((entry) => entry.id === id);

export function driverFor(id: string) {
  return id === "docker" || id === "boat" ? id : "external";
}

export function infrastructureChoices(adapters: string[]) {
  return infrastructureOptions
    .map(({ id, name }) => {
      const disabled = driverFor(id) === "external" && !adapters.includes(id);

      return { value: id, label: name, disabled, group: disabled ? "Unavailable on this gateway" : "Available" };
    })
    .sort((a, b) => Number(a.disabled) - Number(b.disabled));
}
