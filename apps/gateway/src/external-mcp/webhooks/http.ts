import { createHmac } from "node:crypto";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { postPinnedStatus, publicAddress } from "../../connectors/oauth-egress.ts";
import { OAuthConnectFailure, type Address } from "../../connectors/oauth-network.ts";

type WebhookRequest = {
  url: string;
  authType: "hmac_sha256" | "bearer" | "none";
  signatureHeader: string;
  secret: string;
  body: string;
  signal: AbortSignal;
};

const reservedHeaders = new Set([
  "access-control-request-headers",
  "access-control-request-method",
  "authorization",
  "connection",
  "cookie",
  "cookie2",
  "date",
  "dnt",
  "expect",
  "forwarded",
  "host",
  "keep-alive",
  "origin",
  "range",
  "referer",
  "set-cookie",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
  "user-agent",
  "via",
  "x-http-method",
  "x-http-method-override",
  "x-method-override",
  "x-original-url",
  "x-real-ip",
  "x-rewrite-url",
]);

export function validSignatureHeader(header: string): boolean {
  return (
    /^[a-zA-Z0-9][a-zA-Z0-9-]{0,99}$/.test(header) &&
    !/^(?:accept|content|proxy|sec|x-forwarded)(?:-|$)/i.test(header) &&
    !reservedHeaders.has(header.toLowerCase())
  );
}

function requestHeaders({ authType, signatureHeader, secret }: WebhookRequest, body: Buffer) {
  const headers = new Headers({ "content-type": "application/json", "content-length": String(body.length) });

  if (authType === "none") return headers;

  if (!secret) throw new Error("Missing webhook secret");

  if (authType === "bearer") {
    if (!/^[\x21-\x7e]+$/.test(secret)) throw new Error("Invalid bearer token");
    headers.set("authorization", `Bearer ${secret}`);
  } else {
    if (!validSignatureHeader(signatureHeader)) throw new Error("Invalid signature header");
    const seconds = Math.floor(Date.now() / 1000);
    const digest = createHmac("sha256", secret).update(`${seconds}.`).update(body).digest("hex");
    headers.set(signatureHeader, `t=${seconds},v1=${digest}`);
  }

  return headers;
}

/** DNS lookup has no signal parameter. Bound the whole operation and discard all underlying error details. */
async function bounded<T>(signal: AbortSignal, message: string, operation: () => Promise<T>): Promise<T> {
  const aborted = Promise.withResolvers<never>();
  const cancel = () => aborted.reject(new Error("Aborted"));
  signal.addEventListener("abort", cancel, { once: true });

  try {
    signal.throwIfAborted();

    return await Promise.race([operation(), aborted.promise]);
  } catch {
    throw new Error(message);
  } finally {
    signal.removeEventListener("abort", cancel);
  }
}

export function webhookTransport(resolve: (hostname: string) => Promise<Address[]>, post: typeof postPinnedStatus) {
  // Never reuse a previous resolution or an OAuth exception for a configured private origin.
  async function target(raw: string) {
    const url = URL.parse(raw);

    if (
      url?.protocol !== "https:" ||
      !/^https:\/\/[^/@?#\\]+(?:[/?]|$)/i.test(raw) ||
      /[\p{Cc}#\\]/u.test(raw) ||
      url.username ||
      url.password ||
      url.port === "0"
    )
      throw new Error("Invalid webhook URL");
    const host = url.hostname.replace(/^\[|\]$/g, "");
    const family = isIP(host);

    if (!family && (!host.includes(".") || /(?:^|\.)(?:localhost|local|internal|home\.arpa)\.?$/i.test(host)))
      throw new Error("Invalid webhook hostname");
    const addresses = family ? [{ address: host, family }] : await resolve(host);

    if (!addresses.length || addresses.some((a) => !publicAddress(a.address) || isIP(a.address) !== a.family))
      throw new Error("Invalid webhook address");

    return { url, addresses };
  }

  return {
    validateWebhookUrl: (url: string, signal: AbortSignal) =>
      bounded(signal, "Use a public HTTPS webhook URL.", async () => {
        await target(url);
      }),
    sendWebhook: (request: WebhookRequest) =>
      bounded(request.signal, "Webhook delivery failed.", async () => {
        const { url, addresses } = await target(request.url);
        const body = Buffer.from(request.body);
        const headers = requestHeaders(request, body);

        for (const address of addresses) {
          request.signal.throwIfAborted();

          try {
            return await post(url, address, headers, request.signal, body);
          } catch (error) {
            // Only a failed TCP dial guarantees no bytes of the POST reached the receiver.
            if (!(error instanceof OAuthConnectFailure)) throw error;
          }
        }

        throw new Error("Webhook connection failed");
      }),
  };
}

export const { validateWebhookUrl, sendWebhook } = webhookTransport(
  (host) => lookup(host, { all: true }),
  postPinnedStatus,
);
