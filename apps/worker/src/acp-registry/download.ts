import { lookup } from "node:dns/promises";
import { abortable } from "../agent-tools/device-pool-state.ts";
import {
  connectBotDownload,
  publicBotAddress,
  type BotDownloadOptions,
  type BotDownloadResponse,
} from "../bots/download.ts";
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

type DownloadNetwork = Pick<BotDownloadOptions, "resolve" | "connect">;

const connectionErrors = new Set([
  "ECONNREFUSED",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "EADDRNOTAVAIL",
  "EAFNOSUPPORT",
  "ETIMEDOUT",
]);

async function connectPublicHost(
  url: URL,
  signal: AbortSignal,
  { resolve = (host) => lookup(host, { all: true }), connect = connectBotDownload }: DownloadNetwork,
) {
  signal.throwIfAborted();
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const addresses = await abortable(resolve(host), signal);
  const [first, ...remaining] = addresses;

  if (!first || addresses.some(({ address }) => !publicBotAddress(address)))
    throw new RegistryError("The ACP Registry download must use a public address.");

  let address = first;

  for (;;) {
    signal.throwIfAborted();

    try {
      return await connect(url, address, signal);
    } catch (error) {
      if (!(error instanceof Error && "code" in error && connectionErrors.has(String(error.code)))) throw error;
      // Try the other address family first when DNS lists several unreachable addresses together.
      const otherFamily = remaining.findIndex((candidate) => candidate.family !== address.family);
      const [next] = remaining.splice(Math.max(0, otherFamily), 1);

      if (!next) throw error;
      address = next;
    }
  }
}

/** Resolve and pin public IPs for every HTTPS hop. No cookie jar, auth headers or ambient proxy configuration. */
export async function openDownload(source: string, signal: AbortSignal, network: DownloadNetwork = {}) {
  let url = registryHttpsUrl(source);

  for (let hop = 0; hop <= 5; hop++) {
    const response = await connectPublicHost(url, signal, network);

    if (response.status === 200) return { ...response, finalUrl: url.href };
    response.close();
    const location = response.headers.get("location");

    if (![301, 302, 303, 307, 308].includes(response.status) || !location) throw new RegistryHttpError(response.status);
    url = registryHttpsUrl(new URL(location, url).href);
  }

  throw new RegistryError("The ACP Registry download redirected too many times.");
}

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
