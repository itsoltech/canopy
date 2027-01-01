import type { ui } from "@canopy/contracts";
import type { Credential, PublicField } from "./catalog.ts";

export const dockerHostOptions = [
  { value: "gateway", label: "Gateway", description: "Use the Docker engine configured for the gateway." },
  { value: "worker", label: "Existing worker", description: "Use Docker through a permanent worker on this gateway." },
  {
    value: "ssh",
    label: "Remote via SSH",
    description: "Connect to a Docker host with a private key and a verified host fingerprint.",
  },
  { value: "tls", label: "Remote via TLS", description: "Connect to a Docker API with mutual TLS." },
];

export function dockerHostMode(config: ui.PoolConfiguration) {
  return config.settings["dockerHost"] ?? "gateway";
}

export function selectDockerHost(config: ui.PoolConfiguration, mode: string, original?: ui.PoolConfiguration) {
  if (
    config.infrastructure !== "docker" ||
    mode === dockerHostMode(config) ||
    !dockerHostOptions.some((option) => option.value === mode)
  )
    return;

  const restore =
    original && original.revision && original.revision === config.revision && dockerHostMode(original) === mode;

  config.settings = restore ? { ...original.settings, dockerHost: mode } : { dockerHost: mode };
  config.credentials = {};
  config.storedCredentials = restore ? [...original.storedCredentials] : [];

  if (mode === "ssh" || mode === "tls") config.settings["port"] ??= mode === "ssh" ? "22" : "2376";
}

interface DockerFields {
  settings: PublicField[];
  credentials: Credential[];
  editHint?: string;
}

const address: PublicField[] = [
  {
    key: "host",
    label: "Host name or IP address",
    example: "docker.example.com",
    pattern: /^(?:[a-z\d][a-z\d.-]{0,252}|(?=[a-f\d.]*:)[a-f\d:.]{2,45})$/i,
  },
  { key: "port", label: "Port", example: "2376", pattern: /^[1-9]\d{0,4}$/ },
];

export function dockerFields(config: ui.PoolConfiguration): DockerFields {
  switch (dockerHostMode(config)) {
    case "ssh":
      return {
        settings: [
          address[0]!,
          { ...address[1]!, example: "22" },
          { key: "user", label: "SSH user", example: "canopy", pattern: /^[a-z_][a-z\d._-]{0,63}$/i },
          {
            key: "hostFingerprint",
            label: "SSH host fingerprint",
            example: "SHA256:…",
            pattern: /^SHA256:[a-zA-Z0-9+/]{42}[AEIMQUYcgkosw048]$/,
          },
        ],
        credentials: [{ key: "identity", label: "SSH private key", multiline: true }],
        editHint: "Re-enter the private key if you change the host, port, user or fingerprint.",
      };
    case "tls":
      return {
        settings: address,
        credentials: [
          { key: "caCertificate", label: "CA certificate (PEM)", multiline: true },
          { key: "clientCertificate", label: "Client certificate (PEM)", multiline: true },
          { key: "clientKey", label: "Client private key (PEM)", multiline: true },
        ],
        editHint:
          "Re-enter all three credentials if you change the host or port. If you replace the CA, re-enter the client certificate and key.",
      };
    default:
      return { settings: [], credentials: [] };
  }
}

export function dockerHostError(config: ui.PoolConfiguration, workers: ui.PoolDockerWorker[]) {
  if (config.infrastructure !== "docker") return "";
  const mode = dockerHostMode(config);

  if (!dockerHostOptions.some((option) => option.value === mode)) return "Choose a Docker host.";

  if (mode === "worker" && !workers.some((worker) => worker.id === config.settings["workerId"]))
    return "Choose a permanent worker that supports Docker pools.";

  return "";
}

export function dockerEndpoint(settings: Record<string, string>) {
  const { dockerHost, workerId, host, port, user } = settings;

  if (dockerHost === "worker") return workerId ?? "";

  if (!host || (dockerHost !== "tls" && dockerHost !== "ssh")) return "";
  const address = host.includes(":") ? "[" + host + "]" : host;

  return (dockerHost === "ssh" && user ? user + "@" : "") + address + (port ? ":" + port : "");
}

function label(mode: string, target: string, workers: ui.PoolDockerWorker[]) {
  if (mode === "worker") {
    const worker = workers.find((item) => item.id === target);

    if (!worker) return target ? "Worker · " + target : "Choose a worker";
    const duplicate = workers.some((w) => w.name === worker.name && w.id !== worker.id);

    return ["Worker", worker.name, duplicate && worker.id.slice(-8), !worker.online && "Offline"]
      .filter(Boolean)
      .join(" · ");
  }

  if (mode === "gateway" || !mode) return "Gateway";

  return [mode.toUpperCase(), target].filter(Boolean).join(" · ");
}

export function dockerHostLabel(pool: ui.WorkerPool, workers: ui.PoolDockerWorker[] = []) {
  return pool.driver === "docker" ? label(pool.dockerHost, pool.dockerTarget, workers) : "";
}

export function dockerDraftLabel(config: ui.PoolConfiguration, workers: ui.PoolDockerWorker[] = []) {
  return config.infrastructure === "docker"
    ? label(dockerHostMode(config), dockerEndpoint(config.settings), workers)
    : "";
}
