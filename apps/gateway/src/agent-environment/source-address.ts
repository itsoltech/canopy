import { lookup } from "node:dns/promises";
import { publicIpv4 } from "../network/public-ipv4.ts";
import { sourceInvalid } from "./source-command.ts";

export async function publicSourceAddress(url: URL, signal?: AbortSignal) {
  if (url.protocol !== "https:" || url.username || url.password)
    sourceInvalid("Use an HTTPS source without credentials in its URL.");
  const canceled = Promise.withResolvers<never>();
  const stop = () => canceled.reject(new Error("Source DNS lookup canceled."));
  signal?.addEventListener("abort", stop, { once: true });

  try {
    signal?.throwIfAborted();
    const addresses = await Promise.race([lookup(url.hostname, { all: true, family: 4 }), canceled.promise]);
    const first = addresses[0];

    if (!first || addresses.some((a) => !publicIpv4(a.address)))
      sourceInvalid("Sources must resolve to public addresses.");

    return first.address;
  } finally {
    signal?.removeEventListener("abort", stop);
  }
}
