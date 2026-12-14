import { Schema } from "effect";
import { PoolNetworkError } from "./network-error.ts";

const tag = "tag:canopy-worker";
const access = Schema.Struct({ access_token: Schema.NonEmptyString });
const auth = Schema.Struct({ key: Schema.String.check(Schema.isPattern(/^tskey-auth-[a-zA-Z0-9_-]+$/)) });

async function post<T>(
  path: string,
  schema: Schema.Decoder<T>,
  body: string | URLSearchParams,
  signal?: AbortSignal,
  token?: string,
) {
  const timeout = AbortSignal.timeout(15_000);

  try {
    const response = await fetch("https://api.tailscale.com/api/v2/" + path, {
      method: "POST",
      redirect: "error",
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      headers: token ? { Authorization: "Bearer " + token, "Content-Type": "application/json" } : {},
      body,
    });

    if (!response.ok) {
      await response.body?.cancel();

      if (response.status === 429)
        throw new PoolNetworkError("Tailscale received too many requests. Wait a moment and retry.");

      if (response.status >= 500) throw new PoolNetworkError("Tailscale is unavailable. Try again later.");
      const action = token ? "create a Tailscale key" : "authorize Tailscale";
      throw new PoolNetworkError(
        `Canopy couldn’t ${action} (HTTP ${response.status}). Check the OAuth secret and auth_keys write access for tag:canopy-worker.`,
      );
    }

    return Schema.decodeUnknownSync(schema)(await response.json());
  } catch (error) {
    if (error instanceof PoolNetworkError) throw error;
    // Neither the HTTP body nor a decoder error may reach a lease, log or RPC.
    throw new PoolNetworkError(
      "Canopy couldn’t reach Tailscale. Check the gateway’s internet connection and try again.",
    );
  }
}

export async function tailscaleAccess(secret: string, signal?: AbortSignal) {
  // As in the Tailscale CLI, the client secret identifies the OAuth client.
  const body = new URLSearchParams({
    grant_type: "client_credentials",
    client_id: secret.split("-")[2] ?? "",
    client_secret: secret,
    scope: "auth_keys",
    tags: tag,
  });

  return (await post("oauth/token", access, body, signal)).access_token;
}

export async function joinKey(secret: string, signal?: AbortSignal) {
  const token = await tailscaleAccess(secret, signal);
  const create = { reusable: false, ephemeral: true, preauthorized: true, tags: [tag] };
  const body = JSON.stringify({ capabilities: { devices: { create } }, expirySeconds: 300 });

  return (await post("tailnet/-/keys", auth, body, signal, token)).key;
}
