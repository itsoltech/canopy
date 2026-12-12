import type { Http2Session, SecureClientSessionOptions } from "node:http2";
import { Http2SessionManager, type Http2SessionOptions } from "@connectrpc/connect-node";

// The default 65,535 bytes per stream and per connection allow about 0.5 MiB/s
// at 120 ms RTT. Keep both windows equal. On Bun 1.4.5, increasing only the
// connection window can stall a stream before it receives a WINDOW_UPDATE.
export const HTTP2_RECEIVE_WINDOW_BYTES = 2 * 1024 ** 2;

const configured = new WeakSet<Http2Session>();

export function configureHttp2Session(session: Http2Session) {
  if (session.closed || session.destroyed || configured.has(session)) return;

  try {
    session.setLocalWindowSize(HTTP2_RECEIVE_WINDOW_BYTES);
    configured.add(session);
  } catch {
    // Keep the default connection window if the runtime rejects the update.
    // A client stream is already open and must still reach Connect for cleanup.
  }
}

/** Connect owns session reuse, PING and GOAWAY. Its first request exposes each new session. */
export class GrpcSessionManager extends Http2SessionManager {
  constructor(url: string | URL, ping?: Http2SessionOptions, options?: SecureClientSessionOptions) {
    super(url, ping, {
      ...options,
      settings: { ...options?.settings, initialWindowSize: HTTP2_RECEIVE_WINDOW_BYTES },
    });
  }

  override async request(...args: Parameters<Http2SessionManager["request"]>) {
    const stream = await super.request(...args);
    const session = stream.session;

    if (session) configureHttp2Session(session);

    return stream;
  }
}
