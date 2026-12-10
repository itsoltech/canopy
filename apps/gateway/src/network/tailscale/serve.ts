import { userInfo } from "node:os";
import { Option, Schema } from "effect";
import type { JsonValue } from "@canopy/domain";
import type { Tailscale } from "./tailscale.ts";

/** HTTPS ports Canopy picks by itself: the standard one when it is free, else a fixed Canopy default. */
export const AUTOMATIC_PORTS = [443, 8447] as const;
export const ADMIN_DNS = "https://login.tailscale.com/admin/dns";

/** Exactly the Serve entry Canopy added (stored in network_access.tailscale_serve). */
export type ServeEntry = { port: number; host: string; target: string };

// Preserve additional fields on handlers so an ownership check can detect edits from newer CLIs.
const additionalFields = Schema.Record(Schema.String, Schema.Json);

const Tcp = Schema.optional(
  Schema.NullOr(
    Schema.Record(
      Schema.String,
      Schema.StructWithRest(
        Schema.Struct({
          HTTPS: Schema.optional(Schema.Boolean),
          HTTP: Schema.optional(Schema.Boolean),
          TCPForward: Schema.optional(Schema.String),
        }),
        [additionalFields],
      ),
    ),
  ),
);

const Handler = Schema.StructWithRest(Schema.Struct({ Proxy: Schema.optional(Schema.String) }), [additionalFields]);

const Web = Schema.optional(
  Schema.NullOr(
    Schema.Record(
      Schema.String,
      Schema.StructWithRest(
        Schema.Struct({ Handlers: Schema.optional(Schema.NullOr(Schema.Record(Schema.String, Handler))) }),
        [additionalFields],
      ),
    ),
  ),
);

const ServeMappings = Schema.Struct({
  TCP: Tcp,
  Web,
  AllowFunnel: Schema.optional(Schema.NullOr(Schema.Record(Schema.String, Schema.Boolean))),
});

// `tailscale serve status --json`: background entries, and foreground sessions (`tailscale serve` in a terminal).
const ServeConfig = Schema.Struct({
  ...ServeMappings.fields,
  Foreground: Schema.optional(Schema.NullOr(Schema.Record(Schema.String, ServeMappings))),
});

export type ServeConfig = typeof ServeConfig.Type;

const decodeConfig = Schema.decodeUnknownOption(ServeConfig);

export const decodeEntry = Schema.decodeUnknownOption(
  Schema.Struct({ port: Schema.Number, host: Schema.String, target: Schema.String }),
);

/** The serve config, or undefined when the CLI printed something else. An empty answer is an empty config. */
export function parseServeConfig(text: string): ServeConfig | undefined {
  if (!text.trim()) return {};

  try {
    const json: JsonValue = JSON.parse(text);

    return json === null ? {} : Option.getOrUndefined(decodeConfig(json));
  } catch {
    // An unreadable serve configuration cannot identify a managed endpoint.
    return undefined;
  }
}

/** Fixed argument arrays only. None of them ever contains "funnel" (a test checks every command built). */
export const serveStatusArgs = () => ["serve", "status", "--json"];

export const serveOnArgs = (port: number, target: string) => ["serve", "--bg", "--yes", `--https=${port}`, target];

export const serveOffArgs = (port: number) => ["serve", `--https=${port}`, "off"];

export const serveRootOffArgs = (port: number) => ["serve", `--https=${port}`, "--set-path=/", "off"];

const portOf = (key: string) => Number(key.slice(key.lastIndexOf(":") + 1));

function mappingPorts(config: typeof ServeMappings.Type) {
  return [
    ...Object.keys(config.TCP ?? {}),
    ...Object.keys(config.Web ?? {}),
    ...Object.keys(config.AllowFunnel ?? {}),
  ].map(portOf);
}

/** Every port Serve uses on this computer, in the background or in a terminal session. */
export function usedPorts(config: ServeConfig) {
  const ports = [config, ...Object.values(config.Foreground ?? {})].flatMap(mappingPorts);

  return new Set(ports.filter(Number.isInteger));
}

