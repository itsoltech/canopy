import type { ui } from "@canopy/contracts";
import { addressKind } from "#lib/features/network/network.ts";
import type { SelectOption } from "#lib/shared/ui/listbox.ts";
import type { ListenerSettings } from "./external-mcp.svelte.ts";

export function savedListenerSettings(status: ui.ExternalMcpStatus): ListenerSettings {
  const managed = status.exposure === "proxy" || status.exposure === "tailscale";

  return {
    enabled: status.enabled,
    origin: managed ? status.proxyOrigin : status.origin,
    port: status.portAutomatic ? 0 : status.port,
    exposure: managed ? status.exposure : undefined,
    listenHost: managed ? status.listenHostPreference : undefined,
    tailscalePort: managed ? status.tailscalePort : undefined,
  };
}

export function listenInterfaceOptions(status: ui.ExternalMcpStatus, selected: string): SelectOption[] {
  const defaultHost = status.defaultListenHost;

  const options: SelectOption[] = [
    {
      value: "",
      label: defaultHost ? `Default (${defaultHost})` : "Default",
      description: "Recommended for most setups.",
    },
  ];

  for (const { host, interfaceName, kind } of status.listenInterfaces) {
    if (options.some((option) => option.value === host)) continue;
    const network = kind === "loopback" ? "This computer" : addressKind(kind).label;
    const description = [interfaceName, network].filter(Boolean).join(" · ");
    options.push({ value: host, label: host, description });
  }

  if (selected && !options.some((option) => option.value === selected))
    options.push({
      value: selected,
      label: `${selected} (unavailable)`,
      description: "This address is no longer available on the gateway.",
      disabled: true,
    });

  return options;
}

export function parseOrigin(input: string): string | undefined {
  if (!input) return "";
  const url = input.length <= 2048 ? URL.parse(input) : null;

  if (!url || !/^https?:\/\/[^/@\\\s?#]+\/?$/i.test(input) || url.pathname !== "/") return;
  const host = url.hostname;

  const localHttp =
    url.protocol === "http:" && (host === "localhost" || host === "[::1]" || /^127\.(\d{1,3}\.){2}\d{1,3}$/.test(host));

  if (url.protocol === "https:" || localHttp) return url.origin;
}

export function portError(value: string, minimum: number) {
  const port = Number(value);

  return /^\d+$/.test(value) && port >= minimum && port <= 65535
    ? ""
    : `Enter a whole number from ${minimum} to 65535.`;
}

export function mayChangeEndpoint(status: ui.ExternalMcpStatus, settings: ListenerSettings) {
  if (!status.origin) return false;

  if (settings.exposure !== "tailscale") return settings.origin !== status.origin;

  if (status.exposure !== "tailscale") return true;

  if (settings.tailscalePort === status.tailscalePort) return false;

  if (status.origin !== status.tailscale?.url) return true;
  const previousPort = Number(URL.parse(status.origin)?.port || 443);

  return settings.tailscalePort !== previousPort;
}
