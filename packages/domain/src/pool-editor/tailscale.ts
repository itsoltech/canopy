import type { ui } from "@canopy/contracts";

export const tailscaleCredential = { key: "tailscaleClientSecret", label: "Tailscale OAuth client secret" };
export const tailscaleAdmin = "https://console.tailscale.com/admin/settings/trust-credentials";

export function validTailscaleSecret(secret: string) {
  return secret.length <= 4096 && /^tskey-client-[a-zA-Z0-9_-]+$/.test(secret);
}

export function localPoolDocker(config: ui.PoolConfiguration) {
  return config.infrastructure === "docker" && (config.settings["dockerHost"] ?? "gateway") === "gateway";
}

export function usesTailnet(config: ui.PoolConfiguration, defaults?: ui.PoolConnectionDefaults) {
  return (
    config.connectionMode === "tailscale" ||
    (config.connectionMode === "auto" &&
      !!defaults?.tailscaleRevision &&
      (!localPoolDocker(config) || !defaults.dockerUrl))
  );
}

export function poolUsesTailscale(config: ui.PoolConfiguration, snapshot: ui.WorkerPoolsSnapshot) {
  return usesTailnet(config, snapshot.connectionDefaults);
}

export function applyPoolRoute(config: ui.PoolConfiguration, defaults?: ui.PoolConnectionDefaults) {
  if (config.connectionMode === "tunnel") {
    config.gatewayUrl = "https://127.0.0.1:9443";
    config.fingerprint = "";
  } else if (usesTailnet(config, defaults)) {
    config.gatewayUrl = defaults?.tailscaleUrl ?? "";
    config.fingerprint = defaults?.tailscaleFingerprint ?? "";
  } else if (config.connectionMode === "auto" && localPoolDocker(config) && defaults?.dockerUrl) {
    config.gatewayUrl = defaults.dockerUrl;
    config.fingerprint = defaults.dockerFingerprint;
  } else {
    config.gatewayUrl = defaults?.gatewayUrl ?? "";
    config.fingerprint = defaults?.fingerprint ?? "";
  }
}

export function setConnectionMode(config: ui.PoolConfiguration, mode: string, snapshot: ui.WorkerPoolsSnapshot) {
  if (
    (mode === "direct" || !mode) &&
    (!config.connectionMode || config.connectionMode === "direct") &&
    config.gatewayUrl
  )
    return;
  config.connectionMode = mode;
  applyPoolRoute(config, snapshot.connectionDefaults);
}
