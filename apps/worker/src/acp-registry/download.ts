import { lookup } from "node:dns/promises";
import { abortable } from "../agent-tools/device-pool-state.ts";
import { connectBotDownload, publicBotAddress, type BotDownloadResponse } from "../bots/download.ts";
import { RegistryError, registryHttpsUrl } from "./manifest.ts";

export const registryUrl = "https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json";

export class RegistryHttpError extends RegistryError {
  constructor(readonly status: number) {
    super(`The ACP Registry download returned HTTP ${status}.`);
  }
}

export type RegistryDownload = (
  url: string,
  signal: AbortSignal,
) => Promise<BotDownloadResponse & { finalUrl?: string }>;

/** Resolve and pin a public IP for every HTTPS hop. No cookie jar, auth headers or ambient proxy configuration. */
export const openDownload: RegistryDownload = async (source, signal) => {
  let url = registryHttpsUrl(source);

  for (let hop = 0; hop <= 5; hop++) {
    signal.throwIfAborted();
    const host = url.hostname.replace(/^\[|\]$/g, "");
    const addresses = await abortable(lookup(host, { all: true }), signal);

    if (!addresses[0] || addresses.some(({ address }) => !publicBotAddress(address)))
      throw new RegistryError("The ACP Registry download must use a public address.");

    const response = await connectBotDownload(url, addresses[0], signal);

    if (response.status === 200) return { ...response, finalUrl: url.href };
    response.close();
    const location = response.headers.get("location");

    if (![301, 302, 303, 307, 308].includes(response.status) || !location) throw new RegistryHttpError(response.status);
    url = registryHttpsUrl(new URL(location, url).href);
  }

  throw new RegistryError("The ACP Registry download redirected too many times.");
};

export async function* downloadBytes(open: RegistryDownload, url: string, limit: number, signal: AbortSignal) {
  const response = await open(url, signal);
  let size = 0;

  try {
    if (response.status !== 200) throw new RegistryHttpError(response.status);
    const length = response.headers.get("content-length");

    if (length !== null && (!/^\d+$/.test(length) || Number(length) > limit))
      throw new RegistryError("The ACP Registry download exceeds its size limit.");

    for await (const chunk of response.body) {
      signal.throwIfAborted();
      size += chunk.byteLength;

      if (size > limit) throw new RegistryError("The ACP Registry download exceeds its size limit.");
      yield chunk;
    }

    if (!size || (length !== null && Number(length) !== size))
      throw new RegistryError("The ACP Registry download was incomplete.");
  } finally {
    response.close();
  }
}
