import { isLoopback } from "@canopy/transport/web-ingress";

type Env = Readonly<Record<string, string | undefined>>;

/** The process listener (BFF, workers) binds to loopback unless the deployment sets CANOPY_HOST. */
export function processHost(env: Env): string {
  return env["CANOPY_HOST"]?.trim() || "127.0.0.1";
}

/**
 * Warns when the process listener serves cleartext h2c beyond this computer. Compose binds 0.0.0.0 inside the
 * container on its private control network and publishes the port on host loopback, so containers stay silent.
 */
export function exposedProcessWarning(env: Env, kind: string): string | undefined {
  const host = processHost(env);

  if (isLoopback(host) || (env["CANOPY_TLS_CERT"] && env["CANOPY_TLS_KEY"]) || kind === "docker") return undefined;

  return `gateway: CANOPY_HOST=${host} serves the process port without TLS to other computers. Set CANOPY_HOST=127.0.0.1, or set CANOPY_TLS_CERT and CANOPY_TLS_KEY.`;
}
