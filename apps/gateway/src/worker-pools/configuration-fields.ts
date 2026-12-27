import { Schema } from "effect";
import { isIPv4, isIPv6 } from "node:net";
import { httpsOrigin } from "./templates.ts";

type Fields = Record<string, (value: string) => boolean>;

type Infrastructure = {
  adapter?: string;
  image?: RegExp;
  needsSize?: boolean;
  settings: Fields;
  credentials: Fields;
};

// Match the private, network-aligned IPv4 ranges accepted by the VM adapter.
function privateNetwork(value: string) {
  const match = /^([\d.]+)\/([1-9]\d?)$/.exec(value);
  const address = match?.[1];
  const prefix = Number(match?.[2]);

  if (!address || !isIPv4(address) || prefix > 32) return false;
  const octets = address.split(".").map(Number);
  const base = octets.reduce((total, octet) => total * 256 + octet, 0);

  if (base % 2 ** (32 - prefix)) return false;
  const [first, second = 0] = octets;

  return (
    (first === 10 && prefix >= 8) ||
    (first === 172 && second >= 16 && second <= 31 && prefix >= 12) ||
    (first === 192 && second === 168 && prefix >= 16)
  );
}

const identifier = /^[a-z\d][a-z\d._-]*$/i;
const matches = (pattern: RegExp) => (value: string) => pattern.test(value);
const positive = (value: string) => /^[1-9]\d*$/.test(value) && Number.isSafeInteger(Number(value));
const token = (value: string) => value.length <= 4096 && /^[!-~]+$/.test(value);

export const credentialText = (value: string) =>
  Buffer.byteLength(value) <= 64 * 1024 && /\S/.test(value) && /^[\t\r\n\P{Cc}]+$/u.test(value);

const ssh = { identity: credentialText, knownHosts: credentialText };
const cloud = "cloud-adapter";

const boatCredentials = { apiKey: (value: string) => token(value) && !value.startsWith("tskey-") };

export const automaticMachines = new Map<string, Infrastructure>([
  [
    "ec2",
    {
      adapter: cloud,
      image: /^canopy:auto$/,
      needsSize: true,
      settings: { region: matches(/^(?:af|ap|ca|eu|il|me|mx|sa|us)-[a-z]+-[1-9]\d?$/) },
      credentials: {
        accessKeyId: (value) => token(value) && /^[a-z\d]+$/i.test(value),
        secretAccessKey: token,
        sessionToken: token,
      },
    },
  ],
  [
    "hetzner",
    {
      adapter: cloud,
      image: /^canopy:auto$/,
      needsSize: true,
      settings: { location: matches(/^[a-z\d]+$/) },
      credentials: { apiKey: (value) => token(value) && /^[a-z\d]+$/i.test(value) },
    },
  ],
]);

export const infrastructures: ReadonlyMap<string, Infrastructure> = new Map<string, Infrastructure>([
  ["docker", { settings: {}, credentials: {} }],
  ["boat", { settings: {}, credentials: boatCredentials }],
  [
    "ec2",
    {
      adapter: cloud,
      image: /^ami-[a-f\d]{17}$/,
      needsSize: true,
      settings: {
        account: matches(/^\d{12}$/),
        region: matches(/^[a-z]{2}-[a-z]+-\d+$/),
        subnet: matches(/^subnet-[a-f\d]{17}$/),
        securityGroup: matches(/^sg-[a-f\d]{17}$/),
        networkCidr: privateNetwork,
      },
      credentials: { accessKeyId: token, secretAccessKey: token, sessionToken: token, ...ssh },
    },
  ],
  [
    "hetzner",
    {
      adapter: cloud,
      image: /^[1-9]\d*$/,
      needsSize: true,
      settings: {
        location: matches(/^[a-z\d]+$/),
        network: positive,
        networkCidr: privateNetwork,
        sshKey: matches(identifier),
      },
      credentials: { apiKey: (value) => token(value) && /^[a-z\d]+$/i.test(value), ...ssh },
    },
  ],
  [
    "daytona",
    {
      adapter: cloud,
      image: /^img_[a-z\dA-Z_-]+$/,
      settings: { project: matches(identifier), region: matches(identifier), diskGiB: positive },
      credentials: { apiKey: token },
    },
  ],
  [
    "e2b",
    {
      adapter: cloud,
      image: identifier,
      settings: { build: matches(identifier) },
      credentials: { apiKey: token },
    },
  ],
  [
    "kubernetes",
    {
      adapter: "kubernetes.py",
      image: /^[a-z\d][a-z\d._:/-]*@sha256:[a-f\d]{64}$/,
      settings: {
        namespace: matches(/^[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/),
        server: Schema.is(httpsOrigin),
      },
      credentials: {
        apiKey: token,
        caCertificate: (value) => credentialText(value) && value.trim().startsWith("-----BEGIN CERTIFICATE-----"),
      },
    },
  ],
  [
    "proxmox",
    {
      adapter: "proxmox-gateway.py",
      image: /^[1-9]\d*$/,
      settings: {
        host: (value) => /^[a-z\d][a-z\d.-]{0,252}$/i.test(value) || (!value.includes("%") && isIPv6(value)),
        port: (value) => positive(value) && Number(value) <= 65535,
        user: matches(/^[a-z_][a-z\d._-]{0,63}$/i),
      },
      credentials: ssh,
    },
  ],
]);
