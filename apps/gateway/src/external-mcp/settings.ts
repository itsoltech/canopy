import { isIP } from "node:net";
import { networkInterfaces } from "node:os";
import type { ui } from "@canopy/contracts";
import { Code, ConnectError } from "@connectrpc/connect";
import { isLoopback } from "@canopy/transport/web-ingress";
import { classify } from "../network/addresses.ts";
import type { ExternalMcpSettings } from "./store.ts";

export const DEFAULT_MCP_PORT = 24446;
export const DEFAULT_MCP_HOST = "127.0.0.1";

type Interface = { host: string; interfaceName: string; kind: string };

export function mcpInterfaces() {
  const found = new Map<string, Interface>();

  for (const [interfaceName, addresses] of Object.entries(networkInterfaces()))
    for (const address of addresses ?? []) {
      const { address: host, internal } = address;
      const kind = internal && isLoopback(host) ? "loopback" : classify(host, interfaceName);

      if (kind && !found.has(host)) found.set(host, { host, interfaceName, kind });
    }

  return [...found.values()];
}

export function mcpListenHost(value: string | undefined) {
  const host = value?.trim() || DEFAULT_MCP_HOST;

  if (!isIP(host)) throw new Error("CANOPY_MCP_HOST must be an IPv4 or IPv6 address");

  return host;
}

function publicOrigin(input: string) {
  const url = input.length <= 2048 ? URL.parse(input) : null;

  if (
    !url ||
    !/^https?:\/\/[^/@\\\s?#]+\/?$/i.test(input) ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    !(url.protocol === "https:" || (url.protocol === "http:" && isLoopback(url.hostname)))
  )
    throw new ConnectError("Enter an HTTPS origin such as https://mcp.example.com.", Code.InvalidArgument);

  return url.origin;
}

export function validateMcpSettings(
  input: ui.UpdateExternalMcpRequest,
  previous: ExternalMcpSettings,
): ExternalMcpSettings {
  if (!Number.isInteger(input.port) || (input.port !== 0 && (input.port < 1024 || input.port > 65535)))
    throw new ConnectError("Choose Automatic or enter a port between 1024 and 65535.", Code.InvalidArgument);
  const exposure = input.exposure ?? previous.exposure ?? "proxy";

  if (exposure !== "proxy" && exposure !== "tailscale")
    throw new ConnectError("Choose how apps connect to the MCP server.", Code.InvalidArgument);
  const listenHost = input.listenHost ?? previous.listenHost ?? "";

  if (listenHost && listenHost !== previous.listenHost && !mcpInterfaces().some((entry) => entry.host === listenHost))
    throw new ConnectError("Choose an address on this gateway.", Code.InvalidArgument);
  const tailscalePort = input.tailscalePort ?? previous.tailscalePort ?? 0;

  if (!Number.isInteger(tailscalePort) || tailscalePort < 0 || tailscalePort > 65535)
    throw new ConnectError("Choose Automatic or enter a Tailscale HTTPS port from 1 to 65535.", Code.InvalidArgument);
  const rawProxy = exposure === "tailscale" ? (previous.proxyOrigin ?? "") : input.origin.trim();
  const proxyOrigin = rawProxy || (exposure === "proxy" && input.enabled) ? publicOrigin(rawProxy) : "";

  return {
    ...previous,
    enabled: input.enabled,
    exposure,
    origin: exposure === "proxy" ? proxyOrigin : previous.origin,
    proxyOrigin,
    listenHost,
    port: input.port || previous.port,
    portAutomatic: input.port === 0,
    tailscalePort,
  };
}
