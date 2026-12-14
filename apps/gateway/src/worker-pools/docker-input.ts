import type { ui } from "@canopy/contracts";
import { createPrivateKey, X509Certificate } from "node:crypto";
import { isIPv4, isIPv6 } from "node:net";
import { isDeepStrictEqual } from "node:util";
import { utils } from "ssh2";
import { z } from "zod";
import { InvalidError } from "../errors.ts";
import { credentialText } from "./configuration-fields.ts";
import type { ManagedAccess } from "./driver.ts";

const host = z.string().refine((value) => {
  if (value.length > 253 || value.includes("%")) return false;

  if (isIPv6(value) || isIPv4(value)) return true;

  return (
    !/^[\d.]+$/.test(value) && value.split(".").every((label) => /^[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/i.test(label))
  );
});

const port = z
  .string()
  .regex(/^[1-9]\d{0,4}$/)
  .refine((value) => Number(value) <= 65535);

const connection = z.discriminatedUnion("dockerHost", [
  z.strictObject({ dockerHost: z.literal("gateway") }),
  z.strictObject({ dockerHost: z.literal("worker"), workerId: z.uuid() }),
  z.strictObject({
    dockerHost: z.literal("ssh"),
    host,
    port: port.default("22"),
    user: z.string().regex(/^[a-z_][a-z\d._-]{0,63}$/i),
    hostFingerprint: z.string().regex(/^SHA256:[a-zA-Z0-9+/]{42}[AEIMQUYcgkosw048]$/),
  }),
  z.strictObject({ dockerHost: z.literal("tls"), host, port: port.default("2376") }),
]);

const pem = z.string().refine(credentialText);
const sshCredentials = z.strictObject({ identity: pem });
const tlsCredentials = z.strictObject({ caCertificate: pem, clientCertificate: pem, clientKey: pem });

// Parsers may ignore extra PEM blocks or trailing text. Require one complete block per key or certificate.
function pemLabel(value: string) {
  const block = /^-----BEGIN ([A-Z0-9 ]+)-----\r?\n([A-Za-z0-9+/\r\n]+={0,2})\r?\n-----END \1-----$/.exec(value.trim());
  const body = block?.[2]?.replaceAll(/[\r\n]/g, "");

  return body && Buffer.from(body, "base64").toString("base64") === body ? block?.[1] : undefined;
}

function validIdentity(value: string) {
  if (!pemLabel(value)?.endsWith(" PRIVATE KEY")) return false;

  try {
    const key = utils.parseKey(value);

    return !(key instanceof Error) && key.isPrivateKey();
  } catch {
    return false;
  }
}

function certificates(value: string) {
  return value
    .trim()
    .split(/(?=-----BEGIN CERTIFICATE-----)/)
    .map((text) => {
      if (pemLabel(text) !== "CERTIFICATE") throw new Error("Invalid certificate");

      return new X509Certificate(text.trim());
    });
}

function validTls({ caCertificate, clientCertificate, clientKey }: z.infer<typeof tlsCredentials>) {
  const label = pemLabel(clientKey);

  if (label !== "PRIVATE KEY" && label !== "RSA PRIVATE KEY" && label !== "EC PRIVATE KEY") return false;

  try {
    const [leaf] = certificates(clientCertificate);

    return (
      certificates(caCertificate).every((cert) => cert.ca) && leaf?.checkPrivateKey(createPrivateKey(clientKey.trim()))
    );
  } catch {
    return false;
  }
}

export function dockerInput(input: ui.PoolConfiguration, stored?: ManagedAccess): ManagedAccess {
  const legacy = !Object.hasOwn(input.settings, "dockerHost");
  const previous = stored?.settings["dockerHost"] ?? "gateway";

  if (legacy && previous !== "gateway")
    throw new InvalidError("This pool uses a different Docker host. Update Canopy and reopen the pool.");

  const result = connection.safeParse({ dockerHost: "gateway", ...input.settings });

  if (!result.success)
    throw new InvalidError("The Docker connection settings are invalid. Check the host and connection details.");

  const settings = result.data;
  const infrastructure = input.infrastructure;
  const supplied = input.credentials;

  if (settings.dockerHost === "gateway" || settings.dockerHost === "worker") {
    if (Object.keys(supplied).length)
      throw new InvalidError("This Docker host uses its own credentials. Remove the supplied credentials.");

    return { infrastructure, settings: legacy ? {} : settings, credentials: {} };
  }

  // Compare before merging. A new endpoint or trust anchor needs a complete set of fresh credentials.
  const prior = stored && connection.safeParse(stored.settings);

  const reuse =
    stored &&
    prior?.success &&
    isDeepStrictEqual(prior.data, settings) &&
    (!Object.hasOwn(supplied, "caCertificate") || supplied["caCertificate"] === stored.credentials["caCertificate"]);

  const credentials = reuse ? { ...stored.credentials, ...supplied } : supplied;

  if (settings.dockerHost === "ssh") {
    const ssh = sshCredentials.safeParse(credentials);

    if (!ssh.success || !validIdentity(ssh.data.identity))
      throw new InvalidError("Docker needs an SSH private key. Enter an unencrypted OpenSSH or PEM key for this host.");
  } else {
    const tls = tlsCredentials.safeParse(credentials);

    if (!tls.success || !validTls(tls.data))
      throw new InvalidError(
        "The Docker TLS credentials are invalid. Enter the CA certificate, client certificate and matching private key in PEM format.",
      );
  }

  return { infrastructure, settings, credentials };
}
