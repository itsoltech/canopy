import { isStaticPng } from "@canopy/domain/plugin-package";
import { iconDomain } from "#lib/shared/link-icon.ts";
import { discard, readBoundedBody } from "./bounded-body.ts";
import { fileResponse } from "./files.ts";

type Icon = Uint8Array<ArrayBuffer> | undefined;

type FetchIcon = (url: URL, init: RequestInit) => Promise<Response>;

const minute = 60_000;
const maxBytes = 16 * 1024;
const maxEntries = 256;

// Never follow a message URL or forward request headers, even when running on the owner's desktop.
async function download(domain: string, send: FetchIcon): Promise<Icon> {
  const url = new URL("https://t3.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON");
  url.searchParams.set("url", "https://" + domain);
  url.searchParams.set("size", "32");
  const signal = AbortSignal.timeout(3500);

  const response = await send(url, {
    headers: { accept: "image/png" },
    credentials: "omit",
    redirect: "error",
    signal,
  });

  if (
    response.status !== 200 ||
    response.redirected ||
    response.headers.get("content-type")?.split(";")[0]?.trim() !== "image/png"
  ) {
    discard(response.body);

    return;
  }

  const bytes = await readBoundedBody(response, maxBytes, signal, new Error("Icon exceeds byte limit"));

  return isStaticPng(bytes, 64) ? bytes : undefined;
}

export function linkIconHandler(send: FetchIcon) {
  const cache = new Map<string, { bytes: Icon; expires: number }>();
  const pending = new Map<string, Promise<Icon>>();
  let resetAt = 0;
  let requests = 0;

  function lookup(domain: string) {
    const now = Date.now();
    const cached = cache.get(domain);

    if (cached && cached.expires > now) return cached.bytes;
    const active = pending.get(domain);

    if (active) return active;

    if (now >= resetAt) {
      resetAt = now + minute;
      requests = 0;
    }

    if (pending.size >= 12 || requests >= 60) return;
    requests++;

    const task = download(domain, send)
      .catch(() => undefined)
      .then((bytes) => {
        pending.delete(domain);
        cache.delete(domain);

        if (cache.size >= maxEntries) cache.delete(cache.keys().next().value!);
        cache.set(domain, { bytes, expires: now + (bytes ? 1440 : 5) * minute });

        return bytes;
      });

    pending.set(domain, task);

    return task;
  }

  return async (request: Request, domain: string) => {
    if (
      request.headers.get("sec-fetch-site") !== "same-origin" ||
      request.headers.get("sec-fetch-dest") !== "image" ||
      iconDomain(domain) !== domain
    )
      return new Response(null, { status: 403 });

    const bytes = await lookup(domain);

    if (!bytes) return new Response(null, { status: 204, headers: { "cache-control": "private, max-age=60" } });
    const response = fileResponse(bytes, "image/png", { image: true, name: "icon.png" });
    response.headers.set("cache-control", "private, max-age=86400");

    return response;
  };
}