/** The entry is still exactly what Canopy added: its port proxies the web root to Canopy's front. */
export function ownsEntry(config: ServeConfig, entry: ServeEntry) {
  return (
    Boolean(config.TCP?.[String(entry.port)]?.HTTPS) &&
    config.Web?.[`${entry.host}:${entry.port}`]?.Handlers?.["/"]?.Proxy === entry.target
  );
}

export function hasFunnelConfig(config: ServeConfig, port: number) {
  return [config, ...Object.values(config.Foreground ?? {})].some((mapping) =>
    Object.keys(mapping.AllowFunnel ?? {}).some((key) => portOf(key) === port),
  );
}

/** Whether all configuration on this port is exactly the single background HTTPS proxy we installed. */
export function ownsExclusiveEntry(config: ServeConfig, entry: ServeEntry) {
  if (!ownsEntry(config, entry) || hasFunnelConfig(config, entry.port)) return false;
  const { port, host } = entry;
  const tcp = config.TCP?.[String(port)];
  const web = config.Web?.[`${host}:${port}`];
  const root = web?.Handlers?.["/"];

  return (
    Object.keys(tcp ?? {}).length === 1 &&
    Object.keys(web ?? {}).length === 1 &&
    Object.keys(web?.Handlers ?? {}).length === 1 &&
    Object.keys(root ?? {}).length === 1 &&
    Object.keys(config.Web ?? {}).filter((key) => portOf(key) === port).length === 1 &&
    !Object.values(config.Foreground ?? {}).some((session) => mappingPorts(session).includes(port))
  );
}

type ServeRuntime = Pick<Tailscale, "run">;

const serveQueues = new WeakMap<ServeRuntime, Promise<void>>();

/** Shares the Serve read/modify/verify transaction across Canopy features on this gateway. */
export function withServeLock<A>(tailscale: ServeRuntime, run: () => Promise<A>): Promise<A> {
  const next = (serveQueues.get(tailscale) ?? Promise.resolve()).then(run);
  serveQueues.set(
    tailscale,
    next.then(
      () => {},
      () => {},
    ),
  );

  return next;
}

const usedMessage = (port: number) =>
  `Port ${port} is already used by another Tailscale Serve entry. Choose another port.`;

/** The HTTPS port: the one chosen in Settings or the first free automatic one. Canopy's own entry counts as free. */
export function choosePort(config: ServeConfig, own: ServeEntry | undefined, requested: number | null) {
  const used = usedPorts(config);

  if (own) used.delete(own.port);

  if (requested !== null) {
    if (used.has(requested)) throw new Error(usedMessage(requested));

    return requested;
  }

  const free = AUTOMATIC_PORTS.find((port) => !used.has(port));

  if (free === undefined)
    throw new Error("Ports 443 and 8447 are used by other Tailscale Serve entries. Choose another port.");

  return free;
}

function osUser() {
  try {
    return userInfo().username;
  } catch {
    // The CLI can show its shell placeholder when the local username is unavailable.
    return "$USER";
  }
}

/** The CLI's refusal in words a person can act on. Never more than the first line of its output. */
export function serveError(stderr: string) {
  if (/access denied|permission denied|operator/i.test(stderr))
    return `Tailscale didn't let Canopy change Serve. Run “sudo tailscale set --operator=${osUser()}” once, then try again.`;

  if (/https.*(not enabled|disabled)|enable https|certificate/i.test(stderr))
    return "Turn on HTTPS certificates in the Tailscale admin console.";

  const line = stderr.trim().split("\n")[0]?.slice(0, 200) ?? "";

  return line ? `Tailscale Serve failed: ${line}` : "Tailscale Serve failed.";
}

/** The URL people open: the port is left out when it is 443. */
export const httpsUrl = (host: string, port: number) => (port === 443 ? `https://${host}` : `https://${host}:${port}`);
