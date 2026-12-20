import type { SecureClientSessionOptions } from "node:http2";
import type { Interceptor, Transport } from "@connectrpc/connect";
import { createGrpcTransport } from "@connectrpc/connect-node";
import { GrpcSessionManager } from "./http2.ts";
import { certificatePin } from "./pinned.ts";

export interface GrpcClientOptions {
  readonly baseUrl: string;
  /** Extra trusted CA (PEM), e.g. a self-hosted gateway certificate. System CAs stay trusted. */
  readonly ca?: string | Buffer;
  /** Exact SHA-256 pin; requires the matching certificate in ca. CA validation stays enabled. */
  readonly fingerprint?: string;
  /** HTTP/2 PING interval. Detects dead connections behind NAT; 0 disables. */
  readonly pingIntervalMs?: number;
  readonly pingTimeoutMs?: number;
  readonly idleConnectionTimeoutMs?: number;
  readonly connectTimeoutMs?: number;
  readonly defaultTimeoutMs?: number;
  readonly interceptors?: Interceptor[];
}

function grpcClientOptions(options: GrpcClientOptions) {
  if (
    options.fingerprint &&
    (!options.ca || !options.baseUrl.startsWith("https://") || !/^[a-f0-9]{64}$/i.test(options.fingerprint))
  )
    throw new Error("Pinned gRPC requires HTTPS, a certificate and the full fingerprint");

  const { ca, fingerprint, ...transport } = options;

  const nodeOptions: SecureClientSessionOptions = {
    ...(ca !== undefined && { ca }),
    ...(fingerprint && {
      checkServerIdentity: (_host, cert) =>
        certificatePin(cert.raw) === fingerprint.toLowerCase()
          ? undefined
          : new Error("Gateway certificate changed; enroll again"),
    }),
  };

  return { transport, nodeOptions };
}

/** gRPC over HTTP/2 client transport (h2c for http://, TLS for https://). */
export function createGrpcClientTransport(options: GrpcClientOptions): Transport {
  const { transport, nodeOptions } = grpcClientOptions(options);
  const sessionManager = new GrpcSessionManager(transport.baseUrl, transport, nodeOptions);

  return createGrpcTransport({ ...transport, sessionManager });
}

/** A removed route can still have pending connects, open streams or a call inside an interceptor. */
class RoutedSessionManager extends GrpcSessionManager {
  #requests = 0;
  #retired = false;

  retire() {
    this.#retired = true;

    if (!this.#requests) this.abort();
  }

  #release() {
    this.#requests--;

    if (!this.#requests && this.#retired) this.abort();
  }

  override async request(...args: Parameters<GrpcSessionManager["request"]>) {
    this.#requests++;

    try {
      const stream = await super.request(...args);
      stream.once("close", () => this.#release());

      return stream;
    } catch (error) {
      this.#release();
      throw error;
    }
  }
}

export function createRoutedGrpcClient(options: GrpcClientOptions) {
  const { transport, nodeOptions } = grpcClientOptions(options);
  const sessionManager = new RoutedSessionManager(transport.baseUrl, transport, nodeOptions);

  return { transport: createGrpcTransport({ ...transport, sessionManager }), retire: () => sessionManager.retire() };
}
